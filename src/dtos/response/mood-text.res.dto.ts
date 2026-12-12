/**
 * Free-text response DTOs. Ids are whitelisted against GENRE_NAMES /
 * LANGUAGE_NAMES before they leave the server.
 */

import { z } from 'zod';
import { ContentTypeSchema } from '../common.dto';

export const MoodTextResSchema = z.object({
  genres: z.array(z.string()),
  languages: z.array(z.string().min(2).max(5)),
  /** TMDB keyword id for a theme ("time travel"), exact name match only. */
  keywordId: z.number().int().positive().nullable(),
  source: z.enum(['llm', 'rules']),
});

export type MoodTextResDto = z.infer<typeof MoodTextResSchema>;

export const TasteTextResSchema = z.object({
  contentTypes: z.array(ContentTypeSchema),
  genres: z.array(z.string()),
  languages: z.array(z.string()),
});

export type TasteTextResDto = z.infer<typeof TasteTextResSchema>;
