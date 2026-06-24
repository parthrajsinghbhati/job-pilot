import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { primaryClient as llmClient } from '../services/llmService';
import { AuthRequest } from '../middleware/authMiddleware';
import { logger } from '../utils/logger';
import { z } from 'zod';

const ResumeSchema = z.object({
  name: z.string().nullish().transform(v => v ?? 'N/A'),
  email: z.string().nullish().transform(v => v ?? 'N/A'),
  phone: z.string().nullish().transform(v => v ?? 'N/A'),
  location: z.string().nullish().transform(v => v ?? 'N/A'),
  summary: z.string().nullish().transform(v => v ?? 'N/A'),
  skills: z.array(z.string()).nullish().transform(v => v ?? []),
  experience: z.array(z.object({
    job_title: z.string().nullish().transform(v => v ?? 'N/A'),
    company: z.string().nullish().transform(v => v ?? 'N/A'),
    start_date: z.string().nullish().transform(v => v ?? 'N/A'),
    end_date: z.string().nullish().transform(v => v ?? 'N/A'),
    location: z.string().nullish().transform(v => v ?? 'N/A'),
    description: z.string().nullish().transform(v => v ?? 'N/A')
  })).nullish().transform(v => v ?? []),
  education: z.array(z.object({
    degree: z.string().nullish().transform(v => v ?? 'N/A'),
    institution: z.string().nullish().transform(v => v ?? 'N/A'),
    year: z.string().nullish().transform(v => v ?? 'N/A')
  })).nullish().transform(v => v ?? []),
  projects: z.array(z.object({
    name: z.string().nullish().transform(v => v ?? 'N/A'),
    description: z.string().nullish().transform(v => v ?? 'N/A'),
    url: z.string().nullish().transform(v => v ?? 'N/A')
  })).nullish().transform(v => v ?? [])
});

export const getBaseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  try {
    const baseResume = await prisma.baseResume.findFirst({
      where: { user_id }
    });
    res.json({ baseResume });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const updateBaseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  const { resume_data } = req.body;

  try {
    const existing = await prisma.baseResume.findFirst({
      where: { user_id }
    });

    let baseResume;
    if (existing) {
      baseResume = await prisma.baseResume.update({
        where: { id: existing.id },
        data: { resume_data }
      });
    } else {
      baseResume = await prisma.baseResume.create({
        data: {
          user_id,
          resume_data
        }
      });
    }

    res.json({ baseResume });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
};

export const uploadAndParseResume = async (req: AuthRequest, res: Response) => {
  const user_id = req.user!.userId;
  const { fileBase64 } = req.body;

  if (!fileBase64) {
    return res.status(400).json({ error: 'fileBase64 is required' });
  }

  let parser: any = null;
  try {
    logger.info({ user_id }, 'Starting PDF resume parsing');
    // 1. Extract text from PDF
    const buffer = Buffer.from(fileBase64, 'base64');

    const { PDFParse } = require('pdf-parse');
    parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    const rawText = result.text;
    logger.debug({ length: rawText?.length || 0 }, 'Extracted resume text');

    if (!rawText || rawText.trim().length === 0) {
      return res.status(400).json({ error: 'Could not extract text from PDF' });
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
      ${rawText}
    `;

    const structuredData = await llmClient.generateContent(
      prompt,
      'You are a professional resume parser. Extract information into the requested JSON format.',
      0.1, // Low temperature for consistency
      ResumeSchema
    );
    logger.info('LLM structured resume data received');

    // 3. Save or update BaseResume
    const existing = await prisma.baseResume.findFirst({
      where: { user_id }
    });

    let baseResume;
    if (existing) {
      baseResume = await prisma.baseResume.update({
        where: { id: existing.id },
        data: { resume_data: structuredData as any }
      });
    } else {
      baseResume = await prisma.baseResume.create({
        data: {
          user_id,
          resume_data: structuredData as any
        }
      });
    }

    res.json({ baseResume, structuredData });
  } catch (error: any) {
    logger.error({ err: error }, 'Error parsing PDF resume');
    res.status(500).json({ error: error.message || 'Unknown error during resume parsing' });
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
