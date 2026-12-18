const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseAshbyBoards, searchAshby } = require('../dist/services/ashbyService');

const input = { query: 'Full Stack Developer', location: 'Bangalore, India', posted: 'week', work_mode: 'remote' };

function posting(board, overrides = {}) {
  return {
    title: 'Full-Stack Software Engineer',
    location: 'London, United Kingdom',
    secondaryLocations: [{ location: 'Bengaluru', address: { addressCountry: 'IN' } }],
    publishedAt: new Date(Date.now() - 300_000).toISOString(),
    descriptionPlain: 'Build dashboards in React.',
    workplaceType: 'Remote',
    isListed: true,
    jobUrl: `https://jobs.ashbyhq.com/${board}/06782d3d-a3e0-4440-9b41-c58b6ce56331`,
    ...overrides,
  };
}

test('employer boards match an eligible location, work mode, date, and role', async t => {
  const board = parseAshbyBoards('filter:Example Employer');
  t.mock.method(globalThis, 'fetch', async () => Response.json({ jobs: [
    posting('filter'),
    posting('filter', { isListed: false }),
    posting('filter', { workplaceType: 'Hybrid' }),
    posting('filter', { secondaryLocations: [] }),
    posting('filter', { publishedAt: '2020-01-01T00:00:00Z' }),
    posting('filter', { descriptionPlain: '' }),
    posting('filter', { jobUrl: 'https://example.test/filter/06782d3d-a3e0-4440-9b41-c58b6ce56331' }),
  ] }));
  const result = await searchAshby(input, board);
  assert.equal(result.matches.length, 1);
  assert.equal(result.matches[0].posting.company, 'Example Employer');
  assert.equal(result.matches[0].posting.location, 'Bengaluru');
  assert.equal(result.matches[0].posting.description, 'Build dashboards in React.');
  assert.match(result.matches[0].posting.posting_id, /^filter\//);
});

test('a failed refresh uses recent cached postings and waits before retrying', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const boards = parseAshbyBoards('cache:Example Employer');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ jobs: [posting('cache')] }));
  assert.equal((await searchAshby(input, boards)).matches[0].stale, false);
  fetch.mock.mockImplementation(async () => new Response('', { status: 503 }));
  t.mock.timers.tick(6 * 60_000);
  const cached = await searchAshby(input, boards);
  assert.equal(cached.matches[0].stale, true);
  assert.ok(cached.oldestStaleAt);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal((await searchAshby(input, boards)).matches[0].stale, true);
  assert.equal(fetch.mock.callCount(), 2);
});

test('internship title aliases include SDE and engineering but exclude internal roles', () => {
  const { matchesTitle, matchesDate } = require('../dist/services/searchMatching');
  assert.equal(matchesTitle('Software Engineer Intern', 'Associate Software Development Engineer (SDE) Internship'), true);
  assert.equal(matchesTitle('Software Engineer Intern', 'Software Engineer, Internal Products'), false);
  assert.equal(matchesTitle('Software Engineer Intern', 'Software Engineering', 'Intern'), true);
  assert.equal(matchesDate(new Date('2026-01-01'), 'all', Date.parse('2026-12-01')), true);
  assert.equal(matchesDate(new Date('2026-01-01'), 'month', Date.parse('2026-12-01')), false);
});
