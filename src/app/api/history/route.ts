/**
 * History API Route
 * GET - Get user's history
 * POST - Record an action on a recommendation
 */

import { RecordActionReqSchema } from '@/dtos/request/history.req.dto';
import { HistoryListResSchema, UserStatsResSchema } from '@/dtos/response/history.res.dto';
import { connectToDatabase } from '@/infrastructure/db';
import { UserModel } from '@/infrastructure/db/models';
import { auth } from '@/lib/auth';
import { HistoryService } from '@/services/history.service';
import { takeBudget } from '@/infrastructure/external/llm.client';
import { attributeFeedback } from '@/services/llm-features.service';
import { after, NextRequest, NextResponse } from 'next/server';

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectToDatabase();
    
    // Find user
    const user = await UserModel.findOne({ email: session.user.email });
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Get query params
    const { searchParams } = new URL(req.url);
    const action = searchParams.get('action') as 'WATCHED' | 'LIKED' | 'DISLIKED' | 'BLACKLISTED' | null;
    const contentType = searchParams.get('contentType') as 'MOVIE' | 'SERIES' | 'ANIME' | null;
    const dateRange = searchParams.get('dateRange') as 'today' | 'week' | 'month' | null;
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '20');
    const skip = (page - 1) * limit;

    // Get history with extended filters
    const result = await HistoryService.getHistory(user._id.toString(), {
      action: action || undefined,
      contentType: contentType || undefined,
      dateRange: dateRange || undefined,
      limit,
      skip,
    });

    // Calculate pagination
    const totalPages = Math.ceil(result.total / limit);

    const response = HistoryListResSchema.parse({
      items: result.items.map((item: any) => ({
        id: item._id.toString(),
        tmdbId: item.tmdbId,
        contentType: item.contentType,
        action: item.action,
        title: item.title,
        posterPath: item.posterPath,
        rating: item.rating,
        releaseDate: item.releaseDate,
        source: item.source,
        createdAt: item.createdAt.toISOString(),
      })),
      total: result.total,
      page,
      totalPages,
      hasMore: page < totalPages,
    });

    return NextResponse.json(response);
  } catch (error) {
    console.error('History GET error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch history' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    // The note only steers preference learning; keep it out of the stored history row.
    const { note, ...validated } = RecordActionReqSchema.parse(body);

    await connectToDatabase();
    
    // Find user
    const user = await UserModel.findOne({ email: session.user.email });
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Record action
    const history = await HistoryService.recordAction({
      userId: user._id.toString(),
      ...validated,
    });

    // Every action teaches the recommender (async, don't block response)
    {
      const { PreferenceWeightsService } = await import('@/services/preference-weights.service');
      const allGenres = validated.genreIds || [];
      const userId = user._id.toString();
      // A note narrows the genres the signal lands on; the LLM call must not delay the response.
      after(() => (note && allGenres.length > 0 && takeBudget(`feedback:${userId}`, 20) ? attributeFeedback(note, allGenres) : Promise.resolve(null))
        .then((narrowed) => PreferenceWeightsService.updateWeights({
          userId,
          action: validated.action,
          genreIds: narrowed ?? allGenres,
          contentType: validated.contentType,
          language: validated.originalLanguage || 'en',
        })).catch(err => {
        console.error('Failed to update preference weights:', err);
      }));
    }

    return NextResponse.json({
      success: true,
      id: history._id.toString(),
    });
  } catch (error) {
    console.error('History POST error:', error);
    return NextResponse.json(
      { error: 'Failed to record action' },
      { status: 500 }
    );
  }
}
