import * as config from '../config';
import { prisma } from '../lib/prisma';
import { mapWithConcurrency } from '../utils/concurrency';
import { logger } from '../utils/logger';

function getUtcNow(): Date {
  return new Date();
}

function getPastDate(days: number): Date {
  const date = getUtcNow();
  date.setDate(date.getDate() - days);
  return date;
}

export function classifyPosting(status: number, html: string): 'active' | 'removed' | 'unknown' {
  if (status === 404 || status === 410) return 'removed';
  if (status !== 200) return 'unknown';
  if (/this job is no longer available|job is closed|no longer accepting applications/i.test(html)) {
    return 'removed';
  }
  return html.includes('show-more-less-html__markup') ? 'active' : 'unknown';
}

async function checkPosting(postingId: string) {
  try {
    const response = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${encodeURIComponent(postingId)}`, {
      signal: AbortSignal.timeout(5_000), redirect: 'manual',
    });
    const html = response.ok ? await response.text() : '';
    if (!response.ok) await response.body?.cancel();
    return classifyPosting(response.status, html);
  } catch (error) {
    logger.warn({ postingId, err: error }, 'Could not verify posting status');
    return 'unknown';
  }
}

export async function markExpiredJobs() {
  logger.info('Task: mark expired jobs');
  const expiryDate = getPastDate(config.JOB_EXPIRY_DAYS);
  const excludedStatuses = ['saved', 'applied', 'offer', 'interviewing', 'rejected'];

  try {
    const jobsToExpire = await prisma.job.findMany({
      where: {
        scraped_at: { lt: expiryDate },
        status: { notIn: excludedStatuses },
        is_active: true,
      },
      select: { job_id: true }
    });

    if (jobsToExpire.length > 0) {
      const jobIds = jobsToExpire.map((j: any) => j.job_id);
      await prisma.job.updateMany({
        where: { job_id: { in: jobIds }, status: { notIn: excludedStatuses }, scraped_at: { lt: expiryDate } },
        data: { 
          job_state: 'expired', 
          is_active: false 
        }
      });
      logger.info({ count: jobIds.length }, 'Marked jobs as expired');
    } else {
      logger.info('No jobs found for expiration');
    }
  } catch (error) {
    logger.error({ err: error }, 'Error marking expired jobs');
  }
}

export async function checkJobActivity() {
  logger.info('Task: check job activity');
  const checkOlderThan = getPastDate(config.JOB_CHECK_DAYS);
  const now = getUtcNow();

  try {
    const excludedStatuses = ['saved', 'applied', 'offer', 'interviewing', 'rejected'];
    const jobsToCheck = await prisma.job.findMany({
      where: {
        is_active: true,
        provider: 'linkedin',
        status: { notIn: excludedStatuses },
        last_checked: { lt: checkOlderThan },
      },
      select: { job_id: true, posting_id: true, last_checked: true },
      orderBy: { last_checked: 'asc' },
      take: config.JOB_CHECK_LIMIT,
    });

    if (jobsToCheck.length === 0) return;

    const postingIds = [...new Set(jobsToCheck.map(job => job.posting_id ?? job.job_id))];
    const outcomes = await mapWithConcurrency(postingIds, 3, async postingId =>
      [postingId, await checkPosting(postingId)] as const,
    );
    const outcomeById = new Map(outcomes);
    for (const job of jobsToCheck) {
      const status = outcomeById.get(job.posting_id ?? job.job_id);
      await prisma.job.updateMany({
        where: { job_id: job.job_id, last_checked: job.last_checked },
        data: {
          last_checked: now,
          ...(status === 'removed' ? { job_state: 'removed', is_active: false } : {}),
        },
      });
    }
    logger.info({ checked: jobsToCheck.length }, 'Activity check complete');
  } catch (error) {
    logger.error({ err: error }, 'Error checking job activity');
  }
}
