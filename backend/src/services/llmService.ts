import Groq from 'groq-sdk';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import * as config from '../config';
import { logger } from '../utils/logger';

let groq: Groq | undefined;

function getGroq() {
  groq ??= new Groq({ apiKey: config.LLM_API_KEY, maxRetries: 0, timeout: 15_000 });
  return groq;
}

class LLMClient {
  private tokens = config.LLM_MAX_RPM;
  private lastRefill = Date.now();

  constructor(private readonly model: string) {}

  private async acquire(signal: AbortSignal) {
    while (true) {
      signal.throwIfAborted();
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 60_000;
      this.tokens = Math.min(config.LLM_MAX_RPM, this.tokens + elapsed * config.LLM_MAX_RPM);
      this.lastRefill = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await delay(500, undefined, { signal });
    }
  }

  async generateContent<T>(
    prompt: string,
    systemPrompt: string,
    temperature: number,
    schema: z.ZodType<T>,
    signal = AbortSignal.timeout(30_000),
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await this.acquire(signal);
      try {
        const response = await getGroq().chat.completions.create({
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: prompt },
          ],
          model: this.model,
          reasoning_effort: this.model.startsWith('openai/gpt-oss-') ? 'low' : undefined,
          max_completion_tokens: this.model === config.LLM_SCORE_MODEL ? 700 : 4500,
          temperature,
          response_format: { type: 'json_object' },
        }, { signal });
        const content = response.choices[0]?.message?.content;
        if (!content) throw new Error('Model returned an empty response');
        const result = schema.safeParse(JSON.parse(content));
        if (!result.success) throw new Error('Model returned invalid structured data');
        return result.data;
      } catch (error) {
        const status = error instanceof Groq.APIError ? error.status : undefined;
        const transient = status === 429 || (status !== undefined && status >= 500);
        if (attempt >= 1 || signal.aborted || !transient) {
          logger.warn({ model: this.model, status }, 'Model request failed');
          if (error instanceof SyntaxError) throw new Error('Model returned invalid JSON');
          throw error;
        }
        const retryAfter = error instanceof Groq.APIError
          ? Number(error.headers?.get('retry-after')) || 1 : 1;
        if (retryAfter > 5) throw error;
        await delay(retryAfter * 1000, undefined, { signal });
      }
    }
  }
}

export const primaryClient = new LLMClient(config.LLM_MODEL);
export const scoreClient = new LLMClient(config.LLM_SCORE_MODEL);
