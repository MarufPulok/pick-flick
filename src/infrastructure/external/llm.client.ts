/**
 * LLM client: one entry point for every LLM feature.
 * Tries Gemini, then Groq, then OpenRouter (free model); skips providers with
 * no key. Returns null on total failure or when the feature's daily budget is
 * spent, so every caller keeps a non-LLM fallback.
 */

import { generateText, Output, type LanguageModel } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createGroq } from '@ai-sdk/groq';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { z } from 'zod';
import { serverEnv } from '@/config/env.config';
import { logger } from '@/lib/logger';

// Checked against each provider's model list on 2026-12-12. Flash-lite, not
// flash: flash took 7-10s per JSON call, lite 1-1.5s.
export const LLM_MODELS = {
  gemini: 'gemini-flash-lite-latest',
  groq: 'openai/gpt-oss-20b',
  openrouter: 'google/gemma-4-31b-it:free',
} as const;

function providers(): Array<{ name: string; model: LanguageModel }> {
  const list: Array<{ name: string; model: LanguageModel }> = [];
  if (serverEnv.GOOGLE_GENERATIVE_AI_API_KEY) {
    list.push({ name: 'gemini', model: createGoogleGenerativeAI({ apiKey: serverEnv.GOOGLE_GENERATIVE_AI_API_KEY })(LLM_MODELS.gemini) });
  }
  if (serverEnv.GROQ_API_KEY) {
    list.push({ name: 'groq', model: createGroq({ apiKey: serverEnv.GROQ_API_KEY })(LLM_MODELS.groq) });
  }
  if (serverEnv.OPENROUTER_API_KEY) {
    list.push({ name: 'openrouter', model: createOpenRouter({ apiKey: serverEnv.OPENROUTER_API_KEY })(LLM_MODELS.openrouter) });
  }
  return list;
}

// shortcut: in-memory per-process budget, resets on restart; move to Mongo if the app runs on several instances.
const usage = new Map<string, { day: string; count: number }>();

/** Counts one use of `key` today; false once `dailyLimit` is reached. Routes use it for per-user limits. */
export function takeBudget(key: string, dailyLimit: number): boolean {
  const day = new Date().toISOString().slice(0, 10);
  const entry = usage.get(key);
  if (!entry || entry.day !== day) {
    usage.set(key, { day, count: 1 });
    return true;
  }
  if (entry.count >= dailyLimit) return false;
  entry.count++;
  return true;
}

export async function askJson<T extends z.ZodTypeAny>(opts: {
  /** Budget key, e.g. 'mood-text' or 'why:<userId>'. */
  feature: string;
  prompt: string;
  schema: T;
  dailyLimit: number;
  /** Per provider. */
  timeoutMs?: number;
}): Promise<z.infer<T> | null> {
  const chain = providers();
  if (chain.length === 0 || !takeBudget(opts.feature, opts.dailyLimit)) return null;

  for (const { name, model } of chain) {
    try {
      const { output } = await generateText({
        model,
        prompt: opts.prompt,
        output: Output.object({ schema: opts.schema }),
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(opts.timeoutMs ?? 2500),
      });
      return output as z.infer<T>;
    } catch (err) {
      logger.warn(`[llm] ${name} failed for ${opts.feature}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return null;
}
