/**
 * Mood text API Route
 * POST - Turn typed mood text into genre ids and language codes
 */

import { MoodTextReqSchema } from '@/dtos';
import { auth } from '@/lib/auth';
import { takeBudget } from '@/infrastructure/external/llm.client';
import { parseMoodText } from '@/lib/mood-text';
import { NextRequest, NextResponse } from 'next/server';

/**
 * @swagger
 * /api/mood-text:
 *   post:
 *     summary: Map typed mood text to genres, languages and a theme keyword (LLM, keyword fallback)
 *     responses:
 *       200: { description: "{ genres, languages, types, keywordIds, titles, source }" }
 *       400: { description: Invalid text }
 *       401: { description: Unauthorized }
 */
export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = MoodTextReqSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid text' }, { status: 400 });
    }

    const { text } = parsed.data;
    const userKey = session.user.id ?? session.user.email;
    return NextResponse.json(await parseMoodText(text, () => takeBudget(`mood-text:${userKey}`, 30)));
  } catch (error) {
    console.error('Mood text POST error:', error);
    return NextResponse.json({ error: 'Failed to parse mood' }, { status: 500 });
  }
}
