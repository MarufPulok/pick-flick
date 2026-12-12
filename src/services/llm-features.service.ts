/**
 * LLM-backed helpers: description -> titles (search).
 * Prompts carry only the user's text, never identity or history.
 */

import { z } from 'zod';
import { askJson } from '@/infrastructure/external/llm.client';

const TitlesSchema = z.object({ titles: z.array(z.string()) });

/** null when the LLM did not answer (no keys, budget spent, providers down). */
export async function describeToTitles(description: string): Promise<string[] | null> {
  const out = await askJson({
    feature: 'search',
    dailyLimit: 200,
    schema: TitlesSchema,
    prompt:
      'A user is trying to find a movie, TV series or anime from this description:\n' +
      `${JSON.stringify(description)}\n` +
      'List up to 5 real titles that best match. Use the plain title so it can be searched ' +
      '(add the year only if needed to disambiguate). Do not invent titles. ' +
      'Reply as JSON: {"titles": ["..."]}',
  });
  if (!out) return null;
  return out.titles.map(t => t.trim()).filter(Boolean).slice(0, 5);
}
