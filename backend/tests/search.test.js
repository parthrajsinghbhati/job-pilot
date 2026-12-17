const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fetchListingPage, parseListings, searchSchema } = require('../dist/services/scraperService');
const { classifyPosting } = require('../dist/services/jobManagerService');

const input = searchSchema.parse({ query: 'developer' });

test('listing parser preserves distinct openings with the same title and company', () => {
  const card = id => `<li data-entity-urn="urn:li:jobPosting:${id}">
    <h3 class="base-search-card__title">Developer</h3><h4 class="base-search-card__subtitle">Studio</h4>
  </li>`;
  assert.deepEqual(parseListings(card(123) + card(123) + card(456)).map(item => item.posting_id), ['123', '456']);
});

test('listing parser distinguishes empty results from unexpected markup', () => {
  assert.deepEqual(parseListings(''), []);
  assert.deepEqual(parseListings('<div class="no-results">No results</div>'), []);
  assert.throws(() => parseListings('<html>Please sign in</html>'), { message: /unrecognized/ });
});

test('provider throttling surfaces a failure without another request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 429 }));
  await assert.rejects(fetchListingPage(input, 0, AbortSignal.timeout(1000)), { status: 429 });
  assert.equal(fetch.mock.callCount(), 1);
});

test('uncertain provider responses do not mark postings as removed', () => {
  assert.equal(classifyPosting(429, ''), 'unknown');
  assert.equal(classifyPosting(503, ''), 'unknown');
  assert.equal(classifyPosting(200, 'Sign in to view'), 'unknown');
  assert.equal(classifyPosting(404, ''), 'removed');
  assert.equal(classifyPosting(200, 'No longer accepting applications'), 'removed');
  assert.equal(classifyPosting(200, '<div class="show-more-less-html__markup">Description</div>'), 'active');
});
