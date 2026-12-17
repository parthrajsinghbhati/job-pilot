import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import api, { ApiError, errorMessage } from './api';
import ProfileEditor from './ProfileEditor';
import { applicationStatuses } from './types';
import type { ApplicationStatus, DateRange, Draft, Job, JobPage, Profile, SearchInput, SearchRun, WorkMode } from './types';

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const primary = 'rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const secondary = 'rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-800 disabled:opacity-50';
const initialFilters: SearchInput = { query: '', location: 'India', work_mode: 'any', posted: 'month' };
const running = (run: SearchRun | null) => run && ['queued', 'fetching', 'scoring'].includes(run.status);
const statusLabels = {
  queued: 'Search queued', fetching: 'Fetching postings', scoring: 'Estimating fit',
  completed: 'Search complete', partial: 'Search completed with missing results', failed: 'Search failed',
};

function JobCard({ job, onUpdate, onPreview }: {
  job: Job;
  onUpdate: (job: Job) => void;
  onPreview: (job: Job) => Promise<void>;
}) {
  const [notes, setNotes] = useState(job.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [message, setMessage] = useState('');
  const postingId = job.posting_id ?? job.job_id;
  const ashbyPath = /^[a-z0-9][a-z0-9_.-]*\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  let link: string | null = null;
  if ((job.provider === 'linkedin' || !job.provider) && /^\d+$/.test(postingId)) {
    link = `https://www.linkedin.com/jobs/view/${postingId}/`;
  } else if (job.provider === 'ashby' && ashbyPath.test(postingId)) {
    link = `https://jobs.ashbyhq.com/${postingId}`;
  }
  const source = job.provider === 'ashby' ? 'Employer careers page'
    : job.provider === 'sample' ? 'Sample posting' : 'LinkedIn';

  async function update(changes: { status?: ApplicationStatus; notes?: string }) {
    setBusy(true);
    setMessage('');
    try {
      const { data } = await api.patch<{ job: Job }>(`/jobs/${encodeURIComponent(job.job_id)}`, changes);
      onUpdate(data.job);
      setMessage(changes.notes === undefined ? 'Stage updated.' : 'Note saved.');
    } catch (error) {
      setMessage(errorMessage(error, 'Could not update this job.'));
    } finally {
      setBusy(false);
    }
  }

  async function preview() {
    setPreviewing(true);
    setMessage('');
    try {
      await onPreview(job);
    } catch (error) {
      setMessage(errorMessage(error, 'Could not generate a resume preview.'));
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 text-left">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900">{job.job_title || 'Untitled posting'}</h3>
          <p className="text-sm text-slate-600">{[job.company, job.location, job.level, source].filter(Boolean).join(' · ')}</p>
          {job.is_active === false && <p className="mt-1 text-sm text-amber-800">Posting may be closed</p>}
        </div>
        <span className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-800">
          {job.resume_score === null ? 'No fit score' : `Estimated fit ${job.resume_score}/100`}
        </span>
      </div>

      {job.score_reasoning && job.resume_score !== null && (
        <details className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold text-blue-800">Why this score?</summary>
          <p className="mt-2">{job.score_reasoning.reasoning}</p>
          {!!job.score_reasoning.matched_skills?.length && <p className="mt-2"><strong>Matches</strong> {job.score_reasoning.matched_skills.join(', ')}</p>}
          {!!job.score_reasoning.missing_skills?.length && <p className="mt-2"><strong>Gaps</strong> {job.score_reasoning.missing_skills.join(', ')}</p>}
        </details>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {link && <a className={secondary + ' inline-flex items-center gap-2'} href={link} target="_blank" rel="noreferrer">
          View posting <ExternalLink size={14} />
        </a>}
        <button type="button" className={secondary} disabled={!job.description || previewing} onClick={preview}>
          {previewing ? 'Preparing preview…' : 'Preview tailored resume'}
        </button>
        <label className="text-sm font-medium text-slate-700">Application stage
          <select className={field} value={applicationStatuses.includes(job.status as ApplicationStatus)
            ? job.status ?? 'new' : 'new'} disabled={busy}
            onChange={event => void update({ status: event.target.value as ApplicationStatus })}>
            {applicationStatuses.map(status => <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
          </select>
        </label>
      </div>
      <details className="mt-3 text-sm text-slate-700">
        <summary className="cursor-pointer font-medium">Application notes</summary>
        <textarea aria-label="Application notes" className={field + ' mt-2'} rows={2} maxLength={2000}
          value={notes} onChange={event => setNotes(event.target.value)} />
        <button type="button" className={secondary} disabled={busy || notes === (job.notes ?? '')}
          onClick={() => void update({ notes })}>Save note</button>
      </details>
      {message && <p role="status" className="mt-2 text-sm text-slate-700">{message}</p>}
    </article>
  );
}

export default function Dashboard({ userId, onSessionExpired }: { userId: string; onSessionExpired: () => void }) {
  const [filters, setFilters] = useState(initialFilters);
  const [profile, setProfile] = useState<Profile | null>();
  const [demoMode, setDemoMode] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [run, setRun] = useState<SearchRun | null>(null);
  const [view, setView] = useState<'search' | 'history'>('search');
  const [results, setResults] = useState<JobPage | null>(null);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<{ resume: Draft; job: Job } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [draftError, setDraftError] = useState('');
  const runId = run?.id;
  const previewSection = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!draft) return;
    previewSection.current?.focus({ preventScroll: true });
    previewSection.current?.scrollIntoView({ block: 'nearest' });
  }, [draft]);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    api.get<{ run: SearchRun | null }>('/searches/latest', abort.signal)
      .then(({ data }) => {
        if (!active || !data.run) return;
        const latest = data.run;
        setRun(current => current ?? latest);
        setFilters(current => current.query ? current : {
          query: latest.query, location: latest.location, posted: latest.posted, work_mode: latest.work_mode,
        });
      }).catch(err => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) onSessionExpired();
        else setNotice(errorMessage(err, 'Could not restore the latest search.'));
      });
    api.get<{ baseResume: { resume_data: Profile } | null; demoMode: boolean }>(`/resume/${userId}`, abort.signal)
      .then(({ data }) => {
        if (active) {
          setProfile(data.baseResume?.resume_data ?? null);
          setDemoMode(data.demoMode);
        }
      }).catch(err => {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) onSessionExpired();
        else setProfileError(errorMessage(err, 'Could not load your resume profile.'));
      });
    return () => {
      active = false;
      abort.abort();
    };
  }, [userId, onSessionExpired]);

  useEffect(() => {
    if (view === 'search' && !runId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const refresh = async () => {
      const path = view === 'search' ? `/searches/${runId}` : `/jobs/${userId}`;
      try {
        const { data } = await api.get<JobPage & { run?: SearchRun }>(`${path}?page=${page}&limit=10`, abort.signal);
        if (abort.signal.aborted) return;
        failures = 0;
        setNotice('');
        setResults(data);
        if (data.run) {
          setRun(data.run);
          if (running(data.run)) timer = setTimeout(refresh, 2_500);
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          onSessionExpired();
          return;
        }
        setNotice(errorMessage(err, 'Could not refresh results. Your search may still be running.'));
        failures++;
        if (view === 'search' && failures < 4) {
          timer = setTimeout(refresh, Math.min(2_500 * 2 ** failures, 15_000));
        }
      }
    };
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [view, runId, page, revision, userId, onSessionExpired]);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const { data } = await api.post<{ run: SearchRun }>('/scrape', filters);
      if (data.run.id !== runId || view !== 'search') setResults(null);
      setRun(data.run);
      setView('search');
      setPage(1);
      setRevision(current => current + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onSessionExpired();
      else setError(errorMessage(err, 'Could not start a search. Try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  function changeView(next: typeof view) {
    if (next === view) return;
    setResults(null);
    setNotice('');
    setPage(1);
    setView(next);
  }

  async function preview(job: Job) {
    const { data } = await api.post<{ customizedResume: Draft }>(`/jobs/${encodeURIComponent(job.job_id)}/tailor`);
    setDraftError('');
    setDraft({ resume: data.customizedResume, job });
  }

  async function download() {
    if (!draft) return;
    setDraftError('');
    setDownloading(true);
    try {
      const blob = await api.postBlob(`/jobs/${encodeURIComponent(draft.job.job_id)}/resume.pdf`, { draftId: draft.resume.id });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = 'tailored-resume.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (error) {
      setDraftError(errorMessage(error, 'Could not download the PDF.'));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="w-full space-y-5 text-left">
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h1 className="mb-4 text-2xl font-bold text-slate-900">Find jobs</h1>
        {demoMode && <p className="mb-4 text-sm text-slate-600">Demo mode uses fictional jobs and skill-based scores. Try “Frontend Developer” in India.</p>}
        <form className="grid items-end gap-3 md:grid-cols-2 xl:grid-cols-5" onSubmit={search}>
          <label className="text-sm font-medium">Job title
            <input className={field} required maxLength={120} value={filters.query}
              onChange={event => setFilters({ ...filters, query: event.target.value })} placeholder="Frontend developer" />
          </label>
          <label className="text-sm font-medium">Location
            <input className={field} required maxLength={120} value={filters.location}
              onChange={event => setFilters({ ...filters, location: event.target.value })} />
          </label>
          <label className="text-sm font-medium">Work mode
            <select className={field} value={filters.work_mode}
              onChange={event => setFilters({ ...filters, work_mode: event.target.value as WorkMode })}>
              <option value="any">Any</option><option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option><option value="onsite">On-site</option>
            </select>
          </label>
          <label className="text-sm font-medium">Date posted
            <select className={field} value={filters.posted}
              onChange={event => setFilters({ ...filters, posted: event.target.value as DateRange })}>
              <option value="week">Past week</option><option value="day">Past 24 hours</option><option value="month">Past month</option>
            </select>
          </label>
          <button className={primary + ' inline-flex items-center justify-center gap-2'} disabled={submitting || !filters.query.trim() || !filters.location.trim()}>
            <Search size={16} /> {submitting ? 'Starting…' : 'Search'}
          </button>
        </form>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      </section>

      <div className="flex gap-2">
        <button type="button" className={view === 'search' ? primary : secondary}
          aria-pressed={view === 'search'} onClick={() => changeView('search')}>Current search</button>
        <button type="button" className={view === 'history' ? primary : secondary}
          aria-pressed={view === 'history'} onClick={() => changeView('history')}>My jobs</button>
      </div>

      {view === 'search' && run && (
        <section className="rounded-xl border border-slate-200 bg-white p-4" aria-live="polite">
          <h2 className="font-bold text-slate-900">{statusLabels[run.status]}</h2>
          <p className="text-sm text-slate-700">{run.query} · {run.location} · {run.found} found · {run.saved} saved · {run.scored} scored</p>
          {run.message && <p className="mt-1 text-sm text-slate-700">{run.message}</p>}
        </section>
      )}
      {notice && (
        <div className="flex items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">
          {notice}
          <button className={secondary} onClick={() => setRevision(current => current + 1)}>Refresh</button>
        </div>
      )}

      {draft && (
        <section ref={previewSection} tabIndex={-1} className="rounded-xl border border-blue-200 bg-blue-50 p-5" aria-label="Tailored resume preview">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-bold text-slate-900">Resume preview for {draft.job.job_title}</h2>
            <button type="button" className={secondary} onClick={() => setDraft(null)}>Close</button>
          </div>
          <p className="mt-3 text-sm text-slate-600">Review the generated summary and skill order before downloading.</p>
          <h3 className="mt-3 font-semibold text-slate-900">{draft.resume.name}</h3>
          <p className="text-sm text-slate-700">{draft.resume.summary}</p>
          <p className="mt-2 text-sm text-slate-700"><strong>Skills</strong> {draft.resume.skills.join(', ') || 'None listed'}</p>
          <button type="button" className={primary + ' mt-4'} disabled={downloading} onClick={download}>
            {downloading ? 'Preparing PDF…' : 'Download reviewed PDF'}
          </button>
          {draftError && <p role="alert" className="mt-2 text-sm text-red-700">{draftError}</p>}
        </section>
      )}

      {view === 'search' && run && !results?.jobs.length && running(run) && (
        <p className="text-sm text-slate-600">Postings will appear here as they arrive.</p>
      )}
      {view === 'history' && results?.pagination.total === 0 && <p className="text-sm text-slate-600">Jobs you find will appear here.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {results?.jobs.map(job => (
          <JobCard key={job.job_id} job={job} onPreview={preview} onUpdate={updated => setResults(current =>
            current ? { ...current, jobs: current.jobs.map(item => item.job_id === updated.job_id ? updated : item) } : current
          )} />
        ))}
      </div>
      {results && results.pagination.totalPages > 1 && (
        <nav aria-label="Results pages" className="flex items-center justify-center gap-3 text-sm text-slate-700">
          <button className={secondary} disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Previous</button>
          <span>Page {page} of {results.pagination.totalPages}</span>
          <button className={secondary} disabled={page >= results.pagination.totalPages} onClick={() => setPage(current => current + 1)}>Next</button>
        </nav>
      )}
      {profile !== undefined && <ProfileEditor initialProfile={profile} demoMode={demoMode} />}
      {profileError && <p role="alert" className="text-sm text-red-700">{profileError}</p>}
    </div>
  );
}
