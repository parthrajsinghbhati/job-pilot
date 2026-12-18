import { z } from 'zod';
import { logger } from '../utils/logger';
import { matchesDate, matchesTitle, searchTerms } from './searchMatching';
import type { Posting, SearchInput } from './scraperService';

const modes = { onsite: 'In-Person', remote: 'Remote', hybrid: 'Hybrid' };
const days = { day: 1, week: 7, month: 30 };
const schema = z.object({
  jobTitle: z.string().nullish(),
  jobTitleRaw: z.string().nullish(),
  companyName: z.string().nullish(),
  applicationLink: z.string().nullish(),
  descriptionText: z.string().nullish(),
  location: z.string().nullish(),
  locations: z.array(z.object({
    city: z.string().nullish(), region: z.string().nullish(), country: z.string().nullish(),
  })).nullish(),
  locationType: z.string().nullish(),
  datePosted: z.string().nullish(),
  jobType: z.string().nullish(),
  experienceLevel: z.string().nullish(),
});

function credentials() {
  const token = process.env.APIFY_API_TOKEN || process.env.APIFY_TOKEN;
  const maxCharge = Number(process.env.APIFY_MAX_CHARGE_USD);
  return token && Number.isFinite(maxCharge) && maxCharge > 0 ? { token, maxCharge } : null;
}

export function apifyEnabled() {
  return credentials() !== null;
}

export function parseApifyJobs(items: unknown, input: SearchInput, now = Date.now()) {
  const rows = z.array(z.unknown()).parse(items);
  const requestedLocation = searchTerms(input.location);
  const result = new Map<string, Posting>();
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (!parsed.success) continue;
    const data = parsed.data;
    const title = data.jobTitleRaw || data.jobTitle;
    const description = data.descriptionText?.trim();
    const date = data.datePosted ? new Date(data.datePosted) : undefined;
    if (!title || !description || !data.companyName || !data.applicationLink ||
      !matchesTitle(input.query, title, data.jobType) ||
      (input.work_mode !== 'any' && data.locationType !== modes[input.work_mode]) ||
      !matchesDate(date, input.posted, now)) continue;
    const locations = [data.location, ...(data.locations ?? []).map(place => [place.city, place.region, place.country].filter(Boolean).join(', '))];
    const place = locations.find(location => location && requestedLocation.every(term => searchTerms(location).includes(term)));
    if (!place) continue;
    let url: URL;
    try { url = new URL(data.applicationLink); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password) continue;
    const posting_id = url.href;
    if (!result.has(posting_id)) result.set(posting_id, {
      posting_id, company: data.companyName, job_title: title, location: place,
      description: description.slice(0, 12_000), level: data.experienceLevel ?? null, posted_at: date,
    });
    if (result.size >= 15) break;
  }
  return [...result.values()];
}

const searches = new Map<string, { expires: number; pending: Promise<Posting[]> }>();

export async function searchApify(input: SearchInput) {
  const settings = credentials();
  if (!settings) throw new Error('Apify is not configured');
  const key = JSON.stringify(input);
  const cached = searches.get(key);
  if (cached && cached.expires > Date.now()) return cached.pending;

  const pending = (async () => {
    const params = new URLSearchParams({
      timeout: '35', maxItems: '15', limit: '15', maxTotalChargeUsd: String(settings.maxCharge),
      restartOnError: 'false', forcePermissionLevel: 'LIMITED_PERMISSIONS',
      fields: 'jobTitle,jobTitleRaw,companyName,applicationLink,descriptionText,location,locations,locationType,datePosted,jobType,experienceLevel',
    });
    const internship = searchTerms(input.query).includes('intern');
    const title = internship ? input.query.replace(/\bintern(ship)?\b/gi, '').trim() : input.query;
    const response = await fetch(`https://api.apify.com/v2/actors/hirebase~job-search/run-sync-get-dataset-items?${params}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${settings.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(title ? { jobTitles: [title] } : {}),
        locations: [input.location], geoFilterMode: 'strict',
        ...(internship ? { jobTypes: ['Internship'] } : {}),
        ...(input.work_mode !== 'any' ? { locationTypes: [modes[input.work_mode]] } : {}),
        ...(input.posted !== 'all' ? { postedWithinDays: days[input.posted] } : {}),
        maxResults: 15, sortBy: 'relevance',
      }),
      signal: AbortSignal.timeout(42_000),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Apify returned HTTP ${response.status}`);
    }
    return parseApifyJobs(await response.json(), input);
  })();
  searches.set(key, { expires: Date.now() + 600_000, pending });
  if (searches.size > 100) searches.delete(searches.keys().next().value!);
  try {
    return await pending;
  } catch (error) {
    // Keep a failed invocation in the cache for its short lifetime, so repeated searches cannot
    // create duplicate billable runs while a provider is unavailable.
    logger.warn({ err: error }, 'Apify job search failed');
    throw error;
  }
}
