import { z } from 'zod';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import { matchesDate, matchesTitle, searchTerms } from './searchMatching';
import type { Posting, SearchInput } from './scraperService';

const origin = 'https://mcp.youth4work.com/api/v1/public/tools';
const publicJobOrigin = 'https://www.cos.youth4work.com';
const entrySchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1),
  company: z.string().trim().min(1),
  city: z.string().nullish(),
  type: z.string().nullish(),
  posted: z.string().nullish(),
  url: z.url(),
});
const detailSchema = entrySchema.extend({ description: z.string().trim().min(1), state: z.string().nullish() });

let retryAt = 0;
const queryCache = new Map<string, { expires: number; rows: unknown[] }>();

async function publicTool(tool: 'search_jobs' | 'get_job', body: object) {
  if (Date.now() < retryAt) throw new Error('Youth4work is rate-limiting requests');
  const response = await fetch(`${origin}/${tool}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(7_000),
    redirect: 'error',
  });
  if (!response.ok) {
    if (response.status === 429) {
      const header = response.headers.get('retry-after');
      const seconds = header && /^\d+$/.test(header) ? Number(header) : null;
      const next = seconds === null ? Date.parse(header ?? '') : Date.now() + seconds * 1000;
      retryAt = Number.isFinite(next) ? Math.max(Date.now() + 1000, next) : Date.now() + 60_000;
    }
    await response.body?.cancel();
    throw new Error(`Youth4work returned HTTP ${response.status}`);
  }
  return response.json();
}

function postingPath(url: string, id: number) {
  const parsed = new URL(url);
  const path = parsed.pathname;
  const match = path.match(/^\/[a-z0-9][a-z0-9_-]*\/jobs\/(\d+)(?:-[a-z0-9][a-z0-9_-]*)?\/?$/i);
  return parsed.origin === publicJobOrigin && match && Number(match[1]) === id ? path.slice(1).replace(/\/$/, '') : null;
}

function postedDate(value: string | null | undefined) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export async function searchYouth4work(input: SearchInput) {
  const words = searchTerms(input.query);
  const city = input.location.replace(/\bIndia\b/i, '').replace(/[,]+/g, ' ').trim();
  const location = searchTerms(city);
  const internship = words.includes('intern');
  const keyword = internship
    ? words.find(term => !['intern', 'engineer'].includes(term)) || (words.includes('engineer') ? 'engineer' : '')
    : input.query;
  const body = { ...(keyword ? { query: keyword } : {}), ...(city ? { city } : {}), ...(internship ? { type: 'internship' } : {}) };
  const cacheKey = JSON.stringify(body);
  let rows: unknown[];
  try {
    const cached = queryCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) rows = cached.rows;
    else {
      rows = z.object({ results: z.array(z.unknown()) }).parse(await publicTool('search_jobs', body)).results;
      queryCache.set(cacheKey, { expires: Date.now() + 120_000, rows });
      if (queryCache.size > 100) queryCache.delete(queryCache.keys().next().value!);
    }
  } catch (error) {
    logger.warn({ err: error }, 'Youth4work search unavailable');
    return { postings: [], available: false, failed: 0, found: 0 };
  }

  const candidates = new Map<number, z.infer<typeof entrySchema>>();
  const now = Date.now();
  for (const row of rows) {
    const parsed = entrySchema.safeParse(row);
    if (!parsed.success) continue;
    const job = parsed.data;
    const place = searchTerms(job.city || '');
    if (!matchesTitle(input.query, job.title, job.type) ||
        !location.every(term => place.includes(term)) ||
        !matchesDate(postedDate(job.posted), input.posted, now) ||
        !postingPath(job.url, job.id)) continue;
    candidates.set(job.id, job);
    if (candidates.size >= 10) break;
  }
  const details = await mapWithConcurrency([...candidates.values()], 3, async candidate => {
    try {
      const job = detailSchema.parse(await publicTool('get_job', { job_id: candidate.id }));
      const path = postingPath(job.url, candidate.id);
      if (job.id !== candidate.id || !path ||
          !matchesTitle(input.query, job.title, job.type) ||
          !matchesDate(postedDate(job.posted), input.posted, Date.now())) return null;
      return {
        posting_id: path, company: job.company, job_title: job.title,
        location: [job.city, job.state, 'India'].filter(Boolean).join(', '),
        level: job.type === 'internship' ? 'Internship' : null,
        description: job.description.slice(0, 12_000),
        posted_at: postedDate(job.posted),
      } satisfies Posting;
    } catch (error) {
      logger.warn({ jobId: candidate.id, err: error }, 'Youth4work description unavailable');
      return null;
    }
  });
  const postings = details.filter(posting => posting !== null);
  return { postings, available: true, failed: details.length - postings.length, found: candidates.size };
}
