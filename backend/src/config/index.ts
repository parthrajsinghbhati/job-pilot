import dotenv from 'dotenv';

dotenv.config();

// =================================================================
// 1. CORE SYSTEM CONFIGURATION
// =================================================================

// API keys
export const LLM_API_KEY = process.env.LLM_API_KEY || process.env.GROQ_API_KEY || '';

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
  if (!LLM_API_KEY && !DEMO_MODE) {
    errors.push('LLM_API_KEY (or GROQ_API_KEY) is required.');
  }

  if (process.env.JOB_SOURCE && !['auto', 'ashby', 'linkedin', 'sample'].includes(process.env.JOB_SOURCE)) {
    errors.push('JOB_SOURCE must be auto, ashby, linkedin, or sample.');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n - ${errors.join('\n - ')}`);
  }
}

export const JOB_SOURCE = process.env.JOB_SOURCE || 'auto';
export const DEMO_MODE = JOB_SOURCE === 'sample';
function currentModel(configured: string | undefined, retired: string, replacement: string) {
  return configured && configured !== retired ? configured : replacement;
}

export const LLM_MODEL = currentModel(process.env.LLM_MODEL, 'llama-3.3-70b-versatile', 'openai/gpt-oss-120b');
export const LLM_SCORE_MODEL = currentModel(process.env.LLM_SCORE_MODEL, 'llama-3.1-8b-instant', 'openai/gpt-oss-20b');
export const SCORE_MAX_DESCRIPTION_CHARS = 2500;
export const LLM_MAX_RPM = 30;
export const JOB_EXPIRY_DAYS = 30;
export const JOB_CHECK_DAYS = 3;
export const JOB_CHECK_LIMIT = 50;
