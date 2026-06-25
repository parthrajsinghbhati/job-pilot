import Groq from 'groq-sdk';
import * as config from '../config';
import { logger } from '../utils/logger';
import { z } from 'zod';

let groqClient: Groq | null = null;

// Lazily construct the Groq client so importing this module doesn't require
// an API key until an LLM call is actually made.
function getGroq(): Groq {
  if (!groqClient) {
    groqClient = new Groq({ apiKey: config.LLM_API_KEY });
  }
  return groqClient;
}

export class RateLimiter {
  maxRpm: number;
  tokens: number;
  lastRefill: number;

  constructor(maxRpm: number) {
    this.maxRpm = maxRpm;
    this.tokens = maxRpm;
    this.lastRefill = Date.now();
  }

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000.0;
      const refill = elapsed * (this.maxRpm / 60.0);
      
      this.tokens = Math.min(this.maxRpm, this.tokens + refill);
      this.lastRefill = now;

      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }

      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

class LLMClient {
  model: string;
  maxRetries: number;
  retryBaseDelay: number;
  requestDelay: number;
  rateLimiter: RateLimiter;

  constructor(
    model: string,
    maxRpm: number,
    maxRetries: number,
    retryBaseDelay: number,
    requestDelay: number
  ) {
    this.model = model;
    this.maxRetries = maxRetries;
    this.retryBaseDelay = retryBaseDelay;
    this.requestDelay = requestDelay;
    this.rateLimiter = new RateLimiter(maxRpm);
  }

  async generateContent<T>(
    prompt: string,
    systemPrompt?: string,
    temperature: number = 1,
    schema?: z.ZodSchema<T>
  ): Promise<T | string> {
    const messages: any[] = [];
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    messages.push({ role: 'user', content: prompt });

    let lastException: any;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        await this.rateLimiter.acquire();

        if (this.requestDelay > 0 && attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, this.requestDelay * 1000));
        }

        logger.debug({ attempt: attempt + 1, max: this.maxRetries + 1, model: this.model }, 'LLM request');

        const response = await getGroq().chat.completions.create({
          messages,
          model: this.model,
          temperature,
          response_format: schema ? { type: 'json_object' } : undefined,
        });

        const content = response.choices[0]?.message?.content || '';

        if (!content) {
          logger.warn('LLM returned empty content');
          return '';
        }

        if (schema) {
          try {
            const parsed = JSON.parse(content);
            return schema.parse(parsed);
          } catch (e) {
            logger.error({ content }, 'Failed to parse structured output');
            throw new Error('Structured output parsing failed');
          }
        }

        return content.trim();

      } catch (e: any) {
        lastException = e;
        const errorStr = (e.message || '').toLowerCase();
        
        const isRateLimit = ['429', 'rate_limit', 'rate limit', 'resource_exhausted', 'quota', 'too many requests'].some(k => errorStr.includes(k));

        if (isRateLimit && attempt < this.maxRetries) {
          const delay = (this.retryBaseDelay * Math.pow(2, attempt) + Math.random() * 5) * 1000;
          logger.warn({ delaySeconds: delay / 1000 }, 'Rate limit hit, retrying');
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }

        logger.error({ err: e }, 'LLM API error');
        throw e;
      }
    }
    
    throw lastException;
  }
}

export const primaryClient = new LLMClient(
  config.LLM_MODEL,
  config.LLM_MAX_RPM,
  config.LLM_MAX_RETRIES,
  config.LLM_RETRY_BASE_DELAY,
  config.LLM_REQUEST_DELAY_SECONDS
);

/** Faster, lighter client used only for job-fit scoring. */
export const scoreClient = new LLMClient(
  config.LLM_SCORE_MODEL,
  config.LLM_MAX_RPM,
  config.LLM_MAX_RETRIES,
  config.LLM_RETRY_BASE_DELAY,
  0,
);
