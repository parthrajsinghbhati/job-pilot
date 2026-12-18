import { useState } from 'react';
import { ArrowUpRight, Bookmark, ChevronDown, FileText, MapPin } from 'lucide-react';
import api, { errorMessage } from './api';
import { applicationStatuses, stageLabels } from './types';
import type { ApplicationStatus, Job } from './types';

function postingLink(job: Job) {
  const id = job.posting_id ?? job.job_id;
  if ((job.provider === 'linkedin' || !job.provider) && /^\d+$/.test(id)) {
    return `https://www.linkedin.com/jobs/view/${id}/`;
  }
  const ashbyPath = /^[a-z0-9][a-z0-9_.-]*\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (job.provider === 'ashby' && ashbyPath.test(id)) return `https://jobs.ashbyhq.com/${id}`;
  if (job.provider === 'apify') {
    try {
      const url = new URL(id);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  const youthPath = /^[a-z0-9][a-z0-9_-]*\/jobs\/\d+(?:-[a-z0-9][a-z0-9_-]*)?$/i;
  return job.provider === 'youth4work' && youthPath.test(id) ? `https://www.cos.youth4work.com/${id}` : null;
}

export default function JobCard({ job, scoring, hasProfile, onUpdate, onPreview, client = api }: {
  job: Job;
  scoring: boolean;
  client?: typeof api;
  hasProfile: boolean;
  onUpdate: (job: Job) => void;
  onPreview: (job: Job) => Promise<void>;
}) {
  const [notes, setNotes] = useState(job.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [message, setMessage] = useState('');
  const link = postingLink(job);
  const company = job.company || 'Company unavailable';
  const title = job.job_title || 'Untitled posting';
  const source = job.provider === 'ashby' ? 'Employer careers page'
    : job.provider === 'youth4work' ? 'Youth4work' : job.provider === 'apify' ? 'Apify / Hirebase' : job.provider === 'sample' ? 'Sample posting' : 'LinkedIn';
  const stage = applicationStatuses.find(value => value === job.status) ?? 'new';
  const score = job.resume_score;
  const explanation = job.score_reasoning;
  const hasNotes = notes.trim() !== '';

  async function update(changes: { status?: ApplicationStatus; notes?: string }) {
    setBusy(true);
    setMessage('');
    try {
      const { data } = await client.patch<{ job: Job }>(`/jobs/${encodeURIComponent(job.job_id)}`, changes);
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
      setMessage(errorMessage(error, 'Could not create a resume preview.'));
    } finally {
      setPreviewing(false);
    }
  }

  return (
    <article className="job-card">
      <div className="card-top">
        <div className="company-line">
          <span className="company-mark" aria-hidden="true">{job.company?.trim().charAt(0).toUpperCase() || '·'}</span>
          <div><p className="company-name">{company}</p><p className="job-source">{source}</p></div>
        </div>
        <button type="button" className={stage !== 'new' ? 'icon-button bookmarked' : 'icon-button'}
          aria-label={stage === 'new' ? `Save ${title}` : stage === 'saved' ? `Remove ${title} from saved jobs` : `${title} is tracked`}
          aria-pressed={stage !== 'new'} disabled={busy || (stage !== 'new' && stage !== 'saved')}
          onClick={() => void update({ status: stage === 'saved' ? 'new' : 'saved' })}>
          <Bookmark size={19} aria-hidden="true" />
        </button>
      </div>
      <h3>{title}</h3>
      <p className="job-location"><MapPin size={15} aria-hidden="true" /> {[job.location, job.level].filter(Boolean).join(' · ') || 'Location unavailable'}</p>
      {job.is_active === false && <p className="job-warning">Posting may be closed</p>}

      <div className="card-fit">
        <span className={score === null ? 'fit-pill fit-muted' : 'fit-pill'}>
          {score !== null ? <><strong>{score}</strong> / 100 fit</> : !job.description ? 'Details unavailable' : scoring && hasProfile ? 'Waiting for score' : 'Fit score unavailable'}
        </span>
        {link && <a className="text-action" href={link} target="_blank" rel="noreferrer">View posting <ArrowUpRight size={16} aria-hidden="true" /></a>}
      </div>

      {score !== null && explanation && (
        <details className="card-disclosure">
          <summary>Match breakdown <ChevronDown size={16} aria-hidden="true" /></summary>
          <div className="disclosure-content">
            <p>{explanation.reasoning}</p>
            {!!explanation.matched_skills?.length && <p><strong>Skills matched</strong> {explanation.matched_skills.join(', ')}</p>}
            {!!explanation.missing_skills?.length && <p><strong>Skills to review</strong> {explanation.missing_skills.join(', ')}</p>}
          </div>
        </details>
      )}
      {job.description && (
        <details className="card-disclosure">
          <summary>Job description <ChevronDown size={16} aria-hidden="true" /></summary>
          <p className="job-description">{job.description}</p>
        </details>
      )}
      <details className="card-disclosure">
        <summary>{hasNotes ? 'Application notes' : 'Add application notes'} <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="disclosure-content">
          <textarea aria-label={`Notes for ${title}`} className="jp-field" rows={3} maxLength={2000}
            value={notes} onChange={event => setNotes(event.target.value)} />
          <button type="button" className="jp-button jp-secondary" disabled={busy || notes === (job.notes ?? '')}
            onClick={() => void update({ notes })}>Save note</button>
        </div>
      </details>
      <div className="card-actions">
        <label>
          Application stage
          <select className="jp-field" value={stage} disabled={busy} onChange={event =>
            void update({ status: event.target.value as ApplicationStatus })
          }>
            {applicationStatuses.map(item => <option key={item} value={item}>{stageLabels[item]}</option>)}
          </select>
        </label>
        <button type="button" className="jp-button jp-secondary" disabled={!job.description || !hasProfile || previewing} onClick={preview}>
          <FileText size={16} aria-hidden="true" /> {previewing ? 'Preparing…' : 'Tailor resume'}
        </button>
      </div>
      {message && <p role="status" className="inline-message">{message}</p>}
    </article>
  );
}
