/**
 * Search Service
 * Provides unified search across movies, TV shows, and people
 * Ranks and transforms results for frontend consumption
 */

import { ContentType } from '@/dtos/common.dto';
import { titleLookupCache } from '@/lib/cache';
import { takeBudget } from '@/infrastructure/external/llm.client';
import { describeToTitles } from '@/services/llm-features.service';
import {
    tmdbClient,
    TMDBMultiSearchResult,
} from '@/infrastructure/external/tmdb.client';

/**
 * Search result item
 */
export interface SearchResultItem {
  tmdbId: number;
  title: string;
  type: 'movie' | 'tv' | 'person';
  contentType: ContentType | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number;
  releaseDate: string | null;
  overview: string | null;
  genreIds: number[];
  popularity: number;
  // Person-specific
  profileUrl?: string | null;
  knownFor?: string[];
}

/**
 * Search response
 */
export interface SearchResponse {
  results: SearchResultItem[];
  query: string;
  page: number;
  totalPages: number;
  totalResults: number;
}

interface SearchOptions {
  page?: number;
  filterTypes?: ('movie' | 'tv' | 'person')[];
  minRating?: number;
  /** Signed-in user key for the per-user LLM budget; the LLM fallback runs only when set. */
  userKey?: string;
}

/**
 * Search Service
 */
/** Lowercase, drop a trailing "(1993)", strip punctuation, collapse spaces. */
export const normTitle = (s: string) =>
  s.toLowerCase().replace(/\s*\(\d{4}\)\s*$/, '').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

export class SearchService {
  /**
   * Search across all content types
   */
  static async search(query: string, options: SearchOptions = {}): Promise<SearchResponse> {
    const { page = 1, filterTypes, minRating = 0, userKey } = options;

    if (!query || query.trim().length === 0) {
      return {
        results: [],
        query: '',
        page: 1,
        totalPages: 0,
        totalResults: 0,
      };
    }

    try {
      const response = await tmdbClient.searchMulti(query.trim(), page);
      
      // Transform and filter results
      let results = response.results
        .filter(item => {
          // Filter by type if specified
          if (filterTypes && !filterTypes.includes(item.media_type)) {
            return false;
          }
          // Filter by rating for movies/TV
          if (item.media_type !== 'person' && (item.vote_average ?? 0) < minRating) {
            return false;
          }
          return true;
        })
        .map(item => this.transformResult(item))
        .filter((item): item is SearchResultItem => item !== null);

      // Sort by relevance score (popularity + rating)
      results = results.sort((a, b) => {
        const scoreA = a.popularity + (a.rating * 10);
        const scoreB = b.popularity + (b.rating * 10);
        return scoreB - scoreA;
      });

      // Vague description with few hits: let the LLM guess titles, verified through TMDB.
      if (userKey && page === 1 && !filterTypes && results.length < 3 && query.trim().split(/\s+/).length >= 3) {
        const seen = new Set(results.map(r => `${r.type}:${r.tmdbId}`));
        for (const extra of await this.searchByDescription(query.trim(), userKey)) {
          const key = `${extra.type}:${extra.tmdbId}`;
          if (!seen.has(key) && (extra.rating >= minRating)) {
            seen.add(key);
            results.push(extra);
          }
        }
      }

      return {
        results,
        query: query.trim(),
        page: response.page,
        totalPages: response.total_pages,
        totalResults: Math.max(response.total_results, results.length),
      };
    } catch (error) {
      console.error('[SearchService] Search failed:', error);
      return {
        results: [],
        query,
        page: 1,
        totalPages: 0,
        totalResults: 0,
      };
    }
  }

  private static async searchByDescription(query: string, userKey: string): Promise<SearchResultItem[]> {
    const cacheKey = query.toLowerCase().replace(/\s+/g, ' ');
    let titles = titleLookupCache.get(cacheKey) as string[] | null | undefined;
    if (!titles) {
      // Per-user cap so one account can't spend the shared daily search budget.
      if (!takeBudget(`search:${userKey}`, 30)) return [];
      titles = await describeToTitles(query);
      // Cache only real answers: a failure or spent budget must not blank the query for a day.
      if (!titles) return [];
      titleLookupCache.set(cacheKey, titles, 24 * 60 * 60 * 1000);
    }
    const found = await Promise.all(
      titles.map(async title => {
        try {
          const res = await tmdbClient.searchMulti(title, 1);
          const want = normTitle(title);
          const top = res.results.find(r => r.media_type !== 'person' &&
            [r.title, r.name, r.original_title, r.original_name].some(n => n && normTitle(n) === want));
          return top ? this.transformResult(top) : null;
        } catch {
          return null;
        }
      })
    );
    return found.filter((r): r is SearchResultItem => r !== null);
  }

  /**
   * Transform TMDB multi-search result to our format
   */
  private static transformResult(item: TMDBMultiSearchResult): SearchResultItem | null {
    if (item.media_type === 'movie') {
      return {
        tmdbId: item.id,
        title: item.title || item.original_title || 'Unknown',
        type: 'movie',
        contentType: 'MOVIE',
        posterUrl: tmdbClient.getPosterUrl(item.poster_path ?? null, 'MEDIUM'),
        backdropUrl: tmdbClient.getBackdropUrl(item.backdrop_path ?? null, 'MEDIUM'),
        rating: item.vote_average ?? 0,
        releaseDate: item.release_date ?? null,
        overview: item.overview ?? null,
        genreIds: item.genre_ids ?? [],
        popularity: item.popularity ?? 0,
      };
    }

    if (item.media_type === 'tv') {
      // Check if it's anime (Japanese animation)
      const isAnime = item.original_language === 'ja' && 
                      (item.genre_ids?.includes(16) ?? false);
      
      return {
        tmdbId: item.id,
        title: item.name || item.original_name || 'Unknown',
        type: 'tv',
        contentType: isAnime ? 'ANIME' : 'SERIES',
        posterUrl: tmdbClient.getPosterUrl(item.poster_path ?? null, 'MEDIUM'),
        backdropUrl: tmdbClient.getBackdropUrl(item.backdrop_path ?? null, 'MEDIUM'),
        rating: item.vote_average ?? 0,
        releaseDate: item.first_air_date ?? null,
        overview: item.overview ?? null,
        genreIds: item.genre_ids ?? [],
        popularity: item.popularity ?? 0,
      };
    }

    if (item.media_type === 'person') {
      const knownFor = item.known_for?.map(k => k.title || k.name || '').filter(Boolean) ?? [];
      
      return {
        tmdbId: item.id,
        title: item.name || 'Unknown',
        type: 'person',
        contentType: null,
        posterUrl: null,
        backdropUrl: null,
        rating: 0,
        releaseDate: null,
        overview: item.known_for_department ?? null,
        genreIds: [],
        popularity: item.popularity ?? 0,
        profileUrl: item.profile_path 
          ? `https://image.tmdb.org/t/p/w185${item.profile_path}`
          : null,
        knownFor,
      };
    }

    return null;
  }

  /**
   * Get search suggestions (first 5 results)
   */
  static async getSuggestions(query: string): Promise<SearchResultItem[]> {
    if (!query || query.trim().length < 2) {
      return [];
    }

    const response = await this.search(query, {
      page: 1,
      filterTypes: ['movie', 'tv'], // Only movies and TV for suggestions
    });

    return response.results.slice(0, 5);
  }
}
