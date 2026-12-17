const { setTimeout: delay } = require('node:timers/promises');
const originalFetch = globalThis.fetch;

globalThis.fetch = async (input, options) => {
  const { hostname } = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (hostname === 'www.linkedin.com') return new Response('', { status: 429 });
  if (hostname === 'api.ashbyhq.com') return Response.json({
    jobs: Array.from({ length: 5 }, (_, index) => ({
      title: 'Fullstack Software Engineer',
      location: 'Bengaluru',
      address: { postalAddress: { addressCountry: 'India' } },
      workplaceType: 'Hybrid',
      isListed: true,
      publishedAt: new Date(Date.now() - 300_000 - index * 1000).toISOString(),
      descriptionPlain: `Build dashboards in React. Maintain unit tests and PostgreSQL migrations. Test posting ${index}.`,
      jobUrl: `https://jobs.ashbyhq.com/fixture/06782d3d-a3e0-4440-9b41-c58b6ce5633${index}`,
    })),
  });
  if (hostname === 'api.groq.com') {
    const body = JSON.parse(options?.body ?? '{}');
    if (!body.messages?.some(message => message.content.includes('Maintain unit tests and PostgreSQL migrations'))) {
      return Response.json({ error: { message: 'Description missing from scoring input' } }, { status: 400 });
    }
    if (body.messages.some(message => message.content.includes('Test posting 4.'))) await delay(800);
    return Response.json({
      choices: [{ message: { content: JSON.stringify({
        score: 80,
        matched_skills: ['React'],
        missing_skills: ['PostgreSQL'],
        reasoning: 'The profile includes React.',
      }) } }],
    });
  }
  return originalFetch(input, options);
};
