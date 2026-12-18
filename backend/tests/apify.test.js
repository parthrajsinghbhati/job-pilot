const assert = require('node:assert/strict');
const { test } = require('node:test');
const { apifyEnabled, searchApify, parseApifyJobs } = require('../dist/services/apifyService');

const input = { query: 'Software Engineer Intern', location: 'India', work_mode: 'remote', posted: 'all' };
const row = {
  jobTitle: 'Software Engineering Intern', companyName: 'Example Employer',
  applicationLink: 'https://example.test/careers/intern', descriptionText: 'Build React applications.',
  location: 'Remote, India', locationType: 'Remote', jobType: 'Internship', datePosted: '2025-01-01',
};

test('Apify results respect internship, location, workplace mode, date and link requirements', () => {
  const filtered = parseApifyJobs([
    row,
    { ...row, applicationLink: 'javascript:alert(1)' },
    { ...row, jobTitle: 'Software Engineer', jobType: 'Full Time' },
    { ...row, location: 'Remote, Canada' },
    { ...row, locationType: 'In-Person' },
  ], input);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].posting_id, row.applicationLink);
  assert.equal(parseApifyJobs([row], { ...input, posted: 'month' }).length, 0);
});

test('optional Apify requests enforce configured charge and reuse identical searches', async t => {
  const first = process.env.APIFY_API_TOKEN;
  const token = process.env.APIFY_TOKEN;
  const max = process.env.APIFY_MAX_CHARGE_USD;
  delete process.env.APIFY_API_TOKEN;
  delete process.env.APIFY_TOKEN;
  delete process.env.APIFY_MAX_CHARGE_USD;
  assert.equal(apifyEnabled(), false);
  process.env.APIFY_API_TOKEN = 'synthetic-test-token';
  process.env.APIFY_MAX_CHARGE_USD = '0.10';
  t.after(() => {
    for (const [key, value] of Object.entries({ APIFY_API_TOKEN: first, APIFY_TOKEN: token, APIFY_MAX_CHARGE_USD: max })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('maxTotalChargeUsd'), '0.1');
    assert.equal(params.get('forcePermissionLevel'), 'LIMITED_PERMISSIONS');
    assert.equal(params.get('maxItems'), '15');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-test-token');
    const body = JSON.parse(options.body);
    assert.deepEqual(body.jobTypes, ['Internship']);
    assert.deepEqual(body.locations, ['India']);
    assert.deepEqual(body.locationTypes, ['Remote']);
    return Response.json([row]);
  });
  assert.equal((await searchApify(input)).length, 1);
  assert.equal((await searchApify(input)).length, 1);
  assert.equal(fetch.mock.callCount(), 1);
});
