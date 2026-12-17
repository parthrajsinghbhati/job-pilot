import { withPage } from './browserManager';

interface ExperienceItem {
  job_title?: string;
  company?: string;
  start_date?: string;
  end_date?: string;
  location?: string;
  description?: string;
}

interface EducationItem {
  degree?: string;
  institution?: string;
  year?: string;
}

interface ProjectItem {
  name?: string;
  description?: string;
  url?: string;
}

export interface ResumeForPdf {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  summary?: string | null;
  skills?: string[] | null;
  experience?: any;
  education?: any;
  projects?: any;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function asArray<T>(value: any): T[] {
  return Array.isArray(value) ? value : [];
}

function renderExperience(experience: ExperienceItem[]): string {
  if (experience.length === 0) return '';
  const items = experience
    .map(exp => {
      const dates = [exp.start_date, exp.end_date].filter(Boolean).join(' - ');
      const bullets = (exp.description || '')
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean)
        .map(l => `<li>${escapeHtml(l.replace(/^[-•*]\s*/, ''))}</li>`)
        .join('');
      return `
        <div class="entry">
          <div class="entry-head">
            <span class="entry-title">${escapeHtml(exp.job_title)} ${exp.company ? `· ${escapeHtml(exp.company)}` : ''}</span>
            <span class="entry-meta">${escapeHtml(dates)}</span>
          </div>
          ${exp.location ? `<div class="entry-sub">${escapeHtml(exp.location)}</div>` : ''}
          ${bullets ? `<ul>${bullets}</ul>` : ''}
        </div>`;
    })
    .join('');
  return `<section><h2>Experience</h2>${items}</section>`;
}

function renderEducation(education: EducationItem[]): string {
  if (education.length === 0) return '';
  const items = education
    .map(
      edu => `
        <div class="entry">
          <div class="entry-head">
            <span class="entry-title">${escapeHtml(edu.degree)}</span>
            <span class="entry-meta">${escapeHtml(edu.year)}</span>
          </div>
          ${edu.institution ? `<div class="entry-sub">${escapeHtml(edu.institution)}</div>` : ''}
        </div>`,
    )
    .join('');
  return `<section><h2>Education</h2>${items}</section>`;
}

function renderProjects(projects: ProjectItem[]): string {
  if (projects.length === 0) return '';
  const items = projects
    .map(
      proj => `
        <div class="entry">
          <div class="entry-head">
            <span class="entry-title">${escapeHtml(proj.name)}</span>
          </div>
          ${proj.url ? `<div class="entry-sub">${escapeHtml(proj.url)}</div>` : ''}
          ${proj.description ? `<p>${escapeHtml(proj.description)}</p>` : ''}
        </div>`,
    )
    .join('');
  return `<section><h2>Projects</h2>${items}</section>`;
}

function buildResumeHtml(resume: ResumeForPdf): string {
  const skills = asArray<string>(resume.skills);
  const contact = [resume.email, resume.phone, resume.location].filter(Boolean).map(escapeHtml).join('  ·  ');

  return `<!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8" />
    <style>
      * { box-sizing: border-box; }
      body {
        font-family: 'Helvetica Neue', Arial, sans-serif;
        color: #1a202c;
        font-size: 11px;
        line-height: 1.45;
        margin: 0;
        padding: 40px 48px;
      }
      header { border-bottom: 2px solid #2563eb; padding-bottom: 10px; margin-bottom: 16px; }
      h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: -0.5px; }
      .contact { color: #4a5568; font-size: 10.5px; }
      h2 {
        font-size: 12px; text-transform: uppercase; letter-spacing: 1px;
        color: #2563eb; margin: 18px 0 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px;
      }
      section { margin-bottom: 4px; }
      .summary { color: #2d3748; }
      .skills { display: flex; flex-wrap: wrap; gap: 6px; }
      .skill { background: #eef2ff; color: #3730a3; padding: 2px 8px; border-radius: 10px; font-size: 10px; }
      .entry { margin-bottom: 10px; }
      .entry-head { display: flex; justify-content: space-between; align-items: baseline; }
      .entry-title { font-weight: 700; }
      .entry-meta { color: #718096; font-size: 10px; white-space: nowrap; padding-left: 12px; }
      .entry-sub { color: #4a5568; font-style: italic; font-size: 10px; margin-bottom: 2px; }
      ul { margin: 4px 0 0; padding-left: 16px; }
      li { margin-bottom: 2px; }
      p { margin: 2px 0; }
    </style>
  </head>
  <body>
    <header>
      <h1>${escapeHtml(resume.name) || 'Resume'}</h1>
      <div class="contact">${contact}</div>
    </header>

    ${resume.summary ? `<section><h2>Summary</h2><p class="summary">${escapeHtml(resume.summary)}</p></section>` : ''}

    ${
      skills.length > 0
        ? `<section><h2>Skills</h2><div class="skills">${skills
            .map(s => `<span class="skill">${escapeHtml(s)}</span>`)
            .join('')}</div></section>`
        : ''
    }

    ${renderExperience(asArray<ExperienceItem>(resume.experience))}
    ${renderEducation(asArray<EducationItem>(resume.education))}
    ${renderProjects(asArray<ProjectItem>(resume.projects))}
  </body>
  </html>`;
}

/**
 * Renders an ATS-friendly resume HTML template and prints it to a PDF buffer
 * using the shared Puppeteer browser.
 */
export async function generateResumePdf(resume: ResumeForPdf): Promise<Buffer> {
  const html = buildResumeHtml(resume);

  return withPage(async page => {
    await page.setContent(html, { waitUntil: 'load', timeout: 5_000 });
    const pdf = await page.pdf({
      format: 'A4',
      timeout: 10_000,
      printBackground: true,
      margin: { top: '0', bottom: '0', left: '0', right: '0' },
    });
    return Buffer.from(pdf);
  });
}
