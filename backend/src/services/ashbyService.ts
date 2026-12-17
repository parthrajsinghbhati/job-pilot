import { z } from 'zod';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import type { Posting, SearchInput } from './scraperService';

const defaultBoards = 'sarvam:Sarvam,commure:Commure,sophos:Sophos,Abnormal.ai:Abnormal AI,bidgely-inc:Bidgely,firstwork:Firstwork,diagrid:Diagrid,allwyn-corp:Allwyn Corp';
const boardSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,79}$/i),
  name: z.string().trim().min(1).max(100),
});

type Board = z.infer<typeof boardSchema>;

export function parseAshbyBoards(value = defaultBoards): Board[] {
  const boards = z.array(boardSchema).min(1).max(20).parse(value.split(',').map(item => {
    const [slug, ...name] = item.trim().split(':');
    return { slug, name: name.join(':') };
  }));
  return [...new Map(boards.map(board => [board.slug.toLowerCase(), board])).values()];
}

const address = z.object({
  addressLocality: z.string().nullish(),
  addressRegion: z.string().nullish(),
  addressCountry: z.string().nullish(),
});

const entrySchema = z.object({
  title: z.string().trim().min(1),
  location: z.string().nullish(),
  secondaryLocations: z.array(z.object({ location: z.string().nullish(), address: address.nullish() })).nullish(),
  address: z.object({ postalAddress: address.nullish() }).nullish(),
  workplaceType: z.string().nullish(),
  isListed: z.literal(true),
  publishedAt: z.iso.datetime({ offset: true }),
  descriptionPlain: z.string().trim().min(1),
  jobUrl: z.url(),
});

const hoursByRange = { day: 24, week: 168, month: 720 };
const workModes = { onsite: 'OnSite', remote: 'Remote', hybrid: 'Hybrid' };
const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function terms(value: string): string[] {
  return value.toLowerCase()
    .replace(/\bfull[\s-]*stack\b/g, 'fullstack')
    .replace(/\bsoftware development engineer\b/g, 'software engineer')
    .replace(/\b(?:sde|developers?|engineers?)\b/g, 'engineer')
    .replace(/\bbangalore\b/g, 'bengaluru')
    .match(/[\p{L}\p{N}+#]+/gu) ?? [];
}

type BoardPosting = Posting & {
  posted_at: Date;
  workMode: string | null;
  locations: { label: string | null; terms: string[] }[];
};

function boardLocation(label: string | null | undefined, value: z.infer<typeof address> | null | undefined) {
  const country = value?.addressCountry?.toUpperCase() === 'IN' ? 'India' : value?.addressCountry;
  const addressParts = [value?.addressLocality, value?.addressRegion, country].filter(Boolean);
  return {
    label: label?.trim() || addressParts.join(', ') || null,
    terms: terms([label, ...addressParts].filter(Boolean).join(' ')),
  };
}

function readBoard(board: Board, payload: unknown): BoardPosting[] {
  const { jobs } = z.object({ jobs: z.array(z.unknown()) }).parse(payload);
  return jobs.flatMap(item => {
    const parsed = entrySchema.safeParse(item);
    if (!parsed.success) return [];
    const job = parsed.data;
    const url = new URL(job.jobUrl);
    const [slug, id, ...tail] = url.pathname.split('/').filter(Boolean);
    if (url.origin !== 'https://jobs.ashbyhq.com' || slug?.toLowerCase() !== board.slug.toLowerCase() ||
      !id || !validId.test(id) || tail.length) return [];

    const locations = [boardLocation(job.location, job.address?.postalAddress),
      ...(job.secondaryLocations ?? []).map(place => boardLocation(place.location, place.address))];
    return [{
      posting_id: `${slug}/${id}`, company: board.name, job_title: job.title,
      location: locations[0].label,
      level: null, description: job.descriptionPlain.slice(0, 12_000),
      posted_at: new Date(job.publishedAt), locations, workMode: job.workplaceType ?? null,
    }];
  });
}

const cache = new Map<string, { jobs?: BoardPosting[]; fetchedAt?: number; pending?: Promise<void>; retryAt?: number }>();

async function loadBoard(board: Board, now: number) {
  const key = board.slug.toLowerCase();
  const entry = cache.get(key) ?? {};
  cache.set(key, entry);

  if ((entry.fetchedAt === undefined || now - entry.fetchedAt >= 300_000) && (entry.retryAt ?? 0) <= now) {
    entry.pending ??= (async () => {
      try {
        const response = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}`, {
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`HTTP ${response.status}`);
        }
        entry.jobs = readBoard(board, await response.json());
        entry.fetchedAt = Date.now();
        entry.retryAt = undefined;
      } catch (error) {
        entry.retryAt = Date.now() + 60_000;
        logger.warn({ board: board.slug, err: error }, 'Employer job board unavailable');
      } finally {
        entry.pending = undefined;
      }
    })();
    await entry.pending;
  }

  const age = now - (entry.fetchedAt ?? 0);
  if (!entry.jobs || age >= 1_800_000) return { jobs: [], stale: false, unavailable: true, fetchedAt: undefined };
  return { jobs: entry.jobs, stale: age >= 300_000, unavailable: false, fetchedAt: entry.fetchedAt };
}

export async function searchAshby(input: SearchInput, boards = parseAshbyBoards(process.env.ASHBY_BOARDS), now = Date.now()) {
  const cutoff = now - hoursByRange[input.posted] * 3_600_000;
  const query = terms(input.query);
  const location = terms(input.location);
  const results = await mapWithConcurrency(boards, 4, board => loadBoard(board, now));
  const matches = results.flatMap(result => result.jobs.flatMap(({ locations, workMode, ...posting }) => {
    const publishedAt = posting.posted_at.getTime();
    const title = terms(posting.job_title);
    if (publishedAt < cutoff || publishedAt > now || query.length === 0 ||
      !query.every(word => title.includes(word)) || (input.work_mode !== 'any' && workMode !== workModes[input.work_mode])) return [];
    const place = location.length ? locations.find(item => location.every(word => item.terms.includes(word))) : undefined;
    return place ? [{ posting: { ...posting, location: place.label }, stale: result.stale }] : [];
  }));
  const ordered = matches.sort((a, b) =>
    Number(a.stale) - Number(b.stale) || b.posting.posted_at.getTime() - a.posting.posted_at.getTime());
  const unique = new Map<string, typeof matches[number]>();
  for (const match of ordered) {
    if (!unique.has(match.posting.posting_id)) unique.set(match.posting.posting_id, match);
  }
  const staleTimes = results.flatMap(result => result.stale && result.fetchedAt !== undefined ? [result.fetchedAt] : []);
  return {
    oldestStaleAt: staleTimes.length ? new Date(Math.min(...staleTimes)) : null,
    matches: [...unique.values()].slice(0, 20),
    unavailable: results.filter(result => result.unavailable).length,
    stale: results.filter(result => result.stale).length,
    available: results.some(result => !result.unavailable),
  };
}
