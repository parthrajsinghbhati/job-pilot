import * as config from '../config';
import { prisma } from '../lib/prisma';
import { scoreClient as llmClient } from './llmService';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import { z } from 'zod';

export function formatResumeToText(resumeData: any): string {
  if (!resumeData) return 'Resume data is not available.';
  
  // If it's a Prisma object with separate fields, we use them
  // If it's a nested JSON object (like in base_resume), we use those
  const name = resumeData.name || 'N/A';
  const email = resumeData.email || 'N/A';
  const phone = resumeData.phone || '';
  const location = resumeData.location || '';
  const summary = resumeData.summary || '';
  const skills = Array.isArray(resumeData.skills) ? resumeData.skills.join(', ') : (resumeData.skills || '');
  const experience = Array.isArray(resumeData.experience) ? resumeData.experience : [];

  const lines: string[] = [];
  lines.push(`Name: ${name}`);
  lines.push(`Email: ${email}`);
  if (phone) lines.push(`Phone: ${phone}`);
  if (location) lines.push(`Location: ${location}`);
  
  lines.push('\n---\n');
  if (summary) {
    lines.push('Summary:');
    lines.push(summary);
    lines.push('\n---\n');
  }

  if (skills) {
    lines.push('Skills:');
    lines.push(skills);
    lines.push('\n---\n');
  }

  if (experience.length > 0) {
    lines.push('Experience:');
    experience.forEach((exp: any) => {
      lines.push(`\n* ${exp.job_title || 'N/A'} at ${exp.company || 'N/A'}`);
      if (exp.location) lines.push(`  Location: ${exp.location}`);
      lines.push(`  Dates: ${exp.start_date || '?'} - ${exp.end_date || 'Present'}`);
      if (exp.description) {
        lines.push('  Description:');
        exp.description.split('\n').forEach((line: string) => {
          if (line.trim()) lines.push(`    - ${line.trim()}`);
        });
      }
    });
    lines.push('\n---\n');
  }

  return lines.join('\n');
}

export const ScoreSchema = z.object({
  score: z.number().int().min(0).max(100),
  matched_skills: z.array(z.string()).nullish().transform(v => v ?? []),
  missing_skills: z.array(z.string()).nullish().transform(v => v ?? []),
  reasoning: z.string().nullish().transform(v => v ?? ''),
});

export type ScoreResult = z.infer<typeof ScoreSchema>;

function truncate(text: string, max: number): string {
  if (!text || text.length <= max) return text;
  return text.slice(0, max) + '\n...[truncated]';
}

async function getResumeScoreFromAi(resumeText: string, jobDetails: any): Promise<ScoreResult | null> {
  if (!resumeText || !jobDetails?.description) return null;

  const description = truncate(jobDetails.description, config.SCORE_MAX_DESCRIPTION_CHARS);

  const prompt = `
    Assess candidate fit for this role. Return ONLY JSON:
    {"score":0-100,"matched_skills":["..."],"missing_skills":["..."],"reasoning":"one sentence"}

    RESUME:
    ${truncate(resumeText, 4000)}

    JOB: ${jobDetails.job_title || 'N/A'} at ${jobDetails.company || 'N/A'}
    ${description}
  `;

  try {
    const result = (await llmClient.generateContent(
      prompt,
      'You are a precise scoring engine. Always return valid JSON matching the requested schema.',
      0.2,
      ScoreSchema,
    )) as ScoreResult;
    return result;
  } catch (error) {
    logger.error({ err: error }, 'Error getting resume score from AI');
    return null;
  }
}

/**
 * Scores unscored jobs against the candidate's resume. When `userId` is
 * provided the work is scoped to that user (used after a scrape run); when
 * omitted it runs across all users (used by the periodic scheduler).
 */
function buildScoreUpdate(result: ScoreResult, stage: 'initial' | 'custom') {
  return {
    resume_score: result.score,
    resume_score_stage: stage,
    score_reasoning: {
      matched_skills: result.matched_skills,
      missing_skills: result.missing_skills,
      reasoning: result.reasoning,
    },
  };
}

export async function scoreJobs(userId?: string) {
  const start = Date.now();
  logger.info({ userId }, 'Starting job scoring');

  // Phase 1: Initial Scoring against the base resume.
  const jobsToScore = await prisma.job.findMany({
    where: {
      resume_score: null,
      ...(userId ? { user_id: userId } : {}),
    },
    take: config.JOBS_TO_SCORE_PER_RUN,
  });

  // Cache each user's base resume text once instead of re-querying per job.
  const baseResumeCache = new Map<string, string | null>();
  async function getBaseResumeText(uid: string): Promise<string | null> {
    if (!baseResumeCache.has(uid)) {
      const baseResume = await prisma.baseResume.findFirst({ where: { user_id: uid } });
      baseResumeCache.set(uid, baseResume ? formatResumeToText(baseResume.resume_data) : null);
    }
    return baseResumeCache.get(uid) ?? null;
  }

  await mapWithConcurrency(jobsToScore, config.SCORE_CONCURRENCY, async job => {
    if (!job.user_id) return;
    const resumeText = await getBaseResumeText(job.user_id);
    if (!resumeText) return;

    const result = await getResumeScoreFromAi(resumeText, job);
    if (result !== null) {
      await prisma.job.update({
        where: { job_id: job.job_id },
        data: buildScoreUpdate(result, 'initial'),
      });
    }
  });

  // Phase 2: Rescoring jobs that now have a tailored resume attached.
  const jobsToRescore = await prisma.job.findMany({
    where: {
      customized_resume_id: { not: null },
      resume_score_stage: 'initial',
      ...(userId ? { user_id: userId } : {}),
    },
    take: config.JOBS_TO_SCORE_PER_RUN,
  });

  await mapWithConcurrency(jobsToRescore, config.SCORE_CONCURRENCY, async job => {
    if (!job.customized_resume_id) return;
    const customResume = await prisma.customizedResume.findUnique({
      where: { id: job.customized_resume_id },
    });
    if (!customResume) return;

    const result = await getResumeScoreFromAi(formatResumeToText(customResume), job);
    if (result !== null) {
      await prisma.job.update({
        where: { job_id: job.job_id },
        data: buildScoreUpdate(result, 'custom'),
      });
    }
  });

  logger.info({ scored: jobsToScore.length, ms: Date.now() - start }, 'Job scoring finished');
}

/** Score a specific set of jobs (used right after a scrape batch lands). */
export async function scoreJobIds(userId: string, jobIds: string[]): Promise<void> {
  if (jobIds.length === 0) return;

  const jobs = await prisma.job.findMany({
    where: {
      user_id: userId,
      job_id: { in: jobIds },
      resume_score: null,
    },
  });
  if (jobs.length === 0) return;

  const baseResume = await prisma.baseResume.findFirst({ where: { user_id: userId } });
  if (!baseResume) return;

  const resumeText = formatResumeToText(baseResume.resume_data);

  await mapWithConcurrency(jobs, config.SCORE_CONCURRENCY, async job => {
    const result = await getResumeScoreFromAi(resumeText, job);
    if (result !== null) {
      await prisma.job.update({
        where: { job_id: job.job_id },
        data: buildScoreUpdate(result, 'initial'),
      });
    }
  });
}
