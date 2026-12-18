import type { SearchInput } from './scraperService';

export function searchTerms(value: string): string[] {
  return value.toLowerCase()
    .replace(/\bfull[\s-]*stack\b/g, 'fullstack')
    .replace(/\bsoftware (?:development|engineering)(?: engineer)?\b/g, 'software engineer')
    .replace(/\bsde\b/g, 'software engineer')
    .replace(/\b(?:developers?|engineers?|engineering)\b/g, 'engineer')
    .replace(/\b(?:interns|internships?)\b/g, 'intern')
    .replace(/\bbangalore\b/g, 'bengaluru')
    .match(/[\p{L}\p{N}+#]+/gu) ?? [];
}

export function matchesTitle(query: string, title: string, employmentType?: string | null) {
  const requested = searchTerms(query);
  const actual = new Set(searchTerms([title, employmentType].filter(Boolean).join(' ')));
  return requested.length > 0 && requested.every(term => actual.has(term));
}

const daysByRange = { day: 1, week: 7, month: 30 };

export function matchesDate(posted: Date | undefined, filter: SearchInput['posted'], now: number) {
  if (!posted || !Number.isFinite(posted.getTime())) return filter === 'all';
  const time = posted.getTime();
  if (time > now) return false;
  return filter === 'all' || time >= now - daysByRange[filter] * 86_400_000;
}
