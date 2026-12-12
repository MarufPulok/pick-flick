# Live QA Fixes Plan

## 1. Architecture

### 1.1 Overview

Fixes for the 9 issues found in the live QA pass of 2026-12-12 (browser-use, 1920px desktop and 390px mobile). All client-side layout and accessibility, except 5 (search latency), which may touch `SearchService`. No API, DTO or model changes.

### 1.2 Goals

| # | Issue | Done when |
|---|-------|-----------|
| 1 | Search result actions overflow the card on mobile; page wider than viewport | `/search` with results: `scrollWidth === innerWidth` at 390px, actions inside their card |
| 2 | History pagination 409px wide at 390px | `/history` at 390px: no horizontal overflow |
| 3 | Fixed header transparent over content on scroll | Header legible over posters/titles at any scroll position |
| 4 | Seen-it dialog autofocuses the note input (mobile keyboard covers buttons) | Opening the dialog focuses no text field |
| 5 | Search by description takes ~10s with only `aria-busy` feedback | Visible "Searching by description…" state; server time measured, slowest step addressed |
| 6 | Search input has no accessible name; `/search` has no `<h1>` | AX tree: textbox named; one `h1` on the page |
| 7 | Search type filter shows nothing selected; duplicate filter on Trending rail | One filter row with a visible selected state |
| 8 | Tap targets under 44px on mobile | Primary touch targets ≥ 44×44 at 390px (nav, chips, actions, remove, submit, Trailer) |
| 9 | Mobile polish: truncated placeholder, chip row has no scroll cue, "Trending today" wraps, Refine defaults to Movie/English | Each sub-item per 1.6.9 |

### 1.3 Current Structure

```
src/
  components/
    layout/global-nav.tsx              ← header: fixed, bg-linear-to-b from-background/85 to-transparent
    search/search-result-card.tsx      ← actions row: flex gap-1, three h-8 buttons with text labels
    search/search-bar.tsx              ← <input> without aria-label
    dashboard/pick-screen.tsx          ← Seen-it Dialog (line ~408), chips row, Trailer button, Refine filters state
    dashboard/mood-text-input.tsx      ← placeholder, submit button size-9
    dashboard/trending-section.tsx     ← heading + tablist in one flex row
    dashboard/continue-watching-section.tsx ← remove button 28px
  app/
    search/page.tsx                    ← type filter (multi-toggle, empty = all), no h1
    history/page.tsx                   ← pagination row (Previous, 1–5, …, N, Next)
  services/search.service.ts           ← TMDB search → describeToTitles → parallel TMDB lookups
```

### 1.4 Target Structure

Same files. No new files, except an optional `useScrolled` inline in `global-nav.tsx` (not a new hook file).

### 1.6 Components

#### 1.6.1 Search result card (issue 1, part of 8)

| Operation | Status | Change |
|-----------|--------|--------|
| Card root | refactor | `min-w-0` on the grid item, so the actions row cannot widen the `grid-cols-2` track |
| Actions row | refactor | Below `sm`: icon-only buttons (`aria-label` "Play {title}", "Add {title} to watchlist", "Mark {title} as seen"), label text `sr-only`; `sm`+: current labelled buttons |
| Button size | refactor | `h-11` under `[@media(hover:none)]`, `h-8` otherwise |

Stays unchanged: hover-reveal on desktop, person card, watchlist/seen handlers.

#### 1.6.2 History pagination (issue 2)

| Operation | Status | Change |
|-----------|--------|--------|
| Pagination row | refactor | Below `sm`: Previous / "Page X of N" / Next only; numbered buttons `hidden sm:flex` |
| Row | refactor | `flex-wrap` as a guard |

Stays unchanged: page state, page size, export buttons.

#### 1.6.3 Global header (issue 3, part of 8)

| Operation | Status | Change |
|-----------|--------|--------|
| Header background | refactor | Keep the gradient at `scrollY === 0` (hero backdrop still reads); past 8px switch to `bg-background/85 backdrop-blur-md border-b border-border` via a `data-scrolled` attribute set from a passive scroll listener |
| Nav links | refactor | `inline-flex h-11 items-center` (hit area 44px, visual unchanged) |
| Account trigger | refactor | Wrap the 32px avatar in a 44px hit area |
| Mobile spacing | refactor | `gap-3` below `sm` so four items plus avatar fit 320px |

Stays unchanged: links, dropdown, hidden on `/watch` and `/admin`.

#### 1.6.4 Seen-it dialog (issue 4)

| Operation | Status | Change |
|-----------|--------|--------|
| `DialogContent` | refactor | `onOpenAutoFocus={(e) => { e.preventDefault(); lovedRef.current?.focus(); }}`: focus lands on "Loved it", note stays optional |

Stays unchanged: note field, actions, `act()` flow.

#### 1.6.5 Search by description latency (issue 5)

| Operation | Status | Change |
|-----------|--------|--------|
| Server timing | new | `logger.info` with ms per step (TMDB search, `describeToTitles`, lookups) in `SearchService.search`, read from Vercel logs before changing anything else |
| Client state | new | `search/page.tsx`: when the query has 3+ words and the fetch runs past 1.2s, show "Searching by description…" under the input (`aria-live="polite"`) |
| Server path | refactor, conditional | Only if timing shows the sequential TMDB-then-LLM wait dominates: start `describeToTitles` alongside the first TMDB search for 3+ word queries, discard if TMDB returns ≥ 3. Costs budget on queries that would not need it; decide after measuring |

Stays unchanged: exact-title whitelist, per-user budget, caching only real answers.

#### 1.6.6 Search accessibility (issue 6)

| Operation | Status | Change |
|-----------|--------|--------|
| `SearchBar` input | refactor | `aria-label={placeholder}` prop default, overridable |
| `/search` page | new | `<h1 className="sr-only">Search</h1>` |

#### 1.6.7 Search type filter (issue 7)

| Operation | Status | Change |
|-----------|--------|--------|
| Filter row | refactor | Add an "All" segment, pressed when `filterTypes` is empty; selecting a type clears All |
| Filter visibility | refactor | Hide the type filter while the query is empty (the Trending rail below has its own type tabs, so empty state shows one filter only) |

Stays unchanged: filter semantics (empty = all), Trending tabs.

#### 1.6.8 Tap targets (issue 8, remainder)

| Element | Now | Change |
|---------|-----|--------|
| Mood chips | 36px | `h-11` below `sm`, `h-9` at `sm`+ |
| Mood submit | 36px | `size-11` hit area below `sm` (input stays `h-12`) |
| Pick action icons | 40px | `size-11` |
| Trailer | 20px | `-my-3 py-3` (hit area 44px, text unchanged) |
| Continue-watching remove | 28px | 44px hit area via padding, icon unchanged |

#### 1.6.9 Mobile polish (issue 9)

| Sub-item | Status | Change |
|----------|--------|--------|
| Placeholder truncated | refactor | Shorter placeholder: "Or say it: cozy, Korean, funny" |
| Chip row scroll cue | refactor | Right-edge `mask-image` fade on the chip row below `lg` |
| "Trending today" wraps | refactor | `whitespace-nowrap` heading; header row `flex-wrap` so tabs drop under it at 390px |
| Refine defaults Movie/English | refactor, pending decision | Seed `filters` from the current pick (`contentType`, `originalLanguage`) when Refine opens and the user has not touched it. See 2.2 |
| Mood input below the pick on mobile | pending decision | See 2.2 |

## 2. Instructions for AI

### 2.1 Phases

#### 2.1.1 Phase 1: Layout breaks (1, 2, 3)
- 1.6.1, 1.6.2, 1.6.3.
- Verify at 390px with browser-use: `document.documentElement.scrollWidth === innerWidth` on `/search` (with results), `/history`, `/dashboard`; screenshot header over the scrolled rails.

#### 2.1.2 Phase 2: Interaction and a11y (4, 6, 7, 8)
- 1.6.4, 1.6.6, 1.6.7, 1.6.8.
- Verify: open Seen-it, `document.activeElement` is "Loved it"; AX tree has a named search textbox and one `h1`; tap-target audit script shows no primary control under 44px at 390px.

#### 2.1.3 Phase 3: Search latency (5)
- Add timing logs, deploy, run 3 description queries, read Vercel logs.
- Add the client "Searching by description…" state.
- Parallel LLM start only if logs justify it (1.6.5).

#### 2.1.4 Phase 4: Mobile polish (9)
- 1.6.9 items not pending a decision.

#### 2.1.5 Final Phase: Cleanup
- Remove the timing logs from Phase 3 if they are noisy (keep one line per description search).
- `npm run build`, `npx tsc --noEmit`, lint on touched files.
- Re-run the live QA audit at 390px and 1920px; update CLAUDE.md only if behaviour documented there changed (search filter, header).

Suggested split (agent team, separate files): worker A: search (`search-result-card.tsx`, `search-bar.tsx`, `search/page.tsx`, `search.service.ts`); worker B: dashboard (`pick-screen.tsx`, `mood-text-input.tsx`, `trending-section.tsx`, `continue-watching-section.tsx`); worker C: `global-nav.tsx`, `history/page.tsx`.

### 2.2 Before Implementing

| Question | Recommendation |
|----------|----------------|
| Refine defaults: seed from the current pick, or from the taste profile? | From the current pick: Refine reads as "more like this, but…" |
| Mood input on mobile sits below the pick | Keep: the pick is the product (PRODUCT.md). Skip unless you want the input above the hero on mobile |
| Search latency: parallel LLM start costs budget on queries TMDB alone would answer | Measure first; client hint alone may be enough |

### 2.3 Acceptance Criteria

- No horizontal overflow at 390px on `/dashboard`, `/search` (with results), `/history`, `/watchlist`, `/onboarding`.
- Header text legible over content at every scroll position.
- Seen-it opens without a text field focused.
- Search textbox has an accessible name; `/search` has one `h1`.
- One type filter visible on `/search` at a time, with a pressed state.
- Primary touch targets ≥ 44px at 390px.
- Build passes; desktop layout unchanged apart from the header background on scroll.
