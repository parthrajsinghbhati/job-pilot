const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scoreClient } = require('../dist/services/llmService');
const { hybridTitleSuggestions } = require('../dist/services/hybridTitleSuggestions');

test('mapped titles and the sample environment skip Groq', async t => {
  const generate = t.mock.method(scoreClient, 'generateContent', async () => {
    throw new Error('Unexpected AI call');
  });
  const mapped = await hybridTitleSuggestions('SDE Intern');
  assert.equal(mapped.source, 'mapping');
  assert.ok(mapped.titles.includes('Software Engineer Intern'));
  const sample = await hybridTitleSuggestions('Bioinformatics Scientist', false);
  assert.equal(sample.source, 'fallback');
  assert.equal(generate.mock.callCount(), 0);
});

test('unknown titles use one shared AI request and filter invalid or unsuitable alternatives', async t => {
  const generate = t.mock.method(scoreClient, 'generateContent', async prompt => {
    assert.deepEqual(JSON.parse(prompt), { jobTitle: 'Robotics Perception Intern' });
    return { titles: [
      'Robotics Perception Intern', 'Computer Vision Intern', 'computer vision intern',
      'Senior Robotics Engineer', 'https://example.com', 'Robotics Research Intern',
    ] };
  });
  const [first, second] = await Promise.all([
    hybridTitleSuggestions('Robotics Perception Intern'),
    hybridTitleSuggestions('Robotics Perception Intern'),
  ]);
  assert.deepEqual(first, { source: 'ai', titles: ['Computer Vision Intern', 'Robotics Research Intern'] });
  assert.deepEqual(second, first);
  assert.deepEqual(await hybridTitleSuggestions('Robotics Perception Intern'), first);
  assert.equal(generate.mock.callCount(), 1);
});

test('model outages retain deterministic alternatives', async t => {
  t.mock.method(scoreClient, 'generateContent', async () => {
    throw new Error('Model unavailable');
  });
  const result = await hybridTitleSuggestions('Quantum Research Scientist');
  assert.equal(result.source, 'fallback');
  assert.ok(result.titles.includes('Quantum Research Researcher'));
});
