const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { PrismaClient } = require('@prisma/client');

const database = process.env.TEST_DATABASE_URL;
const port = Number(process.env.TEST_PORT || 18383);
const baseURL = `http://127.0.0.1:${port}`;

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(baseURL + path, { headers, method, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
}

async function json(path, options, status = 200) {
  const response = await request(path, options);
  const data = await response.json();
  assert.equal(response.status, status, `${path}: ${JSON.stringify(data)}`);
  return data;
}

async function ready() {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await request('/ready').then(response => response.ok, () => false)) return;
    await delay(125);
  }
  assert.fail('API did not start with a working test database');
}

async function finishSearch(token, runId) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const data = await json(`/searches/${runId}`, { token });
    if (['completed', 'partial', 'failed'].includes(data.run.status)) return data;
    await delay(125);
  }
  assert.fail('Search did not reach a terminal status');
}

async function search(token, query = 'Frontend Developer') {
  const { run } = await json('/scrape', { method: 'POST', token, body: { query, location: 'India' } }, 202);
  return finishSearch(token, run.id);
}

async function startServer(t, env, nodeOptions = []) {
  const server = spawn(process.execPath, [...nodeOptions, 'dist/server.js'], {
    env: {
      ...process.env, DATABASE_URL: database, PORT: String(port), ...env,
      NODE_ENV: 'production', JWT_SECRET: 'jobpilot-integration-secret-local-only',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let serverErrors = '';
  server.stderr.on('data', chunk => { serverErrors += String(chunk); });
  t.after(async () => {
    if (server.exitCode !== null) return;
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    await stopped;
  });
  await ready().catch(error => { throw new Error(`${error.message}\n${serverErrors}`); });

}

async function account() {
  return json('/auth/signup', {
    method: 'POST', body: { email: `${randomUUID()}@example.test`, password: 'integration-test-password' },
  }, 201);
}
async function saveProfile(token, skills) {
  await json('/resume', { method: 'POST', token, body: {
    resume_data: { name: 'Nina Shah', skills, summary: 'Builds accessible React applications.' },
  } });
}


const integrationOptions = {
  skip: !database && 'Set TEST_DATABASE_URL to a migrated disposable PostgreSQL database.',
  timeout: 90_000,
};

test('demo search, account isolation, tracking, score refresh, and reviewed PDF', integrationOptions, async t => {
  const db = new PrismaClient({ datasourceUrl: database });
  t.after(() => db.$disconnect());
  await startServer(t, { JOB_SOURCE: 'sample' });

  const [first, second] = await Promise.all([account(), account()]);
  await Promise.all([saveProfile(first.token, ['React', 'TypeScript']), saveProfile(second.token, ['Playwright'])]);

  const [firstSearch, secondSearch] = await Promise.all([search(first.token), search(second.token)]);
  assert.equal(firstSearch.run.status, 'completed');
  assert.equal(secondSearch.run.status, 'completed');
  assert.equal(firstSearch.run.saved, 1);
  assert.equal(firstSearch.run.scored, 1);
  assert.ok(firstSearch.run.first_result_at);
  const [firstJob] = firstSearch.jobs;
  const [secondJob] = secondSearch.jobs;
  assert.equal(firstJob.posting_id, secondJob.posting_id);
  assert.notEqual(firstJob.job_id, secondJob.job_id);
  assert.equal(firstJob.resume_score, 50);
  assert.equal(secondJob.resume_score, 25);
  await json(`/searches/${firstSearch.run.id}`, { token: second.token }, 404);
  await json(`/jobs/${firstJob.job_id}/tailor`, { method: 'POST', token: second.token }, 404);
  await json(`/jobs/${firstJob.job_id}`, { method: 'PATCH', token: second.token, body: { status: 'saved' } }, 404);

  await json(`/jobs/${firstJob.job_id}`, { method: 'PATCH', token: first.token,
    body: { status: 'applied', notes: 'Sent a tailored resume.' } });
  const tracked = await json(`/jobs/${first.user.id}?stage=tracked`, { token: first.token });
  assert.equal(tracked.pagination.total, 1);
  assert.equal(tracked.jobs[0].job_id, firstJob.job_id);
  assert.equal((await json(`/jobs/${first.user.id}?stage=saved`, { token: first.token })).pagination.total, 0);
  const empty = await search(first.token, 'Unmatched title');
  assert.equal(empty.run.status, 'completed');
  assert.deepEqual(empty.jobs, []);
  assert.equal((await json('/searches/latest', { token: first.token })).run.id, empty.run.id);

  const related = await search(first.token, 'Frontend Engineer');
  assert.equal(related.run.status, 'completed');
  assert.equal(related.run.query, 'Frontend Engineer');
  assert.match(related.run.message, /Showing related postings for "Frontend Developer"/);
  assert.ok(related.suggestions.includes('Frontend Developer'));
  assert.equal(related.suggestionSource, 'mapping');
  assert.equal(related.jobs.length, 1);
  assert.equal(related.jobs[0].job_title, 'Frontend Developer');

  const interruptedRelated = await db.searchRun.create({ data: {
    user_id: first.user.id, query: 'Frontend Engineer', location: 'India',
    work_mode: 'any', posted: 'all', status: 'scoring', attempts: 1,
    saved: 1, found: 1, message: 'Showing related postings for "Frontend Developer".',
    lease_until: new Date(Date.now() - 1000),
    results: { create: { job_id: firstJob.job_id } },
  } });
  const recoveredRelated = await finishSearch(first.token, interruptedRelated.id);
  assert.match(recoveredRelated.run.message, /Includes related postings for "Frontend Developer"/);
  assert.equal(recoveredRelated.run.found, 1);
  const noRemote = await json('/scrape', { method: 'POST', token: first.token,
    body: { query: 'Frontend Engineer', location: 'India', work_mode: 'remote', posted: 'week' },
  }, 202);
  const strict = await finishSearch(first.token, noRemote.run.id);
  assert.equal(strict.run.saved, 0);
  assert.ok(strict.suggestions.includes('Frontend Developer'));
  assert.equal(strict.run.work_mode, 'remote');
  assert.equal(strict.run.posted, 'week');
  await saveProfile(first.token, ['React', 'TypeScript', 'Accessibility', 'Playwright']);
  const history = await json(`/jobs/${first.user.id}`, { token: first.token });
  assert.equal(history.jobs[0].resume_score, null);
  const refreshed = await search(first.token);
  assert.equal(refreshed.jobs[0].resume_score, 100);
  assert.equal(refreshed.jobs[0].notes, 'Sent a tailored resume.');
  assert.equal(refreshed.jobs[0].status, 'applied');

  const interrupted = await db.searchRun.create({ data: {
    user_id: first.user.id, query: 'Frontend Developer', location: 'India',
    posted: 'week', work_mode: 'any', status: 'fetching', attempts: 1,
    lease_until: new Date(Date.now() - 1000),
  } });
  assert.equal((await finishSearch(first.token, interrupted.id)).run.status, 'completed');
  assert.equal((await db.searchRun.findUnique({ where: { id: interrupted.id } })).attempts, 2);

  const endpoint = `/jobs/${firstJob.job_id}/tailor`;
  const options = { method: 'POST', token: first.token };
  const { customizedResume } = await json(endpoint, options);
  assert.equal((await json(endpoint, options)).customizedResume.id, customizedResume.id);

  if (process.env.TEST_PDF === '1') {
    const response = await request(`/jobs/${firstJob.job_id}/resume.pdf`, {
      ...options, body: { draftId: customizedResume.id },
    });
    assert.equal(response.status, 200, response.ok ? '' : await response.text());
    assert.match(response.headers.get('content-type'), /^application\/pdf/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse({ data: bytes });
    try {
      assert.match((await parser.getText()).text, /Nina Shah/);
    } finally {
      await parser.destroy();
    }
  }
});

test('a throttled LinkedIn search saves and scores an employer posting', integrationOptions, async t => {
  await startServer(t, { JOB_SOURCE: 'linkedin', ASHBY_BOARDS: 'fixture:Example Employer', LLM_API_KEY: 'test-only' },
    ['--require', './tests/fixtures/fallback-fetch.cjs']);
  const { token } = await account();
  await saveProfile(token, ['React']);
  const { run } = await json('/scrape', {
    method: 'POST', token, body: { query: 'Full Stack Developer', location: 'India' },
  }, 202);
  let observedProgress = false;
  let result;
  for (let attempt = 0; attempt < 80; attempt++) {
    result = await json(`/searches/${run.id}`, { token });
    if (result.run.status === 'scoring' && result.run.scored === 4) {
      assert.equal(result.jobs.filter(job => job.resume_score !== null).length, 4);
      observedProgress = true;
    }
    if (['completed', 'partial', 'failed'].includes(result.run.status)) break;
    await delay(125);
  }
  assert.ok(observedProgress, 'the first scores should arrive while the last job is still being scored');
  assert.equal(result.run.status, 'partial');
  assert.match(result.run.message, /LinkedIn rate-limited/);
  assert.equal(result.run.found, 5);
  assert.equal(result.run.saved, 5);
  assert.equal(result.run.scored, 5);
  assert.ok(result.jobs.every(job => job.provider === 'ashby' && job.resume_score === 80 && job.posted_at));
});

test('India internship search finds and scores a matching older open posting on the Any date filter', integrationOptions, async t => {
  await startServer(t, { JOB_SOURCE: 'auto', ASHBY_BOARDS: 'fixture:Example Employer', LLM_API_KEY: 'test-only' },
    ['--require', './tests/fixtures/fallback-fetch.cjs']);
  const { token } = await account();
  await saveProfile(token, ['React']);
  const input = { query: 'Software Engineer Intern', location: 'India', work_mode: 'any', posted: 'all' };
  const { run } = await json('/scrape', { method: 'POST', token, body: input }, 202);
  const result = await finishSearch(token, run.id);
  assert.match(result.run.message, /LinkedIn rate-limited/);
  assert.equal(result.run.found, 1);
  assert.equal(result.run.saved, 1);
  assert.equal(result.run.scored, 1);
  assert.equal(result.jobs[0].provider, 'youth4work');
  assert.match(result.jobs[0].posting_id, /^example-data\/jobs\/248779-/);
  assert.equal(result.jobs[0].resume_score, 80);
  const recent = await json('/scrape', { method: 'POST', token, body: { ...input, posted: 'month' } }, 202);
  const noOldJobs = await finishSearch(token, recent.run.id);
  assert.equal(noOldJobs.run.saved, 0);
});

test('AI title suggestions are persisted and recover an unfamiliar title search', integrationOptions, async t => {
  const db = new PrismaClient({ datasourceUrl: database });
  t.after(() => db.$disconnect());
  await startServer(t, { JOB_SOURCE: 'auto', ASHBY_BOARDS: 'fixture:Example Employer', LLM_API_KEY: 'test-only' },
    ['--require', './tests/fixtures/fallback-fetch.cjs']);
  const { token } = await account();
  await saveProfile(token, ['React']);
  const input = { query: 'Web Application Programmer', location: 'India', work_mode: 'hybrid', posted: 'week' };
  const { run } = await json('/scrape', { method: 'POST', token, body: input }, 202);
  const result = await finishSearch(token, run.id);
  assert.equal(result.suggestionSource, 'ai');
  assert.deepEqual(result.suggestions, ['Fullstack Software Engineer', 'Full Stack Developer']);
  assert.equal(result.run.query, input.query);
  assert.equal(result.run.work_mode, input.work_mode);
  assert.equal(result.run.posted, input.posted);
  assert.match(result.run.message, /Showing related postings for "Fullstack Software Engineer"/);
  assert.equal(result.run.saved, 5);
  assert.equal(result.run.scored, 5);
  const stored = await db.searchRun.findUnique({ where: { id: run.id } });
  assert.deepEqual(stored.related_suggestions, { source: 'ai', titles: result.suggestions });
  assert.equal(stored.related_query, 'Fullstack Software Engineer');
  const refreshed = await json(`/searches/${run.id}`, { token });
  assert.deepEqual(refreshed.suggestions, result.suggestions);
  assert.equal(refreshed.suggestionSource, 'ai');
});
