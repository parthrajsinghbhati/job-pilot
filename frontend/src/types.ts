export type WorkMode = 'any' | 'onsite' | 'remote' | 'hybrid';
export type DateRange = 'day' | 'week' | 'month' | 'all';
export type SearchStatus = 'queued' | 'fetching' | 'scoring' | 'completed' | 'partial' | 'failed';

export interface SearchInput {
  query: string;
  location: string;
  work_mode: WorkMode;
  posted: DateRange;
}

export interface SearchRun extends SearchInput {
  id: string;
  status: SearchStatus;
  found: number;
  saved: number;
  scored: number;
  message: string | null;
  created_at: string;
  first_result_at: string | null;
  finished_at: string | null;
}

export type ApplicationStatus = 'new' | 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected';
export const applicationStatuses: ApplicationStatus[] = ['new', 'saved', 'applied', 'interviewing', 'offer', 'rejected'];

export interface Job {
  job_id: string;
  posting_id: string | null;
  provider: string | null;
  company: string | null;
  job_title: string | null;
  location: string | null;
  level: string | null;
  description: string | null;
  resume_score: number | null;
  score_reasoning: { reasoning: string; matched_skills: string[]; missing_skills: string[] } | null;
  status: string | null;
  is_active: boolean | null;
  notes: string | null;
}

export interface JobPage {
  jobs: Job[];
  suggestions?: string[];
  suggestionSource?: 'mapping' | 'ai' | 'fallback';
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface Experience {
  job_title: string;
  company: string;
  start_date: string;
  end_date: string;
  location: string;
  description: string;
}

export interface Education {
  degree: string;
  institution: string;
  year: string;
}

export interface Project {
  name: string;
  description: string;
  url: string;
}

export interface Profile {
  name: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  skills: string[];
  experience: Experience[];
  education: Education[];
  projects: Project[];
}

export type Draft = Profile & { id: string };

export const stageLabels: Record<ApplicationStatus, string> = {
  new: 'New', saved: 'Saved', applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected',
};
