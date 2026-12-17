import { z } from 'zod';

export const ResumeSchema = z.object({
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

export type ResumeProfile = z.infer<typeof ResumeSchema>;
