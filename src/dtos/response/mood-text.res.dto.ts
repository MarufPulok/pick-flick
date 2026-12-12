/**
 * Free-text response DTOs. Ids are whitelisted against GENRE_NAMES /
 * LANGUAGE_NAMES before they leave the server.
 */

import { z } from 'zod';
import { ContentTypeSchema } from '../common.dto';

export const MoodTextResSchema = z.object({
  genres: z.array(z.string()),
  languages: z.array(z.string().min(2).max(5)),
  /** TMDB keyword ids for the theme or vibe ("time travel"; "surreal", "plot twist"), exact name match only, OR-ed. */
  /** Formats the text named ("heist movie" -> MOVIE); empty means the profile's types. */
  types: z.array(ContentTypeSchema),
  keywordIds: z.array(z.number().int().positive()),
  /** LLM-suggested titles that resolved exactly on TMDB; extra candidates, still filtered and ranked by profile. */
  titles: z.array(z.object({ tmdbId: z.number().int().positive(), media: z.enum(['movie', 'tv']) })),
  source: z.enum(['llm', 'rules']),
});

export type MoodTextResDto = z.infer<typeof MoodTextResSchema>;

export const TasteTextResSchema = z.object({
  contentTypes: z.array(ContentTypeSchema),
  genres: z.array(z.string()),
  languages: z.array(z.string()),
});

export type TasteTextResDto = z.infer<typeof TasteTextResSchema>;
