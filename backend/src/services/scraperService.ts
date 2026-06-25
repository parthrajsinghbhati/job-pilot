import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import * as config from '../config';
import { USER_AGENTS } from '../utils/userAgents';
import * as dbUtils from '../utils/dbUtils';
import { logger } from '../utils/logger';
import { mapWithConcurrency } from '../utils/concurrency';

const turndownService = new TurndownService({ headingStyle: 'atx' });
turndownService.remove('img');

function randomUserAgent(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function convertHtmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return '';
  try {
    const $ = cheerio.load(html);
    $('script, style, nav, footer, header, iframe, noscript').remove();
    let markdown = turndownService.turndown($.html());
    return markdown
      .split('\n')
      .filter((line, i, arr) => line.trim() !== '' || (i > 0 && arr[i - 1].trim() !== ''))
      .join('\n')
      .trim();
  } catch (error) {
    logger.error({ err: error }, 'Error during HTML to Markdown conversion');
    return '';
  }
}

async function fetchWithRetry(url: string, headers: Record<string, string>): Promise<string | null> {
  for (let attempt = 0; attempt <= config.MAX_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), config.REQUEST_TIMEOUT);

      const response = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timeoutId);

      if (!response.ok) {
        if (response.status === 429 && attempt < config.MAX_RETRIES) {
          const waitTime = (config.RETRY_DELAY_SECONDS + Math.random() * 3) * 1000;
          logger.warn({ attempt, waitSeconds: waitTime / 1000 }, '429 from LinkedIn, retrying');
          await sleep(waitTime);
          headers['User-Agent'] = randomUserAgent();
          continue;
        }
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.text();
    } catch (error: any) {
      if (attempt === config.MAX_RETRIES) {
        logger.error({ url, err: error.message }, 'Fetch failed');
        return null;
      }
      await sleep(1000 * (attempt + 1));
    }
  }
  return null;
}

/** Fast guest-API listing — no browser launch, typically <2s. */
async function fetchLinkedinJobIds(searchQuery: string, location: string): Promise<string[]> {
  const jobIdsList: string[] = [];
  let start = 0;
  const maxStart = config.LINKEDIN_MAX_START;

  logger.info({ searchQuery, maxStart }, 'Fetching job IDs via guest API');

  while (start <= maxStart) {
    const geoParam = config.LINKEDIN_GEO_ID ? `&geoId=${config.LINKEDIN_GEO_ID}` : '';
    const url =
      `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search` +
      `?keywords=${encodeURIComponent(searchQuery)}` +
      `&location=${encodeURIComponent(location)}${geoParam}` +
      `&f_TPR=${config.LINKEDIN_JOB_POSTING_DATE}&f_JT=${config.LINKEDIN_JOB_TYPE}` +
      `&f_WT=${config.LINKEDIN_F_WT}&start=${start}`;

    if (start > 0) {
      await sleep((Math.random() * 2 + 1) * 1000);
    }

    const html = await fetchWithRetry(url, { 'User-Agent': randomUserAgent() });
    if (!html) break;

    const $ = cheerio.load(html);
    const listings = $('li');
    if (listings.length === 0) break;

    let foundOnPage = 0;
    listings.each((_, el) => {
      const jobUrn = $(el).find('.base-card').attr('data-entity-urn');
      if (jobUrn?.includes('jobPosting:')) {
        const jobId = jobUrn.split(':')[3];
        if (jobId && !jobIdsList.includes(jobId)) {
          jobIdsList.push(jobId);
          foundOnPage++;
        }
      }
    });

    if (foundOnPage === 0) break;
    start += 10;
  }

  logger.info({ count: jobIdsList.length }, 'Job IDs collected');
  return jobIdsList;
}

/** Fetch one job's HTML via guest API and parse with Cheerio. */
async function fetchLinkedinJobDetails(jobId: string): Promise<any | null> {
  const url = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`;
  const html = await fetchWithRetry(url, { 'User-Agent': randomUserAgent() });
  if (!html) return null;

  try {
    const $ = cheerio.load(html);
    const jobDetails: any = { job_id: jobId, provider: 'linkedin' };

    jobDetails.company =
      $('.top-card-layout__card a img').attr('alt')?.trim() ||
      $('.topcard__org-name-link').text().trim() ||
      $('.topcard__flavor').first().text().trim() ||
      null;

    jobDetails.job_title =
      $('.top-card-layout__entity-info a').first().text().trim() ||
      $('.top-card-layout__title').text().trim() ||
      null;

    $('.description__job-criteria-list li').each((_, el) => {
      const header = $(el).find('.description__job-criteria-subheader').text();
      if (header.includes('Seniority level')) {
        jobDetails.level = $(el).find('.description__job-criteria-text').text().trim();
      }
    });

    jobDetails.location =
      $('.topcard__flavor--bullet').text().trim() ||
      $('.topcard__flavor-row .topcard__flavor').text().trim() ||
      null;

    const descriptionHtml = $('.show-more-less-html__markup').html();
    if (descriptionHtml) {
      jobDetails.description = convertHtmlToMarkdown(descriptionHtml);
    }

    return jobDetails;
  } catch (error) {
    logger.error({ jobId, err: error }, 'Error parsing job details');
    return null;
  }
}

export interface ScrapeOptions {
  /** Called with saved job IDs so scoring can start before scraping finishes. */
  onBatchSaved?: (jobIds: string[]) => Promise<void>;
}

export async function scrapeLinkedin(
  searchQuery?: string,
  location?: string,
  userId?: string,
  options?: ScrapeOptions,
) {
  const queries = searchQuery ? [searchQuery] : config.LINKEDIN_SEARCH_QUERIES;
  const loc = location || config.LINKEDIN_LOCATION;

  for (const query of queries) {
    logger.info({ query, location: loc }, 'Scraping LinkedIn');
    const jobIds = await fetchLinkedinJobIds(query, loc);
    const { existingIds, existingCompanyTitleKeys } = await dbUtils.getExistingJobs(userId);

    const newJobIds = jobIds.filter(id => !existingIds.has(id));
    const limit = config.MAX_JOBS_PER_SEARCH['linkedin'];
    const idsToProcess = newJobIds.slice(0, limit);

    logger.info({ count: idsToProcess.length }, 'Fetching job details in parallel');

    const fetched = await mapWithConcurrency(
      idsToProcess,
      config.SCRAPE_DETAIL_CONCURRENCY,
      id => fetchLinkedinJobDetails(id),
    );

    const detailedJobs: any[] = [];
    const seenInRun = new Set<string>();

    for (const details of fetched) {
      if (!details) continue;
      const company = details.company?.toLowerCase().trim() || '';
      const title = details.job_title?.toLowerCase().trim() || '';
      const key = dbUtils.normalizeJobKey(details.company, details.job_title);

      if (company && title && !seenInRun.has(key) && !existingCompanyTitleKeys.has(key)) {
        detailedJobs.push(details);
        seenInRun.add(key);
      }
    }

    if (detailedJobs.length > 0) {
      await dbUtils.saveJobs(detailedJobs, userId);
      const savedIds = detailedJobs.map(j => j.job_id).filter(Boolean);
      if (options?.onBatchSaved && savedIds.length > 0) {
        await options.onBatchSaved(savedIds);
      }
    }
  }
}
