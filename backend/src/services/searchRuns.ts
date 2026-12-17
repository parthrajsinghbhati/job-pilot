import { randomUUID } from 'node:crypto';
import { Prisma, type SearchRun } from '@prisma/client';
import { DEMO_MODE } from '../config';
import { sampleListings, samplePosting } from './sampleJobs';
import { prisma } from '../lib/prisma';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import { fetchListingPage, fetchPosting, logPostingFailure, ProviderError, searchSchema, type Listing, type Posting } from './scraperService';
import { scoreJobIds } from './scoreService';

const leaseMs = 120_000;
const maxAttempts = 2;
const provider = DEMO_MODE ? 'sample' : 'linkedin';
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

async function savePostings(run: SearchRun, postings: Posting[], confirmedOpen = false) {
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
      INSERT INTO jobs (job_id, user_id, provider, posting_id, company, job_title, level, location, description)
      SELECT job_id, ${run.user_id}::uuid, ${provider}, posting_id, company, job_title, level, location, description
      FROM jsonb_to_recordset(${JSON.stringify(inserts)}::jsonb)
        AS record(job_id text, posting_id text, company text, job_title text, level text, location text, description text)
      ORDER BY posting_id
      ON CONFLICT (user_id, provider, posting_id) DO UPDATE SET
        company = excluded.company,
        job_title = excluded.job_title,
        location = COALESCE(excluded.location, jobs.location),
        level = COALESCE(excluded.level, jobs.level),
        description = COALESCE(excluded.description, jobs.description),
        scraped_at = now(),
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

async function runSearch(run: SearchRun) {
  try {
    const start = Date.now();
    const input = searchSchema.parse(run);
    const listingDeadline = AbortSignal.timeout(15_000);
    const listings = new Map<string, Listing>();
    let listingWarning = false;
    for (const offset of [0, 10]) {
      let page: Listing[];
      try {
        page = DEMO_MODE ? sampleListings(input, offset) : await fetchListingPage(input, offset, listingDeadline);
      } catch (error) {
        if (offset === 0) throw error;
        listingWarning = true;
        logger.warn({ runId: run.id, err: error }, 'Additional listing page unavailable');
        break;
      }
      const additions = [];
      for (const listing of page) {
        if (listings.size >= 20) break;
        if (listings.has(listing.posting_id)) continue;
        listings.set(listing.posting_id, listing);
        if (listing.card) additions.push(listing.card);
      }
      await updateRun(run, { found: listings.size });
      await savePostings(run, additions);
      if (page.length < 10 || listings.size >= 20) break;
    }
    const listingMs = Date.now() - start;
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
      await savePostings(run, usable.map(result => result.posting), true);
    }
    const detailsMs = Date.now() - start - listingMs;
    const jobs = await prisma.searchResult.findMany({
      where: { run_id: run.id }, select: { job_id: true },
    });

    if (listings.size > 0 && jobs.length === 0) {
      await updateRun(run, {
        status: 'failed', lease_until: null, finished_at: new Date(),
        message: 'The job source returned listings we could not read. Try again later.',
      });
      return;
    }

    await updateRun(run, {
      status: 'scoring', lease_until: new Date(Date.now() + leaseMs),
    });
    const ranking = jobs.length
      ? await scoreJobIds(run.user_id, jobs.map(job => job.job_id))
      : { scored: 0, failed: 0, requested: 0, hasResume: false };
    const warnings = [
      listingWarning && 'An additional results page was unavailable.',
      throttled && 'LinkedIn throttled requests for full descriptions.',
      !throttled && detailStatuses.size > 0 && `LinkedIn description requests returned HTTP ${[...detailStatuses].sort().join(', ')}.`,
      detailFailures > 0 && `Details were unavailable for ${detailFailures} postings.`,
      ranking.failed > 0 && `Could not score ${ranking.failed} postings.`,
      jobs.length > 0 && !ranking.hasResume && 'Save a resume profile to get fit scores.',
    ].filter(Boolean).join(' ');
    const status = listingWarning || detailFailures || ranking.failed ? 'partial' : 'completed';
    await updateRun(run, {
      status, scored: ranking.scored, finished_at: new Date(), lease_until: null,
      message: warnings || (jobs.length === 0 ? 'No postings matched these filters.' : null),
    });
    const timings = await prisma.searchRun.findUnique({
      where: { id: run.id }, select: { first_result_at: true, created_at: true },
    });
    logger.info({
      runId: run.id, status, listingMs, detailsMs, durationMs: Date.now() - start,
      firstResultMs: timings?.first_result_at && timings.first_result_at.getTime() - timings.created_at.getTime(),
      found: listings.size, saved: jobs.length, scored: ranking.scored, cacheHits: recent.length,
      modelJobsRequested: ranking.requested,
    }, 'Search finished');
  } catch (error) {
    logger.error({ runId: run.id, err: error }, 'Search failed');
    // A worker that lost its lease must leave the current attempt alone.
    const current = await prisma.searchRun.findFirst({
      where: claimFilter(run), select: { saved: true },
    });
    if (current) {
      const message = error instanceof ProviderError && error.status === 429
        ? 'LinkedIn throttled this search. Try again later.'
        : 'The search could not finish. Try again in a moment.';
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
