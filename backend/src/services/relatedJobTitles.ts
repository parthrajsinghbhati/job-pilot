// A role family covers interchangeable titles and closely related occupations.
// Keep seniority and intentional specialties in the suggested queries.
interface RoleFamily {
  aliases: string[];
  titles: string[];
}

const families: RoleFamily[] = [
  { aliases: ['sde', 'swe', 'software development engineer', 'software engineering', 'software engineer', 'software developer', 'software development', 'application developer', 'programmer', 'developer'],
    titles: ['Software Engineer', 'Software Developer', 'Software Development Engineer', 'Application Developer', 'Backend Developer', 'Full Stack Developer'] },
  { aliases: ['frontend', 'front end', 'front-end', 'react developer', 'ui developer', 'web developer', 'web engineer'],
    titles: ['Frontend Developer', 'Frontend Engineer', 'Web Developer', 'UI Developer', 'React Developer'] },
  { aliases: ['backend', 'back end', 'back-end', 'api developer', 'api engineer'],
    titles: ['Backend Developer', 'Backend Engineer', 'API Developer', 'Server Side Developer', 'Software Engineer'] },
  { aliases: ['full stack', 'fullstack', 'full-stack', 'mern stack', 'mern developer'],
    titles: ['Full Stack Developer', 'Full Stack Engineer', 'Web Application Developer', 'Software Developer'] },
  { aliases: ['devops', 'dev ops', 'sre', 'site reliability', 'platform engineer', 'cloud engineer', 'cloud developer'],
    titles: ['DevOps Engineer', 'Site Reliability Engineer', 'Platform Engineer', 'Cloud Engineer', 'Infrastructure Engineer'] },
  { aliases: ['qa', 'quality assurance', 'quality engineer', 'test automation', 'software tester', 'sdet', 'test engineer'],
    titles: ['QA Engineer', 'Software Tester', 'Test Automation Engineer', 'Quality Assurance Engineer', 'SDET'] },
  { aliases: ['data analyst', 'business intelligence', 'bi analyst', 'analytics analyst', 'data analytics'],
    titles: ['Data Analyst', 'Business Intelligence Analyst', 'Analytics Analyst', 'Reporting Analyst'] },
  { aliases: ['data engineer', 'etl developer', 'data platform', 'analytics engineer'],
    titles: ['Data Engineer', 'ETL Developer', 'Data Platform Engineer', 'Analytics Engineer'] },
  { aliases: ['machine learning', 'ml engineer', 'ai engineer', 'ai developer', 'artificial intelligence', 'data scientist'],
    titles: ['Machine Learning Engineer', 'AI Engineer', 'Data Scientist', 'Applied AI Engineer', 'ML Developer'] },
  { aliases: ['cyber security', 'cybersecurity', 'security analyst', 'security engineer', 'soc analyst', 'information security'],
    titles: ['Cybersecurity Analyst', 'Information Security Analyst', 'SOC Analyst', 'Security Engineer'] },
  { aliases: ['ui ux designer', 'ux ui designer', 'ui ux', 'ux ui', 'ux designer', 'ui designer', 'product designer', 'interaction designer', 'user experience'],
    titles: ['UI/UX Designer', 'Product Designer', 'UX Designer', 'Interaction Designer', 'UI Designer'] },
  { aliases: ['product manager', 'product owner', 'product management'],
    titles: ['Product Manager', 'Product Owner', 'Associate Product Manager', 'Product Analyst'] },
  { aliases: ['business analyst', 'business analysis', 'systems analyst'],
    titles: ['Business Analyst', 'Systems Analyst', 'Business Systems Analyst', 'Requirements Analyst'] },
  { aliases: ['sales', 'business development', 'account executive', 'sales representative'],
    titles: ['Sales Executive', 'Business Development Executive', 'Sales Representative', 'Account Executive'] },
  { aliases: ['marketing', 'digital marketing', 'seo', 'growth marketing'],
    titles: ['Digital Marketing Executive', 'Marketing Specialist', 'Growth Marketing Associate', 'SEO Specialist'] },
  { aliases: ['human resources', 'hr manager', 'hr executive', 'recruiter', 'talent acquisition'],
    titles: ['HR Executive', 'Human Resources Specialist', 'Recruiter', 'Talent Acquisition Specialist'] },
  { aliases: ['accountant', 'accounting', 'finance analyst', 'financial analyst', 'finance'],
    titles: ['Accountant', 'Finance Analyst', 'Accounts Executive', 'Financial Analyst'] },
  { aliases: ['customer support', 'customer service', 'help desk', 'technical support', 'it support'],
    titles: ['Customer Support Specialist', 'Customer Service Representative', 'Technical Support Associate', 'Help Desk Analyst'] },
  { aliases: ['teacher', 'lecturer', 'professor', 'educator', 'tutor'],
    titles: ['Teacher', 'Lecturer', 'Tutor', 'Educator', 'Assistant Professor'] },
];

export function normalizeJobTitle(value: string) {
  return value.toLowerCase().replace(/\binterns\b/g, 'intern').replace(/[^\p{L}\p{N}+#.]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

const modifiers = /\b(?:senior|sr|junior|jr|lead|principal|staff|entry level|fresher|fresh graduate|graduate|internship|intern|trainee|apprentice|associate|manager|director|head|level [1-3]|[1-3]|i{1,3})\b/g;
const variants: Record<string, string> = { sr: 'Senior', jr: 'Junior', internship: 'Intern', intern: 'Intern' };

function format(value: string) {
  return value.split(' ').filter(Boolean).map(word => variants[word] ?? word[0].toUpperCase() + word.slice(1)).join(' ');
}

function findRoleFamily(cleaned: string) {
  // Specific role families outrank the generic developer/engineer family.
  const matches = families.flatMap(family => family.aliases.flatMap(alias => {
    const normalized = normalizeJobTitle(alias);
    return ` ${cleaned} `.includes(` ${normalized} `) ? [{ family, alias: normalized }] : [];
  })).sort((a, b) => {
    const aGeneric = a.family === families[0] ? 1 : 0;
    const bGeneric = b.family === families[0] ? 1 : 0;
    return aGeneric - bGeneric || b.alias.length - a.alias.length;
  });

  return matches[0];
}

function remainingWords(cleaned: string, alias: string) {
  return cleaned.replace(alias, ' ')
    .replace(/\bsoftware (?:development engineer|engineer|developer|engineering)\b/g, ' ')
    .replace(/\b(?:developers?|engineers?|engineer|engineering|designer|programmer)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

const knownTechnology = /^(python|java|javascript|typescript|golang|ruby|rust|kotlin|swift|sql|c\+\+|c#)(?: (intern|internship|junior|senior))?$/;
const knownQualifiers = new Set([
  'python', 'java', 'javascript', 'typescript', 'golang', 'ruby', 'rust', 'kotlin', 'swift', 'sql',
  'c++', 'c#', 'node.js', 'node', 'react', 'angular', 'vue', 'dotnet', '.net', 'php', 'html', 'css',
  'aws', 'azure', 'gcp', 'kubernetes', 'docker', 'remote', 'onsite', 'hybrid',
  'math', 'maths', 'mathematics', 'english', 'biology', 'chemistry', 'physics', 'history', 'geography',
]);

// Null means the title needs the hybrid AI path. An empty array is a valid response
// for empty input, distinct from an unrecognized job title.
export function predefinedRelatedTitles(query: string): string[] | null {
  const cleaned = normalizeJobTitle(query);
  if (!cleaned) return [];
  if (knownTechnology.test(cleaned) || cleaned === 'designer') return relatedJobTitles(query);
  const matched = findRoleFamily(cleaned);
  if (!matched) return null;
  const specialty = remainingWords(cleaned, matched.alias).replace(modifiers, '').trim().split(/\s+/).filter(Boolean);
  return specialty.every(word => knownQualifiers.has(word)) ? relatedJobTitles(query) : null;
}

export function relatedJobTitles(query: string): string[] {
  const cleaned = normalizeJobTitle(query);
  if (!cleaned) return [];
  const matched = findRoleFamily(cleaned);

  if (!matched) {
    // General titles still benefit from common interchangeable role suffixes.
    const technology = cleaned.match(knownTechnology);
    if (technology) {
      const [,, qualification] = technology;
      const skill = format(technology[1]);
      const modifier = qualification ? format(qualification) : '';
      return ['Developer', 'Software Engineer', 'Engineer'].map(role =>
        [modifier === 'Intern' ? '' : modifier, skill, role, modifier === 'Intern' ? modifier : ''].filter(Boolean).join(' '));
    }
    if (cleaned === 'designer') return ['UI Designer', 'Product Designer', 'UX Designer', 'Graphic Designer'];
    const role = cleaned.match(/\b(engineer|developer|analyst|specialist|assistant|technician|administrator|coordinator|consultant|manager|designer|architect|writer|researcher|scientist|technologist)\b/);
    if (!role) return [];
    const alternatives: Record<string, string[]> = {
      engineer: ['developer', 'specialist'], developer: ['engineer', 'programmer'],
      analyst: ['specialist', 'associate'], specialist: ['analyst', 'associate'],
      assistant: ['associate', 'coordinator'], technician: ['specialist', 'technologist'],
      administrator: ['specialist', 'coordinator'], coordinator: ['associate', 'specialist'],
      consultant: ['specialist', 'advisor'], manager: ['lead', 'coordinator'], designer: ['specialist', 'design associate'],
      architect: ['engineer', 'designer'], writer: ['editor', 'content specialist'],
      researcher: ['research analyst', 'research associate'], scientist: ['researcher', 'specialist'],
      technologist: ['technician', 'specialist'],
    };
    return alternatives[role[1]].map(word => format(cleaned.replace(role[0], word)));
  }

  const remainder = remainingWords(cleaned, matched.alias);
  const foundModifiers = [...remainder.matchAll(modifiers)].map(match => match[0]);
  const specialty = remainder.replace(modifiers, '').replace(/\s+/g, ' ').trim();
  const internship = foundModifiers.some(word => ['intern', 'internship', 'trainee', 'apprentice'].includes(word));
  const suffix = foundModifiers.filter(word => ['intern', 'internship', 'trainee', 'apprentice', '1', '2', '3', 'i', 'ii', 'iii'].includes(word));
  const prefix = foundModifiers.filter(word => !suffix.includes(word));
  const seen = new Set([cleaned]);

  return matched.family.titles.flatMap(title => {
    if (internship && /\b(senior|lead|principal|staff|manager|director|head)\b/i.test(title)) return [];
    if (prefix.some(word => ['senior', 'sr', 'lead', 'principal', 'staff', 'junior', 'jr'].includes(word)) &&
        /\bassociate\b/i.test(title)) return [];
    // Preserve role-specific technologies and experience qualifiers.
    const candidate = [format(prefix.join(' ')), format(specialty), title, format(suffix.join(' '))].filter(Boolean).join(' ');
    const key = normalizeJobTitle(candidate);
    if (seen.has(key)) return [];
    seen.add(key);
    return [candidate];
  }).slice(0, 6);
}
