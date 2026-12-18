import { randomUUID } from 'node:crypto';
import { Prisma, type SearchRun } from '@prisma/client';
import { DEMO_MODE, JOB_SOURCE } from '../config';
import { hybridTitleSuggestions, suggestionsSchema } from './hybridTitleSuggestions';
import { searchTerms } from './searchMatching';
import { apifyEnabled, searchApify } from './apifyService';
import { searchYouth4work } from './youth4workService';
import { searchAshby } from './ashbyService';
import { sampleListings, samplePosting } from './sampleJobs';
import { prisma } from '../lib/prisma';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import { fetchListingPage, fetchPosting, logPostingFailure, ProviderError, searchSchema, type Listing, type Posting, type SearchInput } from './scraperService';
import { scoreJobIds } from './scoreService';

const leaseMs = 120_000;
const maxAttempts = 2;
type Provider = 'ashby' | 'linkedin' | 'sample' | 'youth4work' | 'apify';

interface SearchAttempt {
  found: number;
  descriptions: number;
  available: boolean;
  warnings: string[];
}
const active = ['fetching', 'scoring'] as const;

function claimFilter(run: SearchRun): Prisma.SearchRunWhereInput {
  return { id: run.id, attempts: run.attempts, status: { in: [...active] } };
}

async function claimRun() {
  const now = new Date();
  const expired = { status: { in: [...active] }, lease_until: { lt: now } };
  await prisma.searchRun.updateMany({
    where: { ...expired, attempts: { gte: maxAttempts } },
    data: {
      status: 'failed', lease_until: null, finished_at: now,
      message: 'Search was interrupted. Start a new search to try again.',
    },
  });
  const available: Prisma.SearchRunWhereInput = { OR: [{ status: 'queued' }, expired] };
  const candidate = await prisma.searchRun.findFirst({
    where: available,
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });
  if (!candidate) return null;

  const [run] = await prisma.searchRun.updateManyAndReturn({
    where: { ...available, id: candidate.id, attempts: candidate.attempts },
    data: {
      status: 'fetching', attempts: { increment: 1 },
      started_at: candidate.started_at ?? new Date(Math.max(now.getTime(), candidate.created_at.getTime())),
      lease_until: new Date(now.getTime() + leaseMs),
    },
  });
  return run ?? null;
}

async function updateRun(run: SearchRun, data: Prisma.SearchRunUpdateManyMutationInput) {
  const result = await prisma.searchRun.updateMany({ where: claimFilter(run), data });
  if (!result.count) throw new Error('Search lease lost');
}

async function savePostings(run: SearchRun, provider: Provider, postings: Posting[], confirmedOpen = false) {
  if (!postings.length) return;
  const inserts = postings.map(posting => ({ ...posting, job_id: randomUUID() }));
  const descriptionChanged = Prisma.sql`excluded.description IS NOT NULL
    AND excluded.description IS DISTINCT FROM jobs.description`;
  await prisma.$transaction(async tx => {
    // Lock the run row so a superseded worker cannot commit results.
    const locked = await tx.searchRun.updateMany({
      where: claimFilter(run), data: { lease_until: new Date(Date.now() + leaseMs) },
    });
    if (!locked.count) throw new Error('Search lease lost');

    const jobs = await tx.$queryRaw<{ job_id: string }[]>`
      INSERT INTO jobs (job_id, user_id, provider, posting_id, company, job_title, level, location, description, posted_at)
      SELECT job_id, ${run.user_id}::uuid, ${provider}, posting_id, company, job_title, level, location, description, posted_at
      FROM jsonb_to_recordset(${JSON.stringify(inserts)}::jsonb)
        AS record(job_id text, posting_id text, company text, job_title text, level text, location text, description text, posted_at timestamptz)
      ORDER BY posting_id
      ON CONFLICT (user_id, provider, posting_id) DO UPDATE SET
        company = excluded.company,
        job_title = excluded.job_title,
        location = COALESCE(excluded.location, jobs.location),
        level = COALESCE(excluded.level, jobs.level),
        description = COALESCE(excluded.description, jobs.description),
        scraped_at = CASE WHEN ${provider !== 'ashby' || confirmedOpen} THEN now() ELSE jobs.scraped_at END,
        posted_at = COALESCE(excluded.posted_at, jobs.posted_at),
        last_checked = CASE WHEN ${confirmedOpen} THEN now() ELSE jobs.last_checked END,
        is_active = CASE WHEN ${confirmedOpen} THEN true ELSE jobs.is_active END,
        job_state = CASE WHEN ${confirmedOpen} THEN 'new' ELSE jobs.job_state END,
        score_key = CASE WHEN ${descriptionChanged} THEN NULL ELSE jobs.score_key END,
        resume_score = CASE WHEN ${descriptionChanged} THEN NULL ELSE jobs.resume_score END,
        score_reasoning = CASE WHEN ${descriptionChanged} THEN NULL ELSE jobs.score_reasoning END,
        draft_key = CASE WHEN ${descriptionChanged} THEN NULL ELSE jobs.draft_key END
      RETURNING job_id
    `;
    const results = await tx.searchResult.createMany({
      data: jobs.map(job => ({ run_id: run.id, job_id: job.job_id })), skipDuplicates: true,
    });
    if (results.count > 0) {
      await tx.$executeRaw`
        UPDATE search_runs SET saved = saved + ${results.count},
          first_result_at = COALESCE(first_result_at, clock_timestamp())
        WHERE id = ${run.id}::uuid
      `;
    }
  });
}

async function searchLinkedIn(run: SearchRun, input: SearchInput, foundBefore: number): Promise<SearchAttempt> {
  const provider = DEMO_MODE ? 'sample' : 'linkedin';
  const listingDeadline = AbortSignal.timeout(15_000);
  const listings = new Map<string, Listing>();
  let listingWarning = false;
  let descriptions = 0;
  for (const offset of [0, 10]) {
    let page: Listing[];
    try {
      page = DEMO_MODE ? sampleListings(input, offset) : await fetchListingPage(input, offset, listingDeadline);
    } catch (error) {
      logger.warn({ runId: run.id, err: error }, 'LinkedIn listing page unavailable');
      if (offset === 0) {
        const message = error instanceof ProviderError && error.status === 429
          ? 'LinkedIn rate-limited this search.'
          : 'LinkedIn listings were unavailable.';
        return { found: 0, descriptions: 0, available: false, warnings: [message] };
      }
      listingWarning = true;
      break;
    }
    const additions = [];
    for (const listing of page) {
      if (listings.size >= 20) break;
      if (listings.has(listing.posting_id)) continue;
      listings.set(listing.posting_id, listing);
      if (listing.card) additions.push(listing.card);
    }
    await updateRun(run, { found: foundBefore + listings.size });
    await savePostings(run, provider, additions);
    if (page.length < 10 || listings.size >= 20) break;
  }
  const recent = await prisma.postingCache.findMany({
    where: {
      provider, posting_id: { in: [...listings.keys()] },
      fetched_at: { gte: new Date(Date.now() - 6 * 60 * 60 * 1000) },
    },
  });
  const cache = new Map(recent.map(posting => [posting.posting_id, posting]));
  const detailDeadline = AbortSignal.timeout(20_000);
  const detailStatuses = new Set<number>();
  let throttled = false;
  let detailFailures = 0;
  const entries = [...listings.values()];
  for (let start = 0; start < entries.length; start += 4) {
    const batch = entries.slice(start, start + 4);
    const results = await mapWithConcurrency(batch, 4, async listing => {
      const cached = cache.get(listing.posting_id);
      if (cached) return { posting: cached, cached: true };
      if (throttled || detailDeadline.aborted) return null;
      try {
        const posting = DEMO_MODE ? samplePosting(listing.posting_id) : await fetchPosting(listing, detailDeadline);
        return { posting, cached: false };
      } catch (error) {
        if (error instanceof ProviderError && error.status !== undefined) {
          detailStatuses.add(error.status);
          if (error.status === 429) throttled = true;
        }
        logPostingFailure(listing.posting_id, error);
        return null;
      }
    });
    const usable = results.filter(result => result !== null);
    detailFailures += results.length - usable.length;
    await Promise.all(usable.filter(result => !result.cached).map(({ posting }) =>
      prisma.postingCache.upsert({
        where: { provider_posting_id: { provider, posting_id: posting.posting_id } },
        create: { provider, ...posting },
        update: { ...posting, fetched_at: new Date() },
      }),
    ));
    await savePostings(run, provider, usable.map(result => result.posting), true);
    descriptions += usable.length;
  }
  const warnings = [
    listingWarning && 'A LinkedIn results page was unavailable.',
    throttled && 'LinkedIn rate-limited requests for full descriptions.',
    !throttled && detailStatuses.size > 0 && `LinkedIn description requests returned HTTP ${[...detailStatuses].sort().join(', ')}.`,
    detailFailures > 0 && `Details were unavailable for ${detailFailures} postings.`,
  ].filter((warning): warning is string => Boolean(warning));
  return { found: listings.size, descriptions, available: true, warnings };
}

async function searchEmployerBoards(run: SearchRun, input: SearchInput, foundBefore: number): Promise<SearchAttempt> {
  const { matches, unavailable, stale, available, oldestStaleAt } = await searchAshby(input);
  await updateRun(run, { found: foundBefore + matches.length });
  for (const cached of [false, true]) {
    await savePostings(run, 'ashby', matches.filter(match => match.stale === cached).map(match => match.posting), !cached);
  }
  const warnings = [
    unavailable > 0 && `${unavailable} employer boards were unavailable.`,
    stale > 0 && oldestStaleAt &&
      `Cached results from ${stale} employer boards were last refreshed as early as ${oldestStaleAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
  ].filter((warning): warning is string => Boolean(warning));
  return { found: matches.length, descriptions: matches.length, available, warnings };
}

async function searchIndiaJobs(run: SearchRun, input: SearchInput, foundBefore: number): Promise<SearchAttempt> {
  const { postings, found, failed, available } = await searchYouth4work(input);
  await updateRun(run, { found: foundBefore + found });
  await savePostings(run, 'youth4work', postings, true);
  return {
    found, descriptions: postings.length, available,
    warnings: [
      !available && 'Youth4work listings were unavailable.',
      failed > 0 && `Youth4work details were unavailable for ${failed} postings.`,
    ].filter((warning): warning is string => Boolean(warning)),
  };
}

async function searchAdditionalJobs(run: SearchRun, input: SearchInput, foundBefore: number): Promise<SearchAttempt> {
  let postings: Posting[];
  try {
    postings = await searchApify(input);
  } catch {
    return { found: 0, descriptions: 0, available: false, warnings: ['Apify listings were unavailable.'] };
  }
  await updateRun(run, { found: foundBefore + postings.length });
  await savePostings(run, 'apify', postings, true);
  return { found: postings.length, descriptions: postings.length, available: true, warnings: [] };
}

function checkingRelatedTitle(query: string) {
  return `Checking related job title "${query}".`;
}

function showingRelatedTitle(query: string) {
  return `Showing related postings for "${query}".`;
}

async function searchRelatedPostings(run: SearchRun, input: SearchInput, foundBefore: number, related: string[]) {
  const attempts: SearchAttempt[] = [];
  const previous = new Set([searchTerms(input.query).sort().join(' ')]);
  const found = () => foundBefore + attempts.reduce((total, attempt) => total + attempt.found, 0);
  const foundResults = (attempt: SearchAttempt) => attempt.descriptions > 0;

  // Employer boards are cached locally, so equivalent queries can try other titles
  // without running another paid actor or repeating a rate-limited LinkedIn request.
  for (const query of related) {
    const key = searchTerms(query).sort().join(' ');
    if (!DEMO_MODE && previous.has(key)) continue;
    previous.add(key);
    if (attempts.length >= (DEMO_MODE ? related.length : 3)) break;
    await updateRun(run, { message: checkingRelatedTitle(query), related_query: query });
    const attempt = await (DEMO_MODE ? searchLinkedIn : searchEmployerBoards)(run, { ...input, query }, found());
    attempts.push(attempt);
    if (foundResults(attempt)) return { query, attempts };
  }

  if (!DEMO_MODE && JOB_SOURCE !== 'ashby' && input.work_mode === 'any' && related.length) {
    const query = related[0];
    await updateRun(run, { message: checkingRelatedTitle(query), related_query: query });
    const attempt = await searchIndiaJobs(run, { ...input, query }, found());
    attempts.push(attempt);
    if (foundResults(attempt)) return { query, attempts };
  }
  return { query: null, attempts };
}

async function runSearch(run: SearchRun) {
  try {
    const start = Date.now();
    const input = searchSchema.parse(run);
    const storedSuggestions = suggestionsSchema.safeParse(run.related_suggestions);
    const suggestionsPromise = storedSuggestions.success
      ? Promise.resolve(storedSuggestions.data)
      : hybridTitleSuggestions(input.query, !DEMO_MODE);
    const employerFirst = JOB_SOURCE === 'auto' || JOB_SOURCE === 'ashby';
    const first = await (employerFirst ? searchEmployerBoards : searchLinkedIn)(run, input, 0);
    const attempts = [first];
    const count = (field: 'found' | 'descriptions') => attempts.reduce((total, attempt) => total + attempt[field], 0);
    if (JOB_SOURCE !== 'ashby' && !DEMO_MODE) {
      if (!employerFirst && count('descriptions') === 0) {
        attempts.push(await searchEmployerBoards(run, input, count('found')));
      }
      if (input.work_mode === 'any' && count('descriptions') < 5) {
        attempts.push(await searchIndiaJobs(run, input, count('found')));
      }
      if (count('descriptions') < 5 && apifyEnabled()) {
        await updateRun(run, { lease_until: new Date(Date.now() + leaseMs) });
        attempts.push(await searchAdditionalJobs(run, input, count('found')));
      }
      if (employerFirst && count('descriptions') < 5) {
        await updateRun(run, { lease_until: new Date(Date.now() + leaseMs) });
        attempts.push(await searchLinkedIn(run, input, count('found')));
      }
    }

    const getSavedJobs = () => prisma.searchResult.findMany({
      where: { run_id: run.id }, select: { job_id: true },
    });
    let jobs = await getSavedJobs();
    const suggestions = await suggestionsPromise;
    await updateRun(run, { related_suggestions: suggestions });
    const recoveredTitle = run.attempts > 1 && jobs.length
      ? run.related_query ?? suggestions.titles.find(title =>
          run.message === checkingRelatedTitle(title) || run.message === showingRelatedTitle(title),
        )
      : undefined;
    let relatedQuery: string | null = recoveredTitle ?? null;
    if (jobs.length === 0 && suggestions.titles.length > 0) {
      await updateRun(run, {
        message: 'No usable postings returned. Checking related job titles.',
        lease_until: new Date(Date.now() + leaseMs),
      });
      const result = await searchRelatedPostings(run, input, count('found'), suggestions.titles);
      attempts.push(...result.attempts);
      relatedQuery = result.query;
      if (relatedQuery) {
        jobs = await getSavedJobs();
      }
      await updateRun(run, {
        related_query: relatedQuery,
        message: relatedQuery ? showingRelatedTitle(relatedQuery) : null,
      });
    }
    const sourcesMs = Date.now() - start;
    const sourceWarnings = [...new Set(attempts.flatMap(attempt => attempt.warnings))];
    const found = Math.max(jobs.length, count('found'));
    if (!jobs.length && (found > 0 || attempts.every(attempt => !attempt.available))) {
      await updateRun(run, {
        status: 'failed', lease_until: null, finished_at: new Date(),
        message: sourceWarnings.join(' ') || 'The job sources did not return usable postings.',
      });
      return;
    }

    await updateRun(run, {
      status: 'scoring', lease_until: new Date(Date.now() + leaseMs),
    });
    const ranking = jobs.length
      ? await scoreJobIds(run.user_id, jobs.map(job => job.job_id), scored =>
          updateRun(run, { scored, lease_until: new Date(Date.now() + leaseMs) }),
        )
      : { scored: 0, failed: 0, timedOut: 0, requested: 0, hasResume: false, profileChanged: false };
    const warnings = [
      relatedQuery && (recoveredTitle
        ? `Includes related postings for "${relatedQuery}" with the same filters.`
        : `No usable postings returned for "${input.query}". Showing related postings for "${relatedQuery}" with the same filters.`),
      ...sourceWarnings,
      ranking.profileChanged && 'The resume changed during scoring. Run this search again for updated scores.',
      ranking.failed > 0 && `Could not score ${ranking.failed} postings.`,
      ranking.timedOut > 0 && `Scoring timed out for ${ranking.timedOut} postings. Run the same search to retry the remaining scores.`,
      jobs.length > 0 && !ranking.hasResume && 'Save a resume profile to get fit scores.',
      !jobs.length && 'No postings matched these filters.',
    ].filter(Boolean).join(' ');
    const status = sourceWarnings.length || ranking.failed || ranking.timedOut || ranking.profileChanged ? 'partial' : 'completed';
    await updateRun(run, {
      status, found, scored: ranking.scored, finished_at: new Date(), lease_until: null,
      message: warnings || null,
    });
    const timings = await prisma.searchRun.findUnique({
      where: { id: run.id }, select: { first_result_at: true, created_at: true },
    });
    logger.info({
      runId: run.id, status, sourcesMs, durationMs: Date.now() - start,
      firstResultMs: timings?.first_result_at && timings.first_result_at.getTime() - timings.created_at.getTime(),
      found, saved: jobs.length, scored: ranking.scored,
      modelJobsRequested: ranking.requested,
    }, 'Search finished');
  } catch (error) {
    logger.error({ runId: run.id, err: error }, 'Search failed');
    // A worker that lost its lease must leave the current attempt alone.
    const current = await prisma.searchRun.findFirst({
      where: claimFilter(run), select: { saved: true },
    });
    if (current) {
      const message = 'The search could not finish. Try again in a moment.';
      await updateRun(run, {
        status: current.saved ? 'partial' : 'failed',
        message,
        finished_at: new Date(), lease_until: null,
      });
    }
  }
}

let workers = 0;
let stopping = false;
const workerLimit = 2;

export function stopSearchWorker() {
  stopping = true;
}

export function wakeSearchWorker() {
  if (workers >= workerLimit || stopping) return;
  workers++;
  void (async () => {
    while (!stopping) {
      const run = await claimRun();
      if (!run) return;
      await runSearch(run);
    }
  })().catch(error => logger.error({ err: error }, 'Search worker failed'))
    .finally(() => { workers--; });
}
