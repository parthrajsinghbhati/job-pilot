const { test } = require('node:test');
const assert = require('node:assert/strict');
const { relatedJobTitles } = require('../dist/services/relatedJobTitles');

test('SDE expands into distinct equivalent and related software job titles', () => {
  const related = relatedJobTitles('SDE');
  assert.ok(related.includes('Software Engineer'));
  assert.ok(related.includes('Software Developer'));
  assert.ok(related.includes('Software Development Engineer'));
  assert.ok(related.includes('Full Stack Developer'));
  assert.equal(new Set(related).size, related.length);
});

test('related titles retain internships, seniority, or a specific technology', () => {
  assert.ok(relatedJobTitles('sde intern').length > 0);
  assert.ok(relatedJobTitles('sde intern').every(title => title.endsWith(' Intern')));
  assert.ok(relatedJobTitles('Senior Frontend Engineer').every(title => title.startsWith('Senior ')));
  assert.ok(relatedJobTitles('Java Developer').every(title => title.startsWith('Java ')));
  assert.ok(relatedJobTitles('Python Intern').includes('Python Developer Intern'));
  assert.ok(relatedJobTitles('UI/UX Designer').includes('Product Designer'));
});

test('the original query is excluded and arbitrary strings produce no fabricated suggestions', () => {
  assert.ok(!relatedJobTitles('software engineer').some(title => title.toLowerCase() === 'software engineer'));
  assert.deepEqual(relatedJobTitles('  '), []);
  assert.deepEqual(relatedJobTitles('qzxw'), []);
});
