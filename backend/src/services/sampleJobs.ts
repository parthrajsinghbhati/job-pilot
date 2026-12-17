import type { Listing, Posting, SearchInput } from './scraperService';

const jobs = [
  {
    posting_id: 'sample-frontend', job_title: 'Frontend Developer', company: 'Papertrail Studio',
    location: 'Bengaluru, India', level: 'Associate', work_mode: 'hybrid',
    requirements: ['React', 'TypeScript', 'Accessibility', 'Playwright'],
    description: 'Build an accessible reporting dashboard using React and TypeScript. Write component tests with Playwright and improve keyboard navigation.',
  },
  {
    posting_id: 'sample-fullstack', job_title: 'Full-stack Developer', company: 'Harborline Tools',
    location: 'India', level: 'Junior', work_mode: 'remote',
    requirements: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
    description: 'Build a customer portal across a React frontend, a Node.js API, and PostgreSQL. Work with the team to measure and improve API latency.',
  },
  {
    posting_id: 'sample-backend', job_title: 'Backend Developer', company: 'Juniper Ledger',
    location: 'Pune, India', level: 'Associate', work_mode: 'onsite',
    requirements: ['Node.js', 'PostgreSQL', 'Docker', 'TypeScript'],
    description: 'Develop transaction reporting and background processing in Node.js and PostgreSQL. Package the service with Docker and maintain TypeScript tests.',
  },
] satisfies (Posting & { work_mode: string; requirements: string[] })[];

export function sampleListings(input: SearchInput, offset: number): Listing[] {
  if (offset > 0) return [];
  const words = input.query.toLowerCase().split(/[\s-]+/);
  return jobs.filter(job => {
    const searchable = job.job_title.toLowerCase();
    return words.every(word => searchable.includes(word))
      && job.location.toLowerCase().includes(input.location.toLowerCase())
      && (input.work_mode === 'any' || input.work_mode === job.work_mode);
  }).map(({ posting_id, job_title, company, location, level }) => ({
    posting_id, card: { posting_id, job_title, company, location, level, description: null },
  }));
}

export function samplePosting(postingId: string) {
  const job = jobs.find(item => item.posting_id === postingId);
  if (!job) throw new Error('Unknown sample posting');
  const { posting_id, job_title, company, location, level, description } = job;
  return { posting_id, job_title, company, location, level, description };
}

export function sampleFit(postingId: string, skills: string[]) {
  const requirements = jobs.find(job => job.posting_id === postingId)?.requirements ?? [];
  const normalized = new Set(skills.map(skill => skill.trim().toLowerCase()));
  const matched_skills = requirements.filter(skill => normalized.has(skill.toLowerCase()));
  const missing_skills = requirements.filter(skill => !normalized.has(skill.toLowerCase()));
  return {
    score: requirements.length ? Math.round(100 * matched_skills.length / requirements.length) : 0,
    matched_skills, missing_skills,
    reasoning: `Sample score based on ${matched_skills.length} of ${requirements.length} listed skills.`,
  };
}
