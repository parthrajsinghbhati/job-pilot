import type api from './api';
import { ApiError } from './api';
import type { Job, Profile, SearchRun, SearchInput, Draft } from './types';

const exampleProfile: Profile = {
  name: 'Nina Shah', email: '', phone: '', location: 'Bengaluru, India',
  summary: 'Software engineering student building accessible full-stack web applications.',
  skills: ['React', 'TypeScript', 'Node.js', 'SQL'],
  experience: [], education: [],
  projects: [{ name: 'Inventory dashboard', description: 'Built a React dashboard with a Node.js API and SQL database.', url: '' }],
};

const listings = [
  { id: 'sample-intern', title: 'Software Engineer Intern', company: 'Papertrail Studio', location: 'Bengaluru, India',
    mode: 'hybrid', requirements: ['React', 'TypeScript', 'Git', 'Testing'], description: 'Develop accessible React components, maintain tests and take part in code reviews.' },
  { id: 'sample-backend', title: 'Software Engineer Intern – Backend', company: 'Harborline Tools', location: 'India',
    mode: 'remote', requirements: ['Node.js', 'SQL', 'Docker', 'Git'], description: 'Build API endpoints, validate data and optimize database queries.' },
  { id: 'sample-frontend', title: 'Frontend Developer', company: 'Juniper Ledger', location: 'Mumbai, India',
    mode: 'onsite', requirements: ['React', 'Accessibility', 'TypeScript', 'CSS'], description: 'Build responsive reporting dashboards and improve keyboard navigation.' },
];

export function createPublicDemo(): typeof api {
  let profile = structuredClone(exampleProfile);
  let run: SearchRun | null = null;
  let resultIds: string[] = [];
  let suggestions: string[] = [];
  const jobs = new Map<string, Job>();

  function score(listing: typeof listings[number]) {
    const skills = new Set(profile.skills.map(skill => skill.toLowerCase()));
    const matched = listing.requirements.filter(skill => skills.has(skill.toLowerCase()));
    return {
      resume_score: Math.round(matched.length / listing.requirements.length * 100),
      score_reasoning: {
        matched_skills: matched,
        missing_skills: listing.requirements.filter(skill => !matched.includes(skill)),
        reasoning: 'The sample score is based on skills listed in the fictional job and your demo profile.',
      },
    };
  }

  function search(input: SearchInput) {
    const time = new Date().toISOString();
    const words = input.query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const eligible = listings.filter(listing =>
      listing.location.toLowerCase().includes(input.location.toLowerCase().trim()) &&
      (input.work_mode === 'any' || input.work_mode === listing.mode),
    );
    let selected = eligible.filter(listing => words.every(word => listing.title.toLowerCase().includes(word)));
    suggestions = [];
    let related: string | null = null;
    const roleSearch = words.some(word => ['sde', 'swe', 'software', 'developer', 'engineer', 'intern', 'internship'].includes(word));
    if (roleSearch) {
      const internship = words.some(word => ['intern', 'internship'].includes(word));
      const titles = internship
        ? ['Software Engineer Intern', 'Software Developer Intern', 'Software Development Engineer Intern']
        : ['Software Engineer', 'Software Developer', 'Software Development Engineer', 'Frontend Developer'];
      suggestions = titles.filter(title => title.toLowerCase() !== input.query.toLowerCase());
      if (selected.length === 0) {
        for (const title of suggestions) {
          const terms = title.toLowerCase().split(' ');
          selected = eligible.filter(listing => terms.every(term => listing.title.toLowerCase().includes(term)));
          if (selected.length) {
            related = title;
            break;
          }
        }
      }
    }
    resultIds = selected.map(listing => {
      const prior = jobs.get(listing.id);
      jobs.set(listing.id, {
        job_id: listing.id, posting_id: listing.id, provider: 'sample',
        company: listing.company, job_title: listing.title, location: listing.location, level: null,
        description: listing.description, status: prior?.status ?? 'new', notes: prior?.notes ?? null,
        is_active: true, ...score(listing),
      });
      return listing.id;
    });
    run = {
      ...input, id: crypto.randomUUID(), status: 'completed', found: selected.length, saved: selected.length,
      scored: selected.length, message: related
        ? `No usable postings returned for "${input.query}". Showing related postings for "${related}" with the same filters.`
        : selected.length ? null : 'No fictional postings match the filters.',
      created_at: time, first_result_at: selected.length ? time : null, finished_at: time,
    };
    return run;
  }
  search({ query: 'Software Engineer Intern', location: 'India', posted: 'all', work_mode: 'any' });

  function page(rows: Job[], searchParams: URLSearchParams) {
    const number = Number(searchParams.get('page') || '1');
    const limit = Number(searchParams.get('limit') || '10');
    const ranked = rows.slice().sort((a, b) => (b.resume_score ?? -1) - (a.resume_score ?? -1));
    return { jobs: ranked.slice((number - 1) * limit, number * limit),
      pagination: { page: number, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) } };
  }

  const response = <T>(data: unknown): { data: T } => ({ data: data as T });
  return {
    async get<T>(endpoint: string) {
      const url = new URL(endpoint, 'https://demo.invalid');
      const path = url.pathname;
      if (path === '/searches/latest') return response<T>({ run });
      if (path.startsWith('/resume/')) return response<T>({ baseResume: { resume_data: profile }, demoMode: true });
      if (path.startsWith('/searches/')) {
        return response<T>({ run, ...page(resultIds.map(id => jobs.get(id)!), url.searchParams), suggestions });
      }
      if (path.startsWith('/jobs/')) {
        const stage = url.searchParams.get('stage');
        const rows = [...jobs.values()].filter(job => !stage || (stage === 'tracked' ? job.status !== 'new' : stage === job.status));
        return response<T>(page(rows, url.searchParams));
      }
      throw new ApiError('This action is unavailable in the sample demo.', 404);
    },
    async post<T>(endpoint: string, body?: unknown) {
      if (endpoint === '/scrape') return response<T>({ run: search(body as SearchInput) });
      if (endpoint === '/resume') {
        profile = structuredClone((body as { resume_data: Profile }).resume_data);
        for (const job of jobs.values()) {
          job.resume_score = null;
          job.score_reasoning = null;
        }
        return response<T>({ baseResume: { resume_data: profile } });
      }
      const match = endpoint.match(/^\/jobs\/([^/]+)\/tailor$/);
      const listing = listings.find(item => item.id === match?.[1]);
      if (listing) {
        const { matched_skills } = score(listing).score_reasoning;
        const draft: Draft = {
          ...profile, id: crypto.randomUUID(),
          skills: [...new Set([...matched_skills.filter(skill => profile.skills.includes(skill)), ...profile.skills])],
        };
        return response<T>({ customizedResume: draft });
      }
      throw new ApiError('This action is unavailable in the sample demo.', 400);
    },
    async patch<T>(endpoint: string, body: unknown) {
      const id = endpoint.split('/').pop() ?? '';
      const job = jobs.get(id);
      if (!job) throw new ApiError('Sample job not found.', 404);
      Object.assign(job, body);
      return response<T>({ job: { ...job } });
    },
    async postBlob() {
      throw new ApiError('PDF downloads are available in the signed-in workspace.', 400);
    },
  };
}
