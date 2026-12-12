/**
 * @swagger
 * /api/profile/parse-text:
 *   post:
 *     summary: Prefill onboarding choices from one sentence (never saves)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               text: { type: string, minLength: 2, maxLength: 300 }
 *     responses:
 *       200: { description: "{ contentTypes, genres, languages }, possibly empty" }
 *       400: { description: Invalid body }
 *       401: { description: Unauthorized }
 */

import { TasteTextReqSchema } from '@/dtos';
import { takeBudget } from '@/infrastructure/external/llm.client';
import { auth } from '@/lib/auth';
import { keywordTaste, parseTasteText } from '@/lib/taste-text';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const email = session?.user?.email;
    if (!email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = TasteTextReqSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    const { text } = parsed.data;
    const result = takeBudget(`onboarding-parse:${email}`, 10) ? await parseTasteText(text) : keywordTaste(text);
    return NextResponse.json(result);
  } catch (error) {
    console.error('Profile parse-text error:', error);
    return NextResponse.json({ error: 'Failed to parse text' }, { status: 500 });
  }
}
