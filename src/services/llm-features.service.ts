/**
 * LLM-backed helpers: description -> titles (search), note -> genres (feedback).
 * Prompts carry only the user's text and genre names, never identity or history.
 */

import { z } from 'zod';
import { GENRE_NAMES } from '@/config/genre-names';
import { askJson } from '@/infrastructure/external/llm.client';

const TitlesSchema = z.object({ titles: z.array(z.string()) });
const GenresSchema = z.object({ genreIds: z.array(z.coerce.number()) });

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

export async function attributeFeedback(note: string, genreIds: number[]): Promise<number[] | null> {
  const known = genreIds.filter(id => GENRE_NAMES[String(id)]);
  if (known.length === 0) return null;

  const out = await askJson({
    feature: 'feedback',
    dailyLimit: 100,
    schema: GenresSchema,
    prompt:
      'A viewer left a note about a title. Decide which of the title\'s genres the note is about.\n' +
      `Note: ${JSON.stringify(note)}\n` +
      `Genres: ${known.map(id => `${id}=${GENRE_NAMES[String(id)]}`).join(', ')}\n` +
      'Reply as JSON: {"genreIds": [ids from the list above that the note is about]}. ' +
      'Use an empty list if the note is not about any specific genre.',
  });
  if (!out) return null;
  const subset = out.genreIds.filter(id => known.includes(id));
  return subset.length > 0 ? subset : null;
}
