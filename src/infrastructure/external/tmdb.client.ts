/**
 * TMDB API Client
 * Handles all interactions with The Movie Database API
 */

import { serverEnv } from '@/config/env.config';
import { EXTERNAL_APIS } from '@/config/url.config';
import {
    CACHE_TTL,
    createCacheKey,
    discoverCache,
    providersCache,
    recommendationsCache,
    searchCache,
    similarCache,
    trendingCache,
    videosCache,
} from '@/lib/cache';
import axios, { type AxiosError, type AxiosInstance } from 'axios';

/**
 * TMDB API Response Types
 */
export interface TMDBMovie {
  id: number;
  title: string;
  original_title: string;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  vote_average: number;
  vote_count: number;
  release_date: string;
  genre_ids: number[];
  original_language: string;
  popularity: number;
  adult: boolean;
}

export interface TMDBTVShow {
  id: number;
  name: string;
  original_name: string;
  overview: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  vote_average: number;
  vote_count: number;
  first_air_date: string;
  genre_ids: number[];
  original_language: string;
  popularity: number;
  origin_country: string[];
}

export interface TMDBSearchResponse<T> {
  page: number;
  results: T[];
  total_pages: number;
  total_results: number;
}

export interface TMDBGenre {
  id: number;
  name: string;
}

export interface TMDBGenresResponse {
  genres: TMDBGenre[];
}

export interface TMDBMovieDetails extends TMDBMovie {
  runtime: number;
  genres: TMDBGenre[];
  production_countries: { iso_3166_1: string; name: string }[];
  status: string;
  tagline: string;
}

export interface TMDBTVDetails extends TMDBTVShow {
  number_of_seasons: number;
  number_of_episodes: number;
  genres: TMDBGenre[];
  episode_run_time: number[];
  last_episode_to_air?: { runtime: number | null } | null;
  status: string;
  tagline: string;
}

/**
 * TMDB Video Types (for trailers)
 */
export interface TMDBVideo {
  id: string;
  key: string;           // YouTube/Vimeo key
  name: string;
  site: 'YouTube' | 'Vimeo';
  type: 'Trailer' | 'Teaser' | 'Clip' | 'Featurette' | 'Behind the Scenes' | 'Bloopers' | 'Opening Credits';
  official: boolean;
  published_at: string;
  iso_639_1: string;
  iso_3166_1: string;
  size: number;
}

export interface TMDBVideosResponse {
  id: number;
  results: TMDBVideo[];
}

/**
 * TMDB Watch Provider Types (for streaming availability)
 */
export interface TMDBWatchProvider {
  logo_path: string;
  provider_id: number;
  provider_name: string;
  display_priority: number;
}

export interface TMDBWatchProviderCountryResult {
  link: string;  // TMDB link to watch page
  flatrate?: TMDBWatchProvider[];  // Subscription services (Netflix, etc.)
  rent?: TMDBWatchProvider[];      // Rent options
  buy?: TMDBWatchProvider[];       // Buy options
  free?: TMDBWatchProvider[];      // Free with ads
  ads?: TMDBWatchProvider[];       // Free with ads (alternate key)
}

export interface TMDBWatchProvidersResponse {
  id: number;
  results: Record<string, TMDBWatchProviderCountryResult>;
}

/**
 * TMDB Discovery Parameters
 */
export interface TMDBDiscoverParams {
  with_genres?: string;
  without_genres?: string;
  with_original_language?: string;
  with_keywords?: string;
  'vote_average.gte'?: number;
  'vote_count.gte'?: number;
  'primary_release_date.gte'?: string;
  'primary_release_date.lte'?: string;
  'first_air_date.gte'?: string;
  'first_air_date.lte'?: string;
  sort_by?: string;
  page?: number;
  include_adult?: boolean;
}

/**
 * Trending time window
 */
export type TrendingTimeWindow = 'day' | 'week';

/**
 * Rate limiter for API calls
 */
class RateLimiter {
  private queue: Array<() => void> = [];
  private isProcessing = false;
  private lastCallTime = 0;
  private minInterval = 100; // 100ms between calls (10 req/sec)

  async throttle<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const result = await fn();
          resolve(result);
        } catch (error) {
          reject(error);
        }
      });

      if (!this.isProcessing) {
        this.processQueue();
      }
    });
  }

  private async processQueue() {
    this.isProcessing = true;

    while (this.queue.length > 0) {
      const now = Date.now();
      const timeSinceLastCall = now - this.lastCallTime;

      if (timeSinceLastCall < this.minInterval) {
        await new Promise((r) => setTimeout(r, this.minInterval - timeSinceLastCall));
      }

      const fn = this.queue.shift();
      if (fn) {
        this.lastCallTime = Date.now();
        await fn();
      }
    }

    this.isProcessing = false;
  }
}

/**
 * TMDB API Client Class
 */
class TMDBClient {
  private client: AxiosInstance;
  private rateLimiter: RateLimiter;

  constructor() {
    this.client = axios.create({
      baseURL: EXTERNAL_APIS.TMDB.BASE_URL,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${serverEnv.TMDB_ACCESS_TOKEN}`,
      },
      timeout: 10000,
    });

    this.rateLimiter = new RateLimiter();

    // Response interceptor for error handling
    this.client.interceptors.response.use(
      (response) => response,
      async (error: AxiosError) => {
        if (error.response?.status === 429) {
          // Rate limited - wait and retry
          await new Promise((r) => setTimeout(r, 1000));
          return this.client.request(error.config!);
        }
        throw error;
      }
    );
  }

  /**
   * Discover movies with filters (cached)
   */
  async discoverMovies(params: TMDBDiscoverParams = {}): Promise<TMDBSearchResponse<TMDBMovie>> {
    const cacheKey = createCacheKey('discover:movie', params);
    
    return discoverCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMovie>>('/discover/movie', {
          params: {
            include_adult: false,
            language: 'en-US',
            sort_by: 'popularity.desc',
            'vote_count.gte': 100,
            ...params,
          },
        });
        return response.data;
      }),
      CACHE_TTL.DISCOVER
    ) as Promise<TMDBSearchResponse<TMDBMovie>>;
  }

  /**
   * Discover TV shows with filters (cached)
   */
  async discoverTV(params: TMDBDiscoverParams = {}): Promise<TMDBSearchResponse<TMDBTVShow>> {
    const cacheKey = createCacheKey('discover:tv', params);
    
    return discoverCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBTVShow>>('/discover/tv', {
          params: {
            include_adult: false,
            language: 'en-US',
            sort_by: 'popularity.desc',
            'vote_count.gte': 100,
            ...params,
          },
        });
        return response.data;
      }),
      CACHE_TTL.DISCOVER
    ) as Promise<TMDBSearchResponse<TMDBTVShow>>;
  }

  /**
   * Discover anime (TV shows with Japanese language and Animation genre)
   */
  async discoverAnime(params: TMDBDiscoverParams = {}): Promise<TMDBSearchResponse<TMDBTVShow>> {
    return this.discoverTV({
      with_original_language: 'ja',
      with_genres: '16', // Animation genre ID
      ...params,
    });
  }

  /**
   * Resolve a keyword name to its TMDB keyword id (for discover with_keywords).
   * Ids never change, so the module-level map is the cache.
   * `exact` refuses the closest-match fallback (for user-typed text).
   */
  private keywordIds = new Map<string, number | null>();
  async getKeywordId(name: string, exact = false): Promise<number | null> {
    const key = `${exact ? '=' : '~'}${name}`;
    const cached = this.keywordIds.get(key);
    if (cached !== undefined) return cached;
    const id = await this.rateLimiter.throttle(async () => {
      const response = await this.client.get<{ results: { id: number; name: string }[] }>('/search/keyword', {
        params: { query: name },
      });
      const match = response.data.results.find((k) => k.name.toLowerCase() === name.toLowerCase());
      return (match ?? (exact ? undefined : response.data.results[0]))?.id ?? null;
    }).catch(() => undefined);
    if (id === undefined) return null; // a failed lookup is retried next time, not cached
    if (this.keywordIds.size > 5000) this.keywordIds.clear(); // typed text makes the key space open-ended
    this.keywordIds.set(key, id);
    return id;
  }

  /**
   * Get movie details by ID
   */
  async getMovieDetails(movieId: number): Promise<TMDBMovieDetails> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBMovieDetails>(`/movie/${movieId}`, {
        params: { language: 'en-US' },
      });
      return response.data;
    });
  }

  /**
   * Get TV show details by ID
   */
  async getTVDetails(tvId: number): Promise<TMDBTVDetails> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBTVDetails>(`/tv/${tvId}`, {
        params: { language: 'en-US' },
      });
      return response.data;
    });
  }

  /**
   * Get movie genres list
   */
  async getMovieGenres(): Promise<TMDBGenre[]> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBGenresResponse>('/genre/movie/list', {
        params: { language: 'en-US' },
      });
      return response.data.genres;
    });
  }

  /**
   * Get TV genres list
   */
  async getTVGenres(): Promise<TMDBGenre[]> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBGenresResponse>('/genre/tv/list', {
        params: { language: 'en-US' },
      });
      return response.data.genres;
    });
  }

  /**
   * Search movies by query
   */
  async searchMovies(query: string, page = 1): Promise<TMDBSearchResponse<TMDBMovie>> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBSearchResponse<TMDBMovie>>('/search/movie', {
        params: {
          query,
          page,
          include_adult: false,
          language: 'en-US',
        },
      });
      return response.data;
    });
  }

  /**
   * Search TV shows by query
   */
  async searchTV(query: string, page = 1): Promise<TMDBSearchResponse<TMDBTVShow>> {
    return this.rateLimiter.throttle(async () => {
      const response = await this.client.get<TMDBSearchResponse<TMDBTVShow>>('/search/tv', {
        params: {
          query,
          page,
          include_adult: false,
          language: 'en-US',
        },
      });
      return response.data;
    });
  }

  /**
   * Get poster URL
   */
  getPosterUrl(path: string | null, size: 'SMALL' | 'MEDIUM' | 'LARGE' | 'ORIGINAL' = 'MEDIUM'): string | null {
    if (!path) return null;
    return `${EXTERNAL_APIS.TMDB.IMAGE_BASE_URL}/${EXTERNAL_APIS.TMDB.POSTER_SIZES[size]}${path}`;
  }

  /**
   * Get backdrop URL
   */
  getBackdropUrl(path: string | null, size: 'SMALL' | 'MEDIUM' | 'LARGE' | 'ORIGINAL' = 'LARGE'): string | null {
    if (!path) return null;
    return `${EXTERNAL_APIS.TMDB.IMAGE_BASE_URL}/${EXTERNAL_APIS.TMDB.BACKDROP_SIZES[size]}${path}`;
  }

  /**
   * Get videos (trailers, teasers) for a movie (cached)
   */
  async getMovieVideos(movieId: number): Promise<TMDBVideo[]> {
    const cacheKey = `videos:movie:${movieId}`;
    
    return videosCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBVideosResponse>(`/movie/${movieId}/videos`, {
          params: { language: 'en-US' },
        });
        return response.data.results;
      }),
      CACHE_TTL.VIDEOS
    ) as Promise<TMDBVideo[]>;
  }

  /**
   * Get videos (trailers, teasers) for a TV show (cached)
   */
  async getTVVideos(tvId: number): Promise<TMDBVideo[]> {
    const cacheKey = `videos:tv:${tvId}`;
    
    return videosCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBVideosResponse>(`/tv/${tvId}/videos`, {
          params: { language: 'en-US' },
        });
        return response.data.results;
      }),
      CACHE_TTL.VIDEOS
    ) as Promise<TMDBVideo[]>;
  }

  /**
   * Get the best trailer URL for content
   * Priority: Official YouTube Trailer > Official YouTube Teaser > Any YouTube Trailer
   */
  getTrailerUrl(videos: TMDBVideo[]): string | null {
    const youtubeVideos = videos.filter(v => v.site === 'YouTube');
    
    // Priority order
    const officialTrailer = youtubeVideos.find(v => v.type === 'Trailer' && v.official);
    if (officialTrailer) return `https://www.youtube.com/embed/${officialTrailer.key}`;
    
    const officialTeaser = youtubeVideos.find(v => v.type === 'Teaser' && v.official);
    if (officialTeaser) return `https://www.youtube.com/embed/${officialTeaser.key}`;
    
    const anyTrailer = youtubeVideos.find(v => v.type === 'Trailer');
    if (anyTrailer) return `https://www.youtube.com/embed/${anyTrailer.key}`;
    
    const anyTeaser = youtubeVideos.find(v => v.type === 'Teaser');
    if (anyTeaser) return `https://www.youtube.com/embed/${anyTeaser.key}`;
    
    return null;
  }

  /**
   * Get watch providers for a movie (cached)
   * @param movieId TMDB movie ID
   * @param country ISO 3166-1 country code (default: US)
   */
  async getMovieWatchProviders(movieId: number, country: string = 'US'): Promise<TMDBWatchProviderCountryResult | null> {
    const cacheKey = `providers:movie:${movieId}:${country}`;
    
    return providersCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBWatchProvidersResponse>(`/movie/${movieId}/watch/providers`);
        return response.data.results[country] || null;
      }),
      CACHE_TTL.PROVIDERS
    ) as Promise<TMDBWatchProviderCountryResult | null>;
  }

  /**
   * Get watch providers for a TV show (cached)
   * @param tvId TMDB TV show ID
   * @param country ISO 3166-1 country code (default: US)
   */
  async getTVWatchProviders(tvId: number, country: string = 'US'): Promise<TMDBWatchProviderCountryResult | null> {
    const cacheKey = `providers:tv:${tvId}:${country}`;
    
    return providersCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBWatchProvidersResponse>(`/tv/${tvId}/watch/providers`);
        return response.data.results[country] || null;
      }),
      CACHE_TTL.PROVIDERS
    ) as Promise<TMDBWatchProviderCountryResult | null>;
  }

  /**
   * Get provider logo URL
   */
  getProviderLogoUrl(logoPath: string): string {
    return `${EXTERNAL_APIS.TMDB.IMAGE_BASE_URL}/w92${logoPath}`;
  }

  // ============================================================================
  // Similar & Recommendations (Phase 2: Discovery Features)
  // ============================================================================

  /**
   * Get similar movies (cached)
   * Uses TMDB's /movie/{id}/similar endpoint
   */
  async getSimilarMovies(movieId: number, page = 1): Promise<TMDBSearchResponse<TMDBMovie>> {
    const cacheKey = `similar:movie:${movieId}:${page}`;
    
    return similarCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMovie>>(`/movie/${movieId}/similar`, {
          params: { language: 'en-US', page },
        });
        return response.data;
      }),
      CACHE_TTL.SIMILAR
    ) as Promise<TMDBSearchResponse<TMDBMovie>>;
  }

  /**
   * Get similar TV shows (cached)
   * Uses TMDB's /tv/{id}/similar endpoint
   */
  async getSimilarTV(tvId: number, page = 1): Promise<TMDBSearchResponse<TMDBTVShow>> {
    const cacheKey = `similar:tv:${tvId}:${page}`;
    
    return similarCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBTVShow>>(`/tv/${tvId}/similar`, {
          params: { language: 'en-US', page },
        });
        return response.data;
      }),
      CACHE_TTL.SIMILAR
    ) as Promise<TMDBSearchResponse<TMDBTVShow>>;
  }

  /**
   * Get movie recommendations (cached)
   * Uses TMDB's /movie/{id}/recommendations endpoint
   * More personalized than similar - based on user behavior patterns
   */
  async getMovieRecommendations(movieId: number, page = 1): Promise<TMDBSearchResponse<TMDBMovie>> {
    const cacheKey = `recommendations:movie:${movieId}:${page}`;
    
    return recommendationsCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMovie>>(`/movie/${movieId}/recommendations`, {
          params: { language: 'en-US', page },
        });
        return response.data;
      }),
      CACHE_TTL.RECOMMENDATIONS
    ) as Promise<TMDBSearchResponse<TMDBMovie>>;
  }

  /**
   * Get TV show recommendations (cached)
   * Uses TMDB's /tv/{id}/recommendations endpoint
   */
  async getTVRecommendations(tvId: number, page = 1): Promise<TMDBSearchResponse<TMDBTVShow>> {
    const cacheKey = `recommendations:tv:${tvId}:${page}`;
    
    return recommendationsCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBTVShow>>(`/tv/${tvId}/recommendations`, {
          params: { language: 'en-US', page },
        });
        return response.data;
      }),
      CACHE_TTL.RECOMMENDATIONS
    ) as Promise<TMDBSearchResponse<TMDBTVShow>>;
  }

  // ============================================================================
  // Trending Content (Phase 2: Discovery Features)
  // ============================================================================

  /**
   * Get trending movies (cached with short TTL)
   * @param timeWindow 'day' for daily trending, 'week' for weekly
   */
  async getTrendingMovies(timeWindow: TrendingTimeWindow = 'day'): Promise<TMDBSearchResponse<TMDBMovie>> {
    const cacheKey = `trending:movie:${timeWindow}`;
    
    return trendingCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMovie>>(`/trending/movie/${timeWindow}`, {
          params: { language: 'en-US' },
        });
        return response.data;
      }),
      CACHE_TTL.TRENDING
    ) as Promise<TMDBSearchResponse<TMDBMovie>>;
  }

  /**
   * Get trending TV shows (cached with short TTL)
   * @param timeWindow 'day' for daily trending, 'week' for weekly
   */
  async getTrendingTV(timeWindow: TrendingTimeWindow = 'day'): Promise<TMDBSearchResponse<TMDBTVShow>> {
    const cacheKey = `trending:tv:${timeWindow}`;
    
    return trendingCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBTVShow>>(`/trending/tv/${timeWindow}`, {
          params: { language: 'en-US' },
        });
        return response.data;
      }),
      CACHE_TTL.TRENDING
    ) as Promise<TMDBSearchResponse<TMDBTVShow>>;
  }

  /**
   * Get trending all (movies and TV combined, cached with short TTL)
   * @param timeWindow 'day' for daily trending, 'week' for weekly
   */
  async getTrendingAll(timeWindow: TrendingTimeWindow = 'day'): Promise<TMDBSearchResponse<TMDBMovie | TMDBTVShow>> {
    const cacheKey = `trending:all:${timeWindow}`;
    
    return trendingCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMovie | TMDBTVShow>>(`/trending/all/${timeWindow}`, {
          params: { language: 'en-US' },
        });
        return response.data;
      }),
      CACHE_TTL.TRENDING
    ) as Promise<TMDBSearchResponse<TMDBMovie | TMDBTVShow>>;
  }

  // ============================================================================
  // Multi-Search (Phase 4: Keyword Search)
  // ============================================================================

  /**
   * Multi-search result item (can be movie, tv, or person)
   */
  async searchMulti(query: string, page = 1): Promise<TMDBSearchResponse<TMDBMultiSearchResult>> {
    const cacheKey = `search:multi:${query}:${page}`;
    
    return searchCache.getOrSet(
      cacheKey,
      () => this.rateLimiter.throttle(async () => {
        const response = await this.client.get<TMDBSearchResponse<TMDBMultiSearchResult>>('/search/multi', {
          params: {
            query,
            page,
            include_adult: false,
            language: 'en-US',
          },
        });
        return response.data;
      }),
      CACHE_TTL.SEARCH
    ) as Promise<TMDBSearchResponse<TMDBMultiSearchResult>>;
  }
}

/**
 * Multi-search result type (union of movie, tv, person)
 */
export interface TMDBMultiSearchResult {
  id: number;
  media_type: 'movie' | 'tv' | 'person';
  // Movie fields
  title?: string;
  original_title?: string;
  release_date?: string;
  // TV fields
  name?: string;
  original_name?: string;
  first_air_date?: string;
  origin_country?: string[];
  // Shared fields
  overview?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  genre_ids?: number[];
  original_language?: string;
  popularity?: number;
  adult?: boolean;
  // Person fields
  profile_path?: string | null;
  known_for_department?: string;
  known_for?: TMDBMultiSearchResult[];
}

// Singleton instance
export const tmdbClient = new TMDBClient();

