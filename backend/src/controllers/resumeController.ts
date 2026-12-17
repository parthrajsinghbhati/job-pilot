import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { DEMO_MODE } from '../config';
import { prisma } from '../lib/prisma';
import { primaryClient as llmClient } from '../services/llmService';
import { AuthRequest } from '../middleware/authMiddleware';
import { logger } from '../utils/logger';
import { ResumeSchema } from '../services/resumeProfile';

export const getBaseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  const baseResume = await prisma.baseResume.findFirst({
    where: { user_id }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });
  const parsed = ResumeSchema.safeParse(baseResume?.resume_data);
  res.json({
    baseResume: baseResume && parsed.success ? { ...baseResume, resume_data: parsed.data } : null,
    demoMode: DEMO_MODE,
  });
};

export const updateBaseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  const parsed = ResumeSchema.safeParse(req.body?.resume_data);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid resume profile.' });
  const resume_data = parsed.data;

  const baseResume = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user_id}::uuid FOR UPDATE`;
    const existing = await tx.baseResume.findFirst({
      where: { user_id }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    });
    const previous = ResumeSchema.safeParse(existing?.resume_data);
    if (existing && previous.success && JSON.stringify(previous.data) === JSON.stringify(resume_data)) {
      return existing;
    }
    const saved = existing
      ? await tx.baseResume.update({ where: { id: existing.id }, data: { resume_data, updated_at: new Date() } })
      : await tx.baseResume.create({ data: { user_id, resume_data } });
    await tx.job.updateMany({
      where: { user_id },
      data: { resume_score: null, score_key: null, score_reasoning: Prisma.DbNull, draft_key: null },
    });
    return saved;
  });
  res.json({ baseResume });
};

export const uploadAndParseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  if (DEMO_MODE) return res.status(409).json({ error: 'Use the sample profile or enter a profile manually in demo mode.' });
  const fileBase64 = req.body?.fileBase64;

  if (typeof fileBase64 !== 'string' || !fileBase64 || fileBase64.length > 8_000_000) {
    return res.status(400).json({ error: 'Upload a PDF smaller than 6 MB.' });
  }

  let parser: { destroy(): Promise<void> } | null = null;
  try {
    logger.info({ user_id }, 'Starting PDF resume parsing');
    // 1. Extract text from PDF
    const buffer = Buffer.from(fileBase64, 'base64');

    if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      return res.status(400).json({ error: 'Upload a valid PDF file.' });
    }

    const { PDFParse } = await import('pdf-parse');
    const document = new PDFParse({ data: buffer });
    parser = document;
    const result = await document.getText();
    const rawText = result.text;
    logger.debug({ length: rawText?.length || 0 }, 'Extracted resume text');

    if (!rawText || rawText.trim().length === 0) {
      return res.status(400).json({ error: 'This PDF has no selectable text. Upload a text-based PDF or enter your profile manually.' });
    }

    // 2. Use LLM to structure the resume
    const prompt = `
      Extract the professional information from the following raw resume text and return it as a structured JSON object.
      
      You MUST return a JSON object matching this exact schema:
      {
        "name": "Full name of the candidate",
        "email": "Email address of the candidate",
        "phone": "Phone number of the candidate",
        "location": "City, State or Location of the candidate",
        "summary": "Brief professional summary",
        "skills": ["Skill 1", "Skill 2", ...],
        "experience": [
          {
            "job_title": "Job Title",
            "company": "Company Name",
            "start_date": "Start Date",
            "end_date": "End Date or Present",
            "location": "Location",
            "description": "Job description and accomplishments"
          }
        ],
        "education": [
          {
            "degree": "Degree/Major",
            "institution": "School/University name",
            "year": "Graduation year"
          }
        ],
        "projects": [
          {
            "name": "Project name",
            "description": "Project description",
            "url": "Project URL"
          }
        ]
      }
      
      --- RAW RESUME TEXT ---
      ${rawText.slice(0, 40_000)}
    `;

    const structuredData = await llmClient.generateContent(
      prompt,
      'You are a professional resume parser. Extract information into the requested JSON format.',
      0.1, // Low temperature for consistency
      ResumeSchema
    );
    logger.info('LLM structured resume data received');

    res.json({ structuredData });
  } catch (error: any) {
    logger.error({ err: error }, 'Error parsing PDF resume');
    res.status(500).json({ error: 'Could not parse this resume. Try again or enter your profile manually.' });
  } finally {
    if (parser) {
      try {
        await parser.destroy();
      } catch (destroyError) {
        logger.error({ err: destroyError }, 'Error destroying PDFParse');
      }
    }
  }
};
