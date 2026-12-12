'use client';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ANIME_GENRES, CONTENT_TYPES, GENRES, LANGUAGES, RATING_TIERS } from '@/config/app.config';
import { Poster } from '@/components/ui/poster';
import { useMoodChips } from '@/hooks/use-feed';
import { useHistoryActions } from '@/hooks/use-history-actions';
import { useMoodText } from '@/hooks/use-mood-text';
import { useIsInWatchlist, useWatchlist } from '@/hooks/use-watchlist';
import { track } from '@/lib/track';
import { BASE_CHIPS, SURPRISE_CHIP, type MoodChip } from '@/lib/mood-chips';
import { cn } from '@/lib/utils';
import { markAsWatching } from '@/lib/watching-state';
import { Ban, Bookmark, BookmarkCheck, Eye, ThumbsDown, ThumbsUp } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ContentType } from '@/dtos';
import { MoodTextInput } from './mood-text-input';
import { StreamPlayer } from './stream-player';

export interface Recommendation {
  tmdbId: number;
  title: string;
  overview: string;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  contentType: 'MOVIE' | 'SERIES' | 'ANIME';
  releaseDate?: string;
  rating?: number | null;
  voteCount?: number;
  originalLanguage?: string;
  genreIds?: number[];
  runtime?: number | null;
  profileComplete?: boolean;
  trailerUrl?: string | null;
  explanation?: { title: string; description: string } | null;
  watchProviders?: {
    flatrate?: Array<{ name: string; logoUrl: string; providerId: number }>;
    link?: string;
  } | null;
}

type Mode = 'SMART' | 'FILTERED';

interface Filters {
  contentType: string;
  genre: string;
  language: string;
  rating: keyof typeof RATING_TIERS;
}

const LANGUAGE_NAME = Object.fromEntries(Object.values(LANGUAGES).map((l) => [l.code, l.name]));

function fmtRuntime(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

function metaLine(r: Recommendation) {
  const parts: string[] = [];
  if (r.releaseDate) parts.push(String(new Date(r.releaseDate).getFullYear()));
  if (r.originalLanguage) parts.push(LANGUAGE_NAME[r.originalLanguage] ?? r.originalLanguage.toUpperCase());
  if (r.contentType !== 'MOVIE') parts.push(r.contentType === 'ANIME' ? 'Anime' : 'Series');
  if (r.runtime) parts.push(r.contentType === 'MOVIE' ? fmtRuntime(r.runtime) : `${r.runtime}m episodes`);
  if (typeof r.rating === 'number') parts.push(r.rating.toFixed(1));
  return parts.join(' · ');
}

export function PickScreen({ onPick }: { onPick?: (pick: Recommendation) => void }) {
  const [mode, setMode] = useState<Mode>('SMART');
  const [filters, setFilters] = useState<Filters>({ contentType: 'MOVIE', genre: '', language: 'en', rating: 'ANY' });
  const [refineOpen, setRefineOpen] = useState(false);
  const [activeChip, setActiveChip] = useState<string | null>(null);
  const { data: chipData } = useMoodChips();
  const chips = chipData?.chips ?? [...BASE_CHIPS, SURPRISE_CHIP];
  const [pick, setPick] = useState<Recommendation | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showStream, setShowStream] = useState(false);
  const [showTrailer, setShowTrailer] = useState(false);
  const [showSeen, setShowSeen] = useState(false);
  // Typed mood stays the active filter for follow-ups, like an active chip.
  const [textOpts, setTextOpts] = useState<{ genres: string[]; languages: string[]; keywords: number[]; titles: { tmdbId: number; media: 'movie' | 'tv' }[]; types: ContentType[]; matchAll: true } | null>(null);
  const moodText = useMoodText();
  // The outgoing backdrop stays under the incoming one, so the room never goes bare between picks.
  const [prevBackdrop, setPrevBackdrop] = useState<string | null>(null);
  // Which icon toggle was just pressed, scoped to the pick so a swap never replays it.
  const [stamp, setStamp] = useState<string | null>(null);

  const { recordAction, isRecording } = useHistoryActions();
  const { toggleWatchlist, isPending: savePending } = useWatchlist();
  const saved = useIsInWatchlist(pick?.tmdbId ?? 0, pick?.contentType ?? 'MOVIE');
  const requestId = useRef(0);
  const lovedRef = useRef<HTMLButtonElement>(null);
  const filtersTouched = useRef(false);
  // Next pick, fetched in the background so "Not tonight" lands instantly.
  const next = useRef<{ body: string; data: Recommendation } | null>(null);

  const fetchPick = async (body: string): Promise<Recommendation> => {
    const res = await fetch('/api/recommendation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not find a pick');
    return data;
  };

  const generate = useCallback(
    async (opts: { genres?: string[]; languages?: string[]; keywords?: number[]; titles?: { tmdbId: number; media: 'movie' | 'tv' }[]; types?: ContentType[]; matchAll?: boolean; mode?: Mode } = {}) => {
      const id = ++requestId.current;
      setIsLoading(true);
      setError(null);
      const activeMode = opts.mode ?? mode;
      const useFilters = activeMode === 'FILTERED' && !opts.genres;
      // Mood chips go through the taste pipeline (content types, exclusions,
      // learned weights) with the chip's genres or language on top.
      const body = JSON.stringify(
        useFilters
          ? {
              mode: 'FILTERED',
              contentType: filters.contentType,
              genres: filters.genre ? [filters.genre] : [],
              language: filters.language,
              minRating: RATING_TIERS[filters.rating].min,
            }
          : { mode: 'SMART', genres: opts.genres, languages: opts.languages, keywords: opts.keywords, titles: opts.titles, types: opts.types, matchAll: opts.matchAll }
      );
      try {
        const ready = next.current;
        next.current = null;
        const fromPrefetch = !!ready && ready.body === body && ready.data.tmdbId !== pick?.tmdbId;
        const data = fromPrefetch ? ready.data : await fetchPick(body);
        if (id !== requestId.current) return;
        setPrevBackdrop(pick?.backdropUrl ?? null);
        setPick(data);
        onPick?.(data);
        // The prefetch isn't an impression until shown; report it with the next prefetch.
        const shown = fromPrefetch
          ? { tmdbId: data.tmdbId, contentType: data.contentType, genreIds: data.genreIds ?? [], originalLanguage: data.originalLanguage ?? '', seeded: data.explanation ? data.explanation.title === 'Because you watched' : undefined }
          : undefined;
        fetchPick(useFilters ? body : JSON.stringify({ ...JSON.parse(body), prefetch: true, shown }))
          .then((d) => {
            if (d.tmdbId !== data.tmdbId) next.current = { body, data: d };
          })
          .catch(() => {});
      } catch (err) {
        if (id !== requestId.current) return;
        setError(err instanceof Error ? err.message : 'Could not find a pick');
      } finally {
        if (id === requestId.current) setIsLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, filters, pick?.tmdbId]
  );

  useEffect(() => {
    // First pick on arrival only; deferred so the effect itself sets no state.
    const t = setTimeout(() => generate(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chipOpts = (id: string | null) => {
    const chip = id ? chips.find((c) => c.id === id) : undefined;
    return chip ? { genres: chip.genres, languages: chip.languages } : {};
  };

  const pickFromChip = (chip: MoodChip, el: HTMLElement) => {
    track({ type: 'chip', label: chip.label });
    setTextOpts(null);
    setActiveChip(chip.id);
    setMode('SMART');
    el.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
    generate(chipOpts(chip.id));
  };

  const pickFromText = (text: string) => {
    moodText.mutate(text, {
      onSuccess: ({ genres, languages, types, keywordIds, titles }) => {
        const opts = genres.length || languages.length || keywordIds.length || titles.length
          ? { genres, languages, types, keywords: keywordIds, titles, matchAll: true as const }
          : null;
        // Nothing understood: say so instead of serving an unrelated profile pick.
        if (!opts) return void toast("Couldn't match that. Try a genre, language or theme, like \"time travel\".");
        track({ type: 'chip', label: 'text' });
        setActiveChip(null);
        setTextOpts(opts);
        setMode('SMART');
        generate({ ...opts, mode: 'SMART' });
      },
    });
  };

  const act = (action: 'LIKED' | 'DISLIKED' | 'BLACKLISTED' | 'WATCHED' | 'SKIPPED') => {
    if (!pick || isRecording) return;
    setShowSeen(false);
    setStamp(`${pick.tmdbId}:${action}`);
    recordAction({
      tmdbId: pick.tmdbId,
      contentType: pick.contentType,
      action,
      title: pick.title,
      posterPath: pick.posterUrl ?? undefined,
      rating: pick.rating ?? undefined,
      releaseDate: pick.releaseDate,
      source: mode,
      genreIds: pick.genreIds,
      originalLanguage: pick.originalLanguage,
    });
    if (action !== 'LIKED') generate(textOpts ?? chipOpts(activeChip));
  };

  const play = () => {
    if (!pick) return;
    markAsWatching({ tmdbId: pick.tmdbId, contentType: pick.contentType, title: pick.title, posterUrl: pick.posterUrl ?? undefined });
    setShowStream(true);
  };

  const genreOptions = filters.contentType === 'ANIME' ? Object.values(ANIME_GENRES) : Object.values(GENRES);

  return (
    <section className="relative isolate min-h-dvh overflow-hidden lg:min-h-[calc(100dvh-6rem)]">
      {/* The room: the pick's backdrop under a warm scrim. */}
      <div className="absolute inset-0 -z-10 bg-background">
        <div className={cn('absolute inset-0 transition-opacity duration-150', isLoading && 'opacity-35')}>
          {prevBackdrop && prevBackdrop !== pick?.backdropUrl && (
            <Image key={prevBackdrop} src={prevBackdrop} alt="" fill unoptimized sizes="100vw" className="object-cover object-[70%_center]" />
          )}
          {pick?.backdropUrl && (
            <Image
              key={pick.tmdbId}
              src={pick.backdropUrl}
              alt=""
              fill
              priority
              unoptimized
              sizes="100vw"
              className="lights-up object-cover object-[70%_center]"
            />
          )}
          <div className="scrim absolute inset-0" />
        </div>
      </div>

      <div className="mx-auto grid max-w-330 gap-8 px-4 pb-10 pt-18 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16 lg:px-15 lg:pb-16 lg:pt-30">
        <div className="flex min-w-0 max-w-155 flex-col lg:block">
          <div className="order-2 mt-6 flex items-center justify-between gap-2 lg:order-0 lg:mt-0">
            <p className="text-sm text-muted-foreground">Tonight I want</p>
            <Button type="button" variant="quiet" size="sm" className="px-3" onClick={() => {
                if (!refineOpen && !filtersTouched.current && pick) setFilters((f) => ({ ...f, contentType: pick.contentType, language: pick.originalLanguage && LANGUAGE_NAME[pick.originalLanguage] ? pick.originalLanguage : f.language, genre: '' }));
                setRefineOpen((o) => !o);
              }} aria-expanded={refineOpen}>
              Refine
            </Button>
          </div>

          <MoodTextInput pending={moodText.isPending} onSubmit={pickFromText} />

          <div className="scrollbar-hide order-3 -mx-4 mt-2 flex [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] lg:[mask-image:none] gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0 lg:order-0 lg:flex-wrap" role="group" aria-label="Tonight I want">
            {chips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={(e) => pickFromChip(chip, e.currentTarget)}
                aria-pressed={activeChip === chip.id}
                data-working={activeChip === chip.id && isLoading}
                className={cn(
                  'h-11 shrink-0 cursor-pointer rounded-full sm:h-9 border px-4 text-sm transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] data-[working=true]:animate-lamp',
                  activeChip === chip.id
                    ? 'border-accent bg-accent font-medium text-accent-foreground'
                    : 'border-border text-foreground hover:bg-foreground/6'
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {refineOpen && (
            <div onChange={() => { filtersTouched.current = true; }} className="order-4 mt-5 grid gap-3 rounded-md border border-border p-4 transition-[opacity,translate] duration-200 starting:-translate-y-1 starting:opacity-0 sm:grid-cols-2 lg:order-0">
              <Select label="Type" value={filters.contentType} onChange={(v) => setFilters((f) => ({ ...f, contentType: v, genre: '', language: v === 'ANIME' ? 'ja' : f.language }))}>
                {CONTENT_TYPES.map((t) => (
                  <option key={t} value={t}>{t === 'MOVIE' ? 'Movie' : t === 'SERIES' ? 'Series' : 'Anime'}</option>
                ))}
              </Select>
              <Select label="Genre" value={filters.genre} onChange={(v) => setFilters((f) => ({ ...f, genre: v }))}>
                <option value="">Any</option>
                {genreOptions.map((g) => (
                  <option key={g.id} value={String(g.id)}>{g.name}</option>
                ))}
              </Select>
              <Select label="Language" value={filters.language} onChange={(v) => setFilters((f) => ({ ...f, language: v }))}>
                {Object.values(LANGUAGES).map((l) => (
                  <option key={l.code} value={l.code}>{l.name}</option>
                ))}
              </Select>
              <Select label="Rating" value={filters.rating} onChange={(v) => setFilters((f) => ({ ...f, rating: v as Filters['rating'] }))}>
                {Object.entries(RATING_TIERS).map(([k, t]) => (
                  <option key={k} value={k}>{t.label}</option>
                ))}
              </Select>
              <div className="flex items-center gap-2 sm:col-span-2">
                <Button type="button" variant="play" size="sm" aria-busy={isLoading && mode === 'FILTERED'} onClick={() => { setMode('FILTERED'); setTextOpts(null); setActiveChip(null); setRefineOpen(false); generate({ mode: 'FILTERED' }); }}>
                  Pick with these
                </Button>
                {mode === 'FILTERED' && (
                  <Button type="button" variant="quiet" size="sm" onClick={() => { setMode('SMART'); setTextOpts(null); setRefineOpen(false); generate({ mode: 'SMART' }); }}>
                    Back to my taste
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="order-1 lg:order-0 lg:mt-16">
            {error ? (
              <div className="max-w-130">
                <h1 className="font-display text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">Nothing landed.</h1>
                <p className="mt-4 text-lg text-muted-foreground">{error}</p>
                <div className="mt-6">
                  <Button variant="play" onClick={() => generate()}>Try again</Button>
                </div>
              </div>
            ) : isLoading && !pick ? (
              <PickSkeleton />
            ) : pick ? (
              <div className={cn('transition-opacity duration-150', isLoading && 'opacity-50')} aria-busy={isLoading}>
              <div key={pick.tmdbId} className="reel-swap-late">
                <h1 className={cn('font-display text-balance font-semibold tracking-[-0.02em]', pick.title.length > 22 ? 'text-[clamp(2rem,5.5vw,4.25rem)]' : 'text-[clamp(2.5rem,7vw,5.5rem)]', 'leading-[0.95]')}>
                  {pick.title}
                </h1>
                <p className="tabular mt-3 font-mono text-sm text-muted-foreground lg:mt-5">
                  {metaLine(pick)}
                  {pick.trailerUrl && (
                    <>
                      {' · '}
                      <button type="button" onClick={() => setShowTrailer(true)} className="-my-3 cursor-pointer py-3 underline decoration-border underline-offset-4 hover:text-foreground">
                        Trailer
                      </button>
                    </>
                  )}
                </p>
                <p className="mt-3 max-w-130 line-clamp-3 text-pretty text-base leading-relaxed text-foreground/85 sm:text-xl lg:mt-5" title={pick.overview || undefined}>
                  {pick.overview || pick.explanation?.description}
                </p>
                {pick.profileComplete === false && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    <Link href="/onboarding" className="underline underline-offset-4 hover:text-foreground">Set up your taste</Link> for picks that are yours, not everyone&apos;s.
                  </p>
                )}

                <div className="mt-6 flex flex-wrap gap-3 lg:mt-8">
                  <Button variant="play" className="w-40" onClick={play} disabled={isLoading}>Play</Button>
                  <Button variant="ghost" className="w-40" onClick={() => act('SKIPPED')} aria-busy={isLoading || isRecording}>Not tonight</Button>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3 lg:mt-6">
                  <Button variant="icon" className="size-11" aria-label={saved ? 'Remove from watchlist' : 'Save to watchlist'} data-on={saved} aria-busy={savePending}
                    onClick={() => toggleWatchlist({ tmdbId: pick.tmdbId, contentType: pick.contentType, title: pick.title, posterPath: pick.posterUrl ?? undefined, rating: pick.rating ?? undefined, releaseDate: pick.releaseDate }, saved)}>
                    {saved ? <BookmarkCheck className="size-4" strokeWidth={1.5} /> : <Bookmark className="size-4" strokeWidth={1.5} />}
                  </Button>
                  <Button variant="icon" className="size-11" aria-label="Like" aria-busy={isRecording} onClick={() => act('LIKED')}>
                    <ThumbsUp className={cn('size-4', stamp === `${pick.tmdbId}:LIKED` && 'animate-stamp')} strokeWidth={1.5} onAnimationEnd={() => setStamp(null)} />
                  </Button>
                  <Button variant="icon" className="size-11" aria-label="Dislike and skip" aria-busy={isRecording} onClick={() => act('DISLIKED')}>
                    <ThumbsDown className={cn('size-4', stamp === `${pick.tmdbId}:DISLIKED` && 'animate-stamp')} strokeWidth={1.5} onAnimationEnd={() => setStamp(null)} />
                  </Button>
                  <Button variant="icon" className="size-11" aria-label="Never show this again" aria-busy={isRecording} onClick={() => act('BLACKLISTED')}>
                    <Ban className={cn('size-4', stamp === `${pick.tmdbId}:BLACKLISTED` && 'animate-stamp')} strokeWidth={1.5} onAnimationEnd={() => setStamp(null)} />
                  </Button>
                  <Button variant="icon" className="size-11" aria-label="Already seen it" disabled={isRecording} onClick={() => setShowSeen(true)}>
                    <Eye className="size-4" strokeWidth={1.5} />
                  </Button>
                  {pick.watchProviders?.flatrate?.length ? (
                    <a href={pick.watchProviders.link} target="_blank" rel="noopener noreferrer" className="basis-full text-sm text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground sm:ml-2 sm:basis-auto">
                      Also on {pick.watchProviders.flatrate.slice(0, 2).map((p) => p.name).join(', ')}
                    </a>
                  ) : null}
                </div>
              </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className={cn('order-first mx-auto w-[min(34vw,140px)] transition-opacity duration-150 lg:order-0 lg:mx-0 lg:w-90 lg:pt-7.5', isLoading && pick && 'opacity-50')}>
          {pick?.posterUrl ? (
            <Poster
              key={pick.tmdbId}
              src={pick.posterUrl}
              alt={`${pick.title} poster`}
              sizes="(min-width: 1024px) 360px, 34vw"
              priority
              className="reel-swap w-full border-0 shadow-poster"
            />
          ) : (
            !error && <div className="aspect-2/3 w-full skeleton rounded-md" aria-hidden />
          )}
        </div>
      </div>


      <Dialog open={showTrailer} onOpenChange={setShowTrailer}>
        <DialogContent className="w-[95vw] max-w-4xl overflow-hidden border-0 bg-black p-0">
          <DialogTitle className="sr-only">{pick?.title} trailer</DialogTitle>
          <div className="aspect-video w-full">
            {showTrailer && pick?.trailerUrl && (
              <iframe src={`${pick.trailerUrl}?autoplay=1`} title={`${pick.title} trailer`} className="h-full w-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showSeen} onOpenChange={setShowSeen}>
        <DialogContent className="max-w-sm" onOpenAutoFocus={(e) => { e.preventDefault(); lovedRef.current?.focus(); }}>
          <DialogTitle className="font-display text-xl font-semibold">Seen it. How was it?</DialogTitle>
          <p className="text-sm text-muted-foreground">Your answer shapes what comes next.</p>
          <div className="mt-2 flex gap-3">
            <Button ref={lovedRef} variant="play" className="flex-1" onClick={() => { act('LIKED'); generate(textOpts ?? chipOpts(activeChip)); }}>Loved it</Button>
            <Button variant="ghost" className="flex-1" onClick={() => act('DISLIKED')}>Not for me</Button>
          </div>
          <button type="button" onClick={() => act('WATCHED')} className="mt-1 cursor-pointer text-sm text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground">
            Just mark as seen
          </button>
        </DialogContent>
      </Dialog>

      {showStream && pick && (
        <StreamPlayer tmdbId={pick.tmdbId} contentType={pick.contentType} title={pick.title} posterPath={pick.posterUrl} onClose={() => setShowStream(false)} />
      )}
    </section>
  );
}

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-10 rounded-sm border border-border bg-background px-3 text-foreground focus-visible:border-accent focus-visible:outline-none">
        {children}
      </select>
    </label>
  );
}

function PickSkeleton() {
  return (
    <div aria-live="polite" aria-label="Finding tonight's pick">
      <div className="h-[72px] w-[70%] skeleton rounded-md sm:h-[84px]" />
      <div className="mt-5 h-4 w-40 skeleton rounded-sm" />
      <div className="mt-6 h-5 w-[520px] max-w-full skeleton rounded-sm" />
      <div className="mt-2 h-5 w-[420px] max-w-full skeleton rounded-sm" />
      <div className="mt-8 flex gap-3">
        <div className="h-12 w-40 rounded-md bg-accent/30" />
        <div className="h-12 w-40 rounded-md border border-border" />
      </div>
    </div>
  );
}
