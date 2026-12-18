import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, BriefcaseBusiness, ChevronLeft, ChevronRight, FileText, MapPin, Search, X } from 'lucide-react';
import api, { ApiError, errorMessage } from './api';
import JobCard from './JobCard';
import ProfileEditor from './ProfileEditor';
import WorkspaceNav from './WorkspaceNav';
import type { WorkspaceView } from './WorkspaceNav';
import { applicationStatuses, stageLabels } from './types';
import type { ApplicationStatus, DateRange, Draft, Job, JobPage, Profile, SearchInput, SearchRun, WorkMode } from './types';

const initialFilters: SearchInput = { query: '', location: 'India', work_mode: 'any', posted: 'all' };
const running = (run: SearchRun | null) => Boolean(run && ['queued', 'fetching', 'scoring'].includes(run.status));
const statusLabels = {
  queued: 'In the queue', fetching: 'Finding postings', scoring: 'Ranking matches',
  completed: 'Search complete', partial: 'Partial results', failed: 'Search failed',
};

function elapsed(run: SearchRun, end: string | null) {
  if (!end) return null;
  const seconds = (Date.parse(end) - Date.parse(run.created_at)) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return seconds < 0.05 ? '<0.1 s' : `${seconds.toFixed(1)} s`;
}

function SearchProgress({ run, onRetry, submitting }: { run: SearchRun; onRetry: () => void; submitting: boolean }) {
  const active = running(run);
  const complete = elapsed(run, run.finished_at);
  const first = elapsed(run, run.first_result_at);
  return (
    <section className="search-progress" aria-label="Search progress">
      <div className="progress-heading">
        <div>
          <h2>{run.query}</h2>
          <p><MapPin size={15} aria-hidden="true" /> {run.location}</p>
        </div>
        <div className="progress-state" data-status={run.status} role="status">
          <span className={active ? 'progress-dot pulsing' : 'progress-dot'} aria-hidden="true" />
          {statusLabels[run.status]}
        </div>
      </div>
      <dl className="progress-metrics" aria-live="polite">
        <div><dt>Found</dt><dd>{run.found}</dd></div>
        <div><dt>Loaded</dt><dd>{run.saved}</dd></div>
        <div><dt>Scored</dt><dd>{run.scored}</dd></div>
      </dl>
      {(run.message || complete || first) && (
        <div className="progress-foot">
          {run.message && <p>{run.message}</p>}
          <div className="timing-row">
            {first && <span>First result saved in {first}</span>}
            {complete && <span>Finished in {complete}</span>}
            {(run.status === 'partial' || run.status === 'failed') && (
              <button type="button" className="text-action" disabled={submitting} onClick={onRetry}>Run again <ArrowRight size={15} aria-hidden="true" /></button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default function Dashboard({ userId, onSessionExpired, client = api, publicDemo = false }: {
  userId: string; onSessionExpired: () => void; client?: typeof api; publicDemo?: boolean;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [profile, setProfile] = useState<Profile | null>();
  const [demoMode, setDemoMode] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [run, setRun] = useState<SearchRun | null>(null);
  const [view, setView] = useState<WorkspaceView>('search');
  const [stage, setStage] = useState<ApplicationStatus | 'tracked' | 'all'>('tracked');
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
  const previewDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = previewDialog.current;
    if (draft && dialog && !dialog.open) dialog.showModal();
  }, [draft]);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    client.get<{ run: SearchRun | null }>('/searches/latest', abort.signal)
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
    client.get<{ baseResume: { resume_data: Profile } | null; demoMode: boolean }>(`/resume/${userId}`, abort.signal)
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
  }, [userId, onSessionExpired, client]);

  useEffect(() => {
    if (view === 'resume' || (view === 'search' && !runId)) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const refresh = async () => {
      const path = view === 'search' ? `/searches/${runId}` : `/jobs/${userId}`;
      try {
        const query = new URLSearchParams({ page: String(page), limit: '10' });
        if (view === 'history' && stage !== 'all') query.set('stage', stage);
        const { data } = await client.get<JobPage & { run?: SearchRun }>(`${path}?${query}`, abort.signal);
        if (abort.signal.aborted) return;
        failures = 0;
        setNotice('');
        if (page > Math.max(1, data.pagination.totalPages)) {
          setPage(Math.max(1, data.pagination.totalPages));
          return;
        }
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
  }, [view, runId, page, revision, stage, userId, onSessionExpired, client]);

  async function startSearch(input: SearchInput) {
    setSubmitting(true);
    setError('');
    try {
      const { data } = await client.post<{ run: SearchRun }>('/scrape', input);
      if (data.run.id !== runId || view !== 'search') setResults(null);
      setRun(data.run);
      setFilters(input);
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
    const { data } = await client.post<{ customizedResume: Draft }>(`/jobs/${encodeURIComponent(job.job_id)}/tailor`);
    setDraftError('');
    setDraft({ resume: data.customizedResume, job });
  }

  async function download() {
    if (!draft) return;
    setDraftError('');
    setDownloading(true);
    try {
      const blob = await client.postBlob(`/jobs/${encodeURIComponent(draft.job.job_id)}/resume.pdf`, { draftId: draft.resume.id });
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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void startSearch(filters);
  }

  function updateJob(updated: Job) {
    setResults(current => current ? {
      ...current, jobs: current.jobs.map(job => job.job_id === updated.job_id ? updated : job),
    } : current);
    if (view === 'history' && stage !== 'all') setRevision(current => current + 1);
  }

  return (
    <div className="workspace">
      <WorkspaceNav view={view} onChange={changeView} onSignOut={onSessionExpired} publicDemo={publicDemo} />
      <main className="workspace-main">
        {view === 'search' && (
          <>
            <section className="discover-hero">
              <div className="hero-copy">
                <h1>Find your next role.</h1>
                <p>Search live postings and see how your experience lines up.</p>
              </div>
              <form className="search-form" onSubmit={submit}>
                <label>Job title
                  <input className="jp-field" required maxLength={120} value={filters.query}
                    onChange={event => setFilters({ ...filters, query: event.target.value })} placeholder="Software Engineer" />
                </label>
                <label>Location
                  <input className="jp-field" required maxLength={120} value={filters.location}
                    onChange={event => setFilters({ ...filters, location: event.target.value })} />
                </label>
                <label>Work mode
                  <select className="jp-field" value={filters.work_mode}
                    onChange={event => setFilters({ ...filters, work_mode: event.target.value as WorkMode })}>
                    <option value="any">Any mode</option><option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option><option value="onsite">On-site</option>
                  </select>
                </label>
                <label>Date posted
                  <select className="jp-field" value={filters.posted}
                    onChange={event => setFilters({ ...filters, posted: event.target.value as DateRange })}>
                    <option value="all">Any date</option><option value="month">Past month</option><option value="week">Past week</option><option value="day">Past 24 hours</option>
                  </select>
                </label>
                <button className="jp-button jp-primary search-submit" disabled={submitting || !filters.query.trim() || !filters.location.trim()}>
                  <Search size={18} aria-hidden="true" /> {submitting ? 'Starting…' : 'Search jobs'}
                </button>
              </form>
              {demoMode && <p className="hero-note">{publicDemo
                ? 'Public demo · Fictional jobs and skills · Changes stay in this browser session.'
                : 'Sample mode uses fictional listings. Try “Frontend Developer” in India.'}</p>}
              {error && <p role="alert" className="hero-note">{error}</p>}
            </section>
            {profile === null && (
              <div className="resume-banner">
                <span className="section-icon"><FileText size={20} aria-hidden="true" /></span>
                <div><strong>Get personalized match scores</strong><p>Add your resume profile to see where you match and what to review.</p></div>
                <button className="jp-button jp-secondary" onClick={() => changeView('resume')}>Set up resume <ArrowRight size={16} aria-hidden="true" /></button>
              </div>
            )}
            {run && <SearchProgress run={run} submitting={submitting} onRetry={() => void startSearch({
              query: run.query, location: run.location, work_mode: run.work_mode, posted: run.posted,
            })} />}
          </>
        )}

        {view === 'history' && (
          <div className="section-heading">
            <div><h1>Applications</h1><p>Review saved roles, track their stage, and keep your notes together.</p></div>
            <label className="stage-filter">Show
              <select className="jp-field" value={stage} onChange={event => {
                setStage(event.target.value as typeof stage);
                setPage(1);
                setResults(null);
              }}>
                <option value="tracked">Tracked jobs</option><option value="all">All discovered jobs</option>
                {applicationStatuses.map(item => <option key={item} value={item}>{stageLabels[item]}</option>)}
              </select>
            </label>
          </div>
        )}

        {view !== 'resume' && notice && (
          <div className="notice" role="status">
            {notice}
            <button className="jp-button jp-secondary" onClick={() => setRevision(current => current + 1)}>Refresh</button>
          </div>
        )}

        {view === 'search' && run && !running(run) && !!results?.suggestions?.length && (
          <section className="related-searches" aria-label="Related job titles">
            <div>
              <h2>Related job titles</h2>
              <p>{results.suggestionSource === 'ai' ? 'AI-generated title alternatives. ' : ''}Try another title with the same location, work mode, and date range.</p>
            </div>
            <ul>
              {results.suggestions.map(query => (
                <li key={query}>
                  <button type="button" className="jp-button jp-secondary" disabled={submitting}
                    onClick={() => void startSearch({
                      query, location: run.location, work_mode: run.work_mode, posted: run.posted,
                    })}>{query} <ArrowRight size={14} aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {view !== 'resume' && (
          <section className="results-section" aria-label={view === 'history' ? 'Tracked and discovered jobs' : 'Search results'}>
            {!!results?.jobs.length && (
              <>
                <div className="results-heading"><h2>{view === 'history' ? 'Job list' : 'Matching roles'}</h2><span>{results.pagination.total} {results.pagination.total === 1 ? 'result' : 'results'}</span></div>
                <div className="results-grid">
                  {results.jobs.map(job => <JobCard key={job.job_id} job={job} scoring={view === 'search' && running(run)}
                    hasProfile={Boolean(profile)} onPreview={preview} onUpdate={updateJob} client={client} />)}
                </div>
              </>
            )}
            {!results?.jobs.length && (
              <div className="empty-results">
                <span className="section-icon"><BriefcaseBusiness size={23} aria-hidden="true" /></span>
                <h2>{view === 'history' ? results ? 'No jobs in this view' : 'Loading jobs…'
                  : running(run) ? 'Looking for roles…' : run ? 'No postings to show' : 'Start with a job search'}</h2>
                <p>{view === 'history' ? 'Save a posting or change the application filter.'
                  : running(run) ? 'Results appear here as soon as they’re available.'
                  : 'Try a role title, adjust your filters, or search a nearby location.'}</p>
                {view === 'search' && run && !running(run) && run.posted !== 'all' && (
                  <button type="button" className="jp-button jp-secondary" style={{ marginTop: 12 }}
                    disabled={submitting} onClick={() => void startSearch({
                      query: run.query, location: run.location, work_mode: run.work_mode, posted: 'all',
                    })}>Search all open dates <ArrowRight size={16} aria-hidden="true" /></button>
                )}
              </div>
            )}
            {results && results.pagination.totalPages > 1 && (
              <nav aria-label="Results pages" className="pagination">
                <button className="jp-button jp-secondary" disabled={page <= 1} onClick={() => setPage(current => current - 1)}>
                  <ChevronLeft size={16} aria-hidden="true" /> Previous
                </button>
                <span>Page {page} of {results.pagination.totalPages}</span>
                <button className="jp-button jp-secondary" disabled={page >= results.pagination.totalPages} onClick={() => setPage(current => current + 1)}>
                  Next <ChevronRight size={16} aria-hidden="true" />
                </button>
              </nav>
            )}
          </section>
        )}

        <section hidden={view !== 'resume'} aria-label="Resume workspace">
          <div className="section-heading"><div><h1>Resume profile</h1><p>Update the experience and skills used for match scores and tailored drafts.</p></div></div>
          {profile !== undefined && <ProfileEditor initialProfile={profile} demoMode={demoMode} onSaved={setProfile} client={client} />}
          {profile === undefined && !profileError && <p role="status">Loading your profile…</p>}
          {profileError && <p role="alert">{profileError}</p>}
        </section>
      </main>

      <dialog className="draft-dialog" ref={previewDialog} aria-labelledby="draft-title" onClose={() => setDraft(null)}>
        {draft && (
          <>
            <div className="draft-heading">
              <div><h2 id="draft-title">Tailored resume</h2><p>{draft.job.job_title} · {draft.job.company}</p></div>
              <button type="button" className="icon-button" aria-label="Close preview" onClick={() => previewDialog.current?.close()}><X size={21} aria-hidden="true" /></button>
            </div>
            <div className="draft-body">
              <p className="draft-hint">Review the suggested summary and skill order before downloading.</p>
              <h3>{draft.resume.name}</h3>
              <p>{draft.resume.summary}</p>
              <h4>Skills</h4>
              <p>{draft.resume.skills.join(', ') || 'None listed'}</p>
              {draft.resume.experience.length > 0 && <>
                <h4>Experience</h4>
                {draft.resume.experience.map((item, index) => <div className="draft-entry" key={index}>
                  <strong>{item.job_title} · {item.company}</strong>
                  <p>{item.description}</p>
                </div>)}
              </>}
              {draft.resume.projects.length > 0 && <>
                <h4>Projects</h4>
                {draft.resume.projects.map((item, index) => <div className="draft-entry" key={index}>
                  <strong>{item.name}</strong><p>{item.description}</p>
                </div>)}
              </>}
              {draft.resume.education.length > 0 && <>
                <h4>Education</h4>
                {draft.resume.education.map((item, index) => <div className="draft-entry" key={index}>
                  <strong>{item.degree}</strong><p>{item.institution} · {item.year}</p>
                </div>)}
              </>}
              {draftError && <p role="alert">{draftError}</p>}
            </div>
            <div className="draft-footer">
              <button type="button" className="jp-button jp-primary" disabled={downloading} onClick={publicDemo ? () => window.print() : download}>
                <FileText size={17} aria-hidden="true" /> {publicDemo ? 'Print or save PDF' : downloading ? 'Preparing PDF…' : 'Download PDF'}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
