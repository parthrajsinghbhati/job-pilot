import { Prisma, type SearchRun } from '@prisma/client';
import { DEMO_MODE } from '../config';
import { sampleListings, samplePosting } from './sampleJobs';
import { prisma } from '../lib/prisma';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';
import { fetchListingPage, fetchPosting, logPostingFailure, searchSchema, type Listing, type Posting } from './scraperService';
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
      started_at: candidate.started_at ?? now,
      lease_until: new Date(now.getTime() + leaseMs),
    },
  });
  return run ?? null;
}

async function updateRun(run: SearchRun, data: Prisma.SearchRunUpdateManyMutationInput) {
  const result = await prisma.searchRun.updateMany({ where: claimFilter(run), data });
  if (!result.count) throw new Error('Search lease lost');
}

async function savePosting(run: SearchRun, posting: Posting, confirmedOpen: boolean) {
  const { posting_id, description, company, job_title, location, level } = posting;
  const card = { company, job_title, location, level };
  const now = new Date();
  return prisma.$transaction(async tx => {
    // Lock the run row first, so a superseded worker cannot commit results.
    const locked = await tx.searchRun.updateMany({
      where: claimFilter(run), data: { lease_until: new Date(now.getTime() + leaseMs) },
    });
    if (!locked.count) throw new Error('Search lease lost');

    const existing = await tx.job.findUnique({
      where: { user_id_provider_posting_id: { user_id: run.user_id, provider, posting_id } },
    });
    const changedDescription = description !== null && existing?.description !== description;
    const job = await tx.job.upsert({
      where: { user_id_provider_posting_id: { user_id: run.user_id, provider, posting_id } },
      create: { ...card, description, provider, posting_id, user_id: run.user_id },
      update: {
        ...card,
        level: card.level ?? existing?.level,
        location: card.location ?? existing?.location,
        description: description ?? undefined,
        scraped_at: now,
        ...(confirmedOpen ? { is_active: true, job_state: 'new', last_checked: now } : {}),
        ...(changedDescription ? { score_key: null, resume_score: null, score_reasoning: Prisma.DbNull, draft_key: null } : {}),
      },
      select: { job_id: true },
    });
    const result = await tx.searchResult.createMany({
      data: { run_id: run.id, job_id: job.job_id }, skipDuplicates: true,
    });
    if (result.count) {
      await tx.searchRun.updateMany({
        where: { id: run.id, first_result_at: null }, data: { first_result_at: now },
      });
      await tx.searchRun.update({
        where: { id: run.id }, data: { saved: { increment: 1 } },
      });
    }
    return job.job_id;
  });
}

async function runSearch(run: SearchRun) {
  try {
    const start = Date.now();
    const input = searchSchema.parse(run);
    const deadline = AbortSignal.timeout(25_000);
    const listings = new Map<string, Listing>();
    let listingWarning = false;
    for (const offset of [0, 10]) {
      let page: Listing[];
      try {
        page = DEMO_MODE ? sampleListings(input, offset) : await fetchListingPage(input, offset, deadline);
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
      for (const card of additions) await savePosting(run, card, false);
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
    const detailResults = await mapWithConcurrency([...listings.values()], 5, async listing => {
      const cached = cache.get(listing.posting_id);
      let posting: Posting;
      try {
        posting = cached ?? (DEMO_MODE ? samplePosting(listing.posting_id) : await fetchPosting(listing, deadline));
      } catch (error) {
        logPostingFailure(listing.posting_id, error);
        return null;
      }

      if (!cached) {
        await prisma.postingCache.upsert({
          where: { provider_posting_id: { provider, posting_id: posting.posting_id } },
          create: { provider, ...posting },
          update: { ...posting, fetched_at: new Date() },
        });
      }
      return savePosting(run, posting, true);
    });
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
    const detailsFailed = detailResults.filter(jobId => jobId === null).length;
    const warnings = [
      listingWarning && 'An additional results page was unavailable.',
      detailsFailed > 0 && `Details were unavailable for ${detailsFailed} postings.`,
      ranking.failed > 0 && `Could not score ${ranking.failed} postings.`,
      jobs.length > 0 && !ranking.hasResume && 'Save a resume profile to get fit scores.',
    ].filter(Boolean).join(' ');
    const status = listingWarning || detailsFailed || ranking.failed ? 'partial' : 'completed';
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
      await updateRun(run, {
        status: current.saved ? 'partial' : 'failed',
        message: 'The search could not finish. Try again in a moment.',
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
