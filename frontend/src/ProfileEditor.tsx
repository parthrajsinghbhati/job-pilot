import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import api, { errorMessage } from './api';
import type { Profile } from './types';

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900';
const emptyProfile: Profile = {
  name: '', email: '', phone: '', location: '', summary: '',
  skills: [], experience: [], education: [], projects: [],
};

const sampleProfile: Profile = {
  name: 'Nina Shah', email: 'nina@example.test', phone: '', location: 'Bengaluru, India',
  summary: 'Frontend developer focused on accessible reporting interfaces and component testing.',
  skills: ['React', 'TypeScript', 'Accessibility'],
  experience: [], education: [],
  projects: [{ name: 'Transit dashboard', url: '', description: 'Built an accessible React and TypeScript dashboard with keyboard navigation for route searches.' }],
};

function clean(profile: Profile): Profile {
  const strings = (value: string) => value === 'N/A' ? '' : value;
  return {
    ...emptyProfile,
    ...profile,
    name: strings(profile.name),
    email: strings(profile.email),
    phone: strings(profile.phone),
    location: strings(profile.location),
    summary: strings(profile.summary),
  };
}

function ResumeEntries<T extends Record<keyof T, string>>({
  label, entries, fields, onChange,
}: {
  label: string;
  entries: T[];
  fields: { key: keyof T; label: string; multiline?: boolean }[];
  onChange: (entries: T[]) => void;
}) {
  return (
    <fieldset className="space-y-3">
      <legend className="font-semibold text-slate-900">{label}</legend>
      {entries.map((entry, index) => (
        <div key={index} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
          {fields.map(({ key, label, multiline }) => {
            const props = {
              value: entry[key] === 'N/A' ? '' : entry[key],
              onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                onChange(entries.map((current, i) => i === index
                  ? { ...current, [key]: event.target.value } : current)),
              className: field,
            };
            return (
              <label key={String(key)} className={multiline ? 'text-sm sm:col-span-2' : 'text-sm'}>
                {label}
                {multiline ? <textarea {...props} rows={3} /> : <input {...props} />}
              </label>
            );
          })}
          <button type="button" onClick={() => onChange(entries.filter((_, i) => i !== index))}
            className="justify-self-start text-sm text-red-700">Remove entry</button>
        </div>
      ))}
      <button type="button" className="text-sm font-semibold text-blue-700" onClick={() =>
        onChange([...entries, Object.fromEntries(fields.map(({ key }) => [key, ''])) as T])}>
        Add entry
      </button>
    </fieldset>
  );
}

export default function ProfileEditor({ initialProfile, demoMode }: { initialProfile: Profile | null; demoMode: boolean }) {
  const [profile, setProfile] = useState(() => initialProfile ? clean(initialProfile) : emptyProfile);
  const [skillText, setSkillText] = useState(() => initialProfile?.skills.join(', ') ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setProfile(current => ({ ...current, [key]: value }));

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 6_000_000) {
      setMessage('Choose a PDF smaller than 6 MB.');
      return;
    }
    setBusy(true);
    setMessage('Reading PDF…');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const { data } = await api.post<{ structuredData: Profile }>('/resume/parse', { fileBase64: base64 });
      setProfile(clean(data.structuredData));
      setSkillText(data.structuredData.skills.join(', '));
      setMessage('Review the extracted details, then save your profile.');
    } catch (error) {
      setMessage(errorMessage(error, 'The PDF could not be read.'));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const skills = skillText.split(',').map(skill => skill.trim()).filter(Boolean);
      await api.post('/resume', { resume_data: { ...profile, skills } });
      setMessage('Profile saved. Run a search to refresh match scores.');
    } catch (error) {
      setMessage(errorMessage(error, 'The profile could not be saved.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-2xl border border-slate-200 bg-white p-5 text-left">
      <summary className="cursor-pointer text-lg font-semibold text-slate-900">Resume profile</summary>
      <form className="mt-5 space-y-5" onSubmit={save}>
        {demoMode ? (
          <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
            disabled={busy} onClick={() => {
              setProfile(sampleProfile);
              setSkillText(sampleProfile.skills.join(', '));
              setMessage('Sample profile loaded. Save it before searching.');
            }}>Load sample profile</button>
        ) : (
          <>
            <label className="block text-sm font-medium">
              Import PDF
              <input className={field} type="file" accept="application/pdf,.pdf" onChange={upload} disabled={busy} />
            </label>
            <p className="text-sm text-slate-600">PDF text is sent to the AI provider for parsing. You can also enter your details here.</p>
          </>
        )}
        <fieldset disabled={busy} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            {([{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' },
              { key: 'phone', label: 'Phone' }, { key: 'location', label: 'Location' }] as const).map(({ key, label }) => (
              <label className="text-sm" key={key}>{label}
                <input className={field} type={key === 'email' ? 'email' : 'text'}
                  value={profile[key]} onChange={event => set(key, event.target.value)} />
              </label>
            ))}
          </div>
          <label className="block text-sm">Summary
            <textarea className={field} value={profile.summary} rows={3} onChange={event => set('summary', event.target.value)} />
          </label>
          <label className="block text-sm">Skills (comma separated)
            <input className={field} value={skillText} onChange={event => setSkillText(event.target.value)} />
          </label>
          <ResumeEntries label="Experience" entries={profile.experience} onChange={entries => set('experience', entries)}
            fields={[{ key: 'job_title', label: 'Role' }, { key: 'company', label: 'Company' },
              { key: 'start_date', label: 'Start date' }, { key: 'end_date', label: 'End date' },
              { key: 'location', label: 'Location' }, { key: 'description', label: 'Accomplishments', multiline: true }]} />
          <ResumeEntries label="Projects" entries={profile.projects} onChange={entries => set('projects', entries)}
            fields={[{ key: 'name', label: 'Project name' }, { key: 'url', label: 'Project URL' },
              { key: 'description', label: 'Description', multiline: true }]} />
          <ResumeEntries label="Education" entries={profile.education} onChange={entries => set('education', entries)}
            fields={[{ key: 'degree', label: 'Degree' }, { key: 'institution', label: 'Institution' }, { key: 'year', label: 'Year' }]} />
          <button className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
            Save profile
          </button>
        </fieldset>
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      </form>
    </details>
  );
}
