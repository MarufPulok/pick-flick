/**
 * Free-text request DTOs (mood text box, onboarding prefill)
 */

import { z } from 'zod';

export const MoodTextReqSchema = z.object({ text: z.string().trim().min(2).max(200) });

export type MoodTextReqDto = z.infer<typeof MoodTextReqSchema>;

export const TasteTextReqSchema = z.object({ text: z.string().trim().min(2).max(300) });

export type TasteTextReqDto = z.infer<typeof TasteTextReqSchema>;
