import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { logger } from '../utils/logger';

const turndown = new TurndownService({ headingStyle: 'atx' });
turndown.remove(['img', 'script', 'style', 'iframe']);

export const searchSchema = z.object({
  query: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(120).default('India'),
  work_mode: z.enum(['any', 'onsite', 'remote', 'hybrid']).default('any'),
  posted: z.enum(['day', 'week', 'month', 'all']).default('week'),
});

export type SearchInput = z.infer<typeof searchSchema>;

export interface Posting {
  posting_id: string;
  company: string;
  job_title: string;
  location: string | null;
  level: string | null;
  description: string | null;
  posted_at?: Date;
}

export interface Listing {
  posting_id: string;
  card: Posting | null;
}

const source = 'https://www.linkedin.com/jobs-guest/jobs/api';
const workModes = { onsite: '1', remote: '2', hybrid: '3' };
const dateRanges = { day: '86400', week: '604800', month: '2592000' };

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

let linkedinRetryAt = 0;

function retryAfterTime(header: string | null) {
  const now = Date.now();
  const seconds = header && /^\d+$/.test(header) ? Number(header) : null;
  const retryAt = seconds === null ? Date.parse(header ?? '') : now + seconds * 1000;
  return Number.isFinite(retryAt) ? Math.max(now + 1_000, retryAt) : now + 60_000;
}

async function fetchHtml(url: string, deadline: AbortSignal): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    if (Date.now() < linkedinRetryAt) throw new ProviderError('LinkedIn is rate limiting requests', 429);
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(5_000)]);
    try {
      const response = await fetch(url, { signal, redirect: 'manual' });
      if (!response.ok) {
        if (response.status === 429) {
          linkedinRetryAt = Math.max(linkedinRetryAt, retryAfterTime(response.headers.get('retry-after')));
        }
        await response.body?.cancel();
        throw new ProviderError('Job source request failed', response.status);
      }
      return await response.text();
    } catch (error) {
      const status = error instanceof ProviderError ? error.status : undefined;
      const retryable = status === undefined || (status >= 500 && status <= 599);
      if (attempt >= 1 || deadline.aborted || !retryable) throw error;
      await delay(350, undefined, { signal: deadline });
    }
  }
}

export function parseListings(html: string): Listing[] {
  const $ = cheerio.load(html);
  const entries = new Map<string, Listing>();
  $('[data-entity-urn]').each((_, el) => {
    const posting_id = $(el).attr('data-entity-urn')?.match(/^urn:li:jobPosting:(\d+)$/)?.[1];
    if (!posting_id || entries.has(posting_id)) return;
    const company = $(el).find('.base-search-card__subtitle').text().trim();
    const job_title = $(el).find('.base-search-card__title').text().trim();
    const location = $(el).find('.job-search-card__location').text().trim() || null;
    const card = company && job_title ? { posting_id, company, job_title, location, level: null, description: null } : null;
    entries.set(posting_id, { posting_id, card });
  });
  if (entries.size === 0 && html.trim() && !$('.no-results, .jobs-search-no-results-banner').length) {
    throw new ProviderError('Job source returned an unrecognized results page');
  }
  return [...entries.values()];
}

export async function fetchListingPage(input: SearchInput, start: number, signal: AbortSignal) {
  const params = new URLSearchParams({
    keywords: input.query,
    location: input.location,
    start: String(start),
  });
  if (input.posted !== 'all') params.set('f_TPR', `r${dateRanges[input.posted]}`);
  if (input.work_mode !== 'any') params.set('f_WT', workModes[input.work_mode]);
  return parseListings(await fetchHtml(`${source}/seeMoreJobPostings/search?${params}`, signal));
}

export async function fetchPosting(listing: Listing, signal: AbortSignal): Promise<Posting> {
  const html = await fetchHtml(`${source}/jobPosting/${listing.posting_id}`, signal);
  const $ = cheerio.load(html);
  const company = $('.topcard__org-name-link').text().trim()
    || $('.top-card-layout__card a img').attr('alt')?.trim()
    || listing.card?.company;
  const job_title = $('.top-card-layout__title').text().trim()
    || $('.top-card-layout__entity-info a').first().text().trim()
    || listing.card?.job_title;
  const location = $('.topcard__flavor--bullet').first().text().trim()
    || listing.card?.location || null;
  const level = $('.description__job-criteria-list li').filter((_, el) =>
    $(el).find('.description__job-criteria-subheader').text().includes('Seniority level')
  ).find('.description__job-criteria-text').first().text().trim() || null;
  const descriptionHtml = $('.show-more-less-html__markup').html();
  const description = descriptionHtml ? turndown.turndown(descriptionHtml).trim() : '';
  if (!company || !job_title || !description) {
    throw new ProviderError('Job source returned incomplete posting details');
  }
  return { posting_id: listing.posting_id, company, job_title, location, level, description };
}

export function logPostingFailure(postingId: string, error: unknown) {
  logger.warn({ postingId, status: error instanceof ProviderError ? error.status : undefined, err: error }, 'Posting details unavailable');
}
