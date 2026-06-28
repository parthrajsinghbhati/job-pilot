import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { scrapeLinkedin } from '../services/scraperService';
import { AuthRequest } from '../middleware/authMiddleware';
import { primaryClient as llmClient } from '../services/llmService';
import { formatResumeToText, scoreJobs, scoreJobIds } from '../services/scoreService';
import { generateResumePdf } from '../services/pdfService';
import { jobQueue } from '../services/jobQueue';
import { updateAgentStatus } from '../utils/dbUtils';
import { logger } from '../utils/logger';

export const getHealth = (req: Request, res: Response) => {
  res.json({ status: 'ok', node: process.version });
};

export const getReady = async (req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ready' });
  } catch (error: any) {
    res.status(503).json({ status: 'not-ready', error: error.message });
  }
};

export const getJobs = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;

  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '50'), 10) || 50));
  const skip = (page - 1) * limit;

  try {
    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where: { user_id },
        // Rank by best resume match first; unscored jobs fall to the bottom.
        orderBy: [
          { resume_score: { sort: 'desc', nulls: 'last' } },
          { scraped_at: 'desc' },
        ],
        skip,
        take: limit,
      }),
      prisma.job.count({ where: { user_id } }),
    ]);

    res.json({
      jobs,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching jobs');
    res.status(500).json({ jobs: [], error: error.message });
  }
};

export const getAgentStatus = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  try {
    const pref = await prisma.userPreference.findUnique({
      where: { user_id },
      select: { agent_status: true },
    });
    res.json({ agent_status: pref?.agent_status ?? 'Agent is idle. Awaiting your command...' });
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching agent status');
    res.status(500).json({ error: error.message });
  }
};

export const triggerScrape = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  const { query, location } = req.body;
  logger.info({ query, location, user_id }, '/scrape called');

  try {
    // Update preferences
    await prisma.userPreference.upsert({
      where: { user_id },
      update: {
        linkedin_search_queries: [query],
        location
      },
      create: {
        user_id,
        linkedin_search_queries: [query],
        location
      }
    });

    // Scrape via fast guest API, then score in parallel as soon as jobs land.
    jobQueue.enqueue('scrape-and-score', async () => {
      try {
        await updateAgentStatus(user_id, '🔎 Finding jobs...');
        await scrapeLinkedin(query, location, user_id, {
          onBatchSaved: async (jobIds) => {
            await updateAgentStatus(user_id, `🧠 Ranking ${jobIds.length} jobs against your resume...`);
            await scoreJobIds(user_id, jobIds);
          },
        });
        // Catch any jobs that weren't scored in the batch callback.
        await scoreJobs(user_id);
        await updateAgentStatus(user_id, '✅ Done — results ranked below.');
      } catch (err) {
        logger.error({ err, user_id }, 'Scrape/score pipeline failed');
        await updateAgentStatus(user_id, '⚠️ Search failed. Try again.');
      }
    });

    res.json({ message: 'Searching...', user_id, query });
  } catch (error: any) {
    logger.error({ err: error }, 'Error triggering scrape');
    res.status(500).json({ error: error.message });
  }
};

const TailoredResumeSchema = z.object({
  name: z.string().nullish().transform(v => v ?? 'N/A'),
  email: z.string().nullish().transform(v => v ?? 'N/A'),
  phone: z.string().nullish().transform(v => v ?? null),
  location: z.string().nullish().transform(v => v ?? null),
  summary: z.string().nullish().transform(v => v ?? null),
  skills: z.array(z.string()).nullish().transform(v => v ?? []),
  experience: z.array(z.object({
    job_title: z.string().nullish().transform(v => v ?? 'N/A'),
    company: z.string().nullish().transform(v => v ?? 'N/A'),
    start_date: z.string().nullish().transform(v => v ?? 'N/A'),
    end_date: z.string().nullish().transform(v => v ?? 'N/A'),
    location: z.string().nullish().transform(v => v ?? 'N/A'),
    description: z.string().nullish().transform(v => v ?? 'N/A'),
  })).nullish().transform(v => v ?? []),
  education: z.array(z.object({
    degree: z.string().nullish().transform(v => v ?? 'N/A'),
    institution: z.string().nullish().transform(v => v ?? 'N/A'),
    year: z.string().nullish().transform(v => v ?? 'N/A'),
  })).nullish().transform(v => v ?? []),
  projects: z.array(z.object({
    name: z.string().nullish().transform(v => v ?? 'N/A'),
    description: z.string().nullish().transform(v => v ?? 'N/A'),
    url: z.string().nullish().transform(v => v ?? 'N/A'),
  })).nullish().transform(v => v ?? []),
});

export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

/**
 * Generates (or reuses) a tailored resume for the given job + user and persists
 * it as a CustomizedResume linked to the job. Returns the saved record.
 * Shared by the JSON tailor endpoint and the PDF download endpoint.
 */
async function buildTailoredResume(job_id: string, user_id: string) {
  const job = await prisma.job.findUnique({ where: { job_id } });
  if (!job) throw { status: 404, message: 'Job not found' };
  if (job.user_id && job.user_id !== user_id) throw { status: 403, message: 'Forbidden' };

  const baseResume = await prisma.baseResume.findFirst({ where: { user_id } });
  if (!baseResume) throw { status: 400, message: 'Please upload a base resume first' };

  const resumeText = formatResumeToText(baseResume.resume_data);

  const prompt = `
    You are an expert resume writer. Given the candidate's base resume and the job description, tailor the resume to highlight the most relevant skills and experiences for this specific role.

    Return ONLY a JSON object matching this exact schema:
    {
      "name": "string",
      "email": "string",
      "phone": "string",
      "location": "string",
      "summary": "string",
      "skills": ["string"],
      "experience": [{"job_title": "string", "company": "string", "start_date": "string", "end_date": "string", "location": "string", "description": "string"}],
      "education": [{"degree": "string", "institution": "string", "year": "string"}],
      "projects": [{"name": "string", "description": "string", "url": "string"}]
    }

    --- BASE RESUME ---
    ${resumeText}

    --- JOB DESCRIPTION ---
    Job Title: ${job.job_title}
    Company: ${job.company}
    Level: ${job.level}

    ${job.description}
  `;

  const tailored = (await llmClient.generateContent(
    prompt,
    'You are a professional resume writer. Always return valid JSON matching the requested schema.',
    0.4,
    TailoredResumeSchema,
  )) as TailoredResume;

  const customizedResume = await prisma.customizedResume.create({
    data: {
      user_id,
      name: tailored.name,
      email: tailored.email,
      phone: tailored.phone,
      location: tailored.location,
      summary: tailored.summary,
      skills: tailored.skills,
      experience: tailored.experience,
      education: tailored.education,
      projects: tailored.projects,
    },
  });

  await prisma.job.update({
    where: { job_id },
    data: { customized_resume_id: customizedResume.id },
  });

  return customizedResume;
}

export const tailorResume = async (req: AuthRequest, res: Response) => {
  const job_id = String(req.params.job_id);
  const user_id = req.user!.userId;

  try {
    const customizedResume = await buildTailoredResume(job_id, user_id);
    res.json({ customizedResume });
  } catch (error: any) {
    if (error?.status) return res.status(error.status).json({ error: error.message });
    logger.error({ err: error }, 'Error tailoring resume');
    res.status(500).json({ error: error.message });
  }
};

export const downloadTailoredPdf = async (req: AuthRequest, res: Response) => {
  const job_id = String(req.params.job_id);
  const user_id = req.user!.userId;

  try {
    const customizedResume = await buildTailoredResume(job_id, user_id);
    const pdfBuffer = await generateResumePdf(customizedResume);

    const safeName = (customizedResume.name || 'resume').replace(/[^a-z0-9]+/gi, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
    res.send(pdfBuffer);
  } catch (error: any) {
    if (error?.status) return res.status(error.status).json({ error: error.message });
    logger.error({ err: error }, 'Error generating tailored PDF');
    res.status(500).json({ error: error.message });
  }
};
