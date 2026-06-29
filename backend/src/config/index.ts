import dotenv from 'dotenv';

dotenv.config();

// =================================================================
// 1. CORE SYSTEM CONFIGURATION
// =================================================================

// API keys
export const LLM_API_KEY = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY || process.env.GEMINI_FIRST_API_KEY || process.env.GROQ_API_KEY || '';

// Auth / security
export const JWT_SECRET = process.env.JWT_SECRET || '';
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

// Comma-separated list of allowed frontend origins for CORS.
// FRONTEND_URL (single URL) is merged in automatically — handy on Render/Vercel.
export const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';

/** All explicit origins from CORS_ORIGIN plus optional FRONTEND_URL. */
export function getAllowedOrigins(): string[] {
  const origins = new Set<string>();
  for (const part of CORS_ORIGIN.split(',')) {
    const trimmed = part.trim();
    if (trimmed) origins.add(trimmed);
  }
  const frontendUrl = process.env.FRONTEND_URL?.trim();
  if (frontendUrl) origins.add(frontendUrl);
  return [...origins];
}

/**
 * Whether a browser Origin header is permitted.
 * Any https://*.vercel.app host is allowed so Vercel deploys/previews work without
 * updating CORS_ORIGIN for every URL. API routes still require JWT.
 */
export function isOriginAllowed(origin: string | undefined, allowedOrigins: string[]): boolean {
  if (!origin) return true;
  if (allowedOrigins.includes('*')) return true;
  if (allowedOrigins.includes(origin)) return true;

  // Vercel production + preview URLs (JWT still required for API access).
  try {
    const { hostname, protocol } = new URL(origin);
    if (protocol === 'https:' && hostname.endsWith('.vercel.app')) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Validates that all required environment variables are present before the
 * server starts. Throws (fails fast) when a critical secret is missing.
 */
export function validateConfig(): void {
  const errors: string[] = [];

  if (!JWT_SECRET || JWT_SECRET.length < 16) {
    errors.push('JWT_SECRET is required and must be at least 16 characters long.');
  }
  if (!process.env.DATABASE_URL) {
    errors.push('DATABASE_URL is required.');
  }
  if (!LLM_API_KEY) {
    errors.push('LLM_API_KEY (or GROQ_API_KEY) is required.');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n - ${errors.join('\n - ')}`);
  }
}

// =================================================================
// 2. USER PREFERENCES (Editable)
// =================================================================

// --- LLM Settings ---
export const LLM_MODEL = 'llama-3.3-70b-versatile'; // resume parse + tailor (quality)
export const LLM_SCORE_MODEL = 'llama-3.1-8b-instant'; // job scoring (speed)
export const SCORE_MAX_DESCRIPTION_CHARS = 2500; // trim long JDs to cut LLM latency

// --- Search Configuration ---
export const LINKEDIN_SEARCH_QUERIES = ["maths lecturer", "statistics lecturer", "maths teacher", "Maths assistant professor", "Maths professor"];
export const LINKEDIN_LOCATION = "India";
export const LINKEDIN_GEO_ID = ""; // Leave empty to use location string
export const LINKEDIN_JOB_TYPE = "F"; // F=Full-time, C=Contract, P=Part-time, T=Temporary, I=Internship
export const LINKEDIN_JOB_POSTING_DATE = "r86400"; // r86400=Past 24h, r604800=Past week
export const LINKEDIN_F_WT = 1; // 1=Onsite, 2=Remote, 3=Hybrid

export const CAREERS_FUTURE_SEARCH_QUERIES = ["IT Support", "Full Stack Web Developer", "Application Support", "Cybersecurity Analyst", "fresher developer"];
export const CAREERS_FUTURE_SEARCH_CATEGORIES = ["Information Technology"];
export const CAREERS_FUTURE_SEARCH_EMPLOYMENT_TYPES = ["Full Time"];

// --- Processing Limits ---
export const SCRAPING_SOURCES = ["linkedin"]; // "linkedin", "careers_future"
// Score enough per run that a full scrape gets ranked in a single pass.
export const JOBS_TO_SCORE_PER_RUN = 30;
export const SCORE_CONCURRENCY = 8;
export const SCRAPE_DETAIL_CONCURRENCY = 6;
export const JOBS_TO_CUSTOMIZE_PER_RUN = 1;
export const MAX_JOBS_PER_SEARCH: Record<string, number> = {
  linkedin: 10,
  careers_future: 10,
};

// =================================================================
// 3. ADVANCED SYSTEM SETTINGS (Modify with Caution)
// =================================================================
// Groq comfortably handles higher RPM than the previous conservative 10.
export const LLM_MAX_RPM = 30;
export const LLM_MAX_RETRIES = 3;
export const LLM_RETRY_BASE_DELAY = 5;
export const LLM_DAILY_REQUEST_BUDGET = 0;
// Per-request artificial delay. The token-bucket rate limiter already throttles
// requests, so this is 0 by default to avoid adding seconds to every call.
export const LLM_REQUEST_DELAY_SECONDS = 0;

export const LINKEDIN_MAX_START = 1;
export const REQUEST_TIMEOUT = 20000; // in ms
export const MAX_RETRIES = 3;
export const RETRY_DELAY_SECONDS = 15;

export const JOB_EXPIRY_DAYS = 30;
export const JOB_CHECK_DAYS = 3;
export const JOB_DELETION_DAYS = 60;
export const JOB_CHECK_LIMIT = 50;
export const ACTIVE_CHECK_TIMEOUT = 20000; // in ms
export const ACTIVE_CHECK_MAX_RETRIES = 2;
export const ACTIVE_CHECK_RETRY_DELAY = 10;
