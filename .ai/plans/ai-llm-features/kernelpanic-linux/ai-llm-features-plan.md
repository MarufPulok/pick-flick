# AI / LLM Features Plan

## 1. Architecture

### 1.1 Overview

Add a free-tier LLM layer (Gemini → Groq → OpenRouter via the Vercel AI SDK) and use it where typed text or phrasing is the input. The recommendation engine, weights and exclusions stay as they are. The LLM only translates text into the ids the engine already accepts (genre ids, language codes, TMDB titles), or phrases a result. Every feature has a non-LLM fallback, so no keys or an exhausted quota degrades to today's behavior.

### 1.2 Goals

- Typed mood text ("cozy, like Paddington") drives a SMART pick through the existing request fields.
- Search finds titles from a description.
- Onboarding can be prefilled from one sentence.
- A pick's one-line reason reads naturally (optional polish, last).
- "Not for me" feedback can be narrowed to the genre the user disliked.
- Free quota is protected: per-feature daily caps, caching, LLM only on user-typed input or cached output.

### 1.3 Current Structure

```
src/
  infrastructure/external/bytez.client.ts   ← only LLM client; used by analyzeMood
  lib/mood-analysis.ts                      ← analyzeMood(recentTitles, recentGenres, timeContext); NOT free-text
  app/api/mood-analyze/route.ts             ← no UI caller; only importer of mood-analysis.ts
  lib/mood-chips.ts                         ← chips resolve to genre ids + languages
  components/dashboard/pick-screen.tsx      ← chips -> chipOpts -> recommendation request
  dtos/request/generate-recommendation.req.dto.ts  ← SMART accepts genres[], languages[], minRating, minYear, maxYear
  services/search.service.ts                ← SearchService.search(query, options)
  services/preference-weights.service.ts    ← updateWeights({ userId, action, genreIds, contentType, language })
  app/api/history/route.ts                  ← POST calls updateWeights
  app/api/profile/route.ts                  ← onboarding save (OnboardingReqSchema)
```

Findings:
- `analyzeMood` reads time and recent titles and returns a mood category. It does not parse typed text, so feature 1 needs a new function, not a swap of the Bytez call.
- `analyzeMood` is imported only by `/api/mood-analyze`, which nothing calls. Both are dead and are deleted in cleanup.
- SMART ignores `contentType` on the request (it uses the profile's content types). Mood text sets `genres` and `languages` only.
- The feed already returns `why` ("Because you watched {seed}" or genre · language), and the hero already carries `explanation`. Lane labels (feature 7) are done and dropped from this plan.

### 1.4 Target Structure

```
src/
  infrastructure/external/llm.client.ts        ← NEW askJson(): provider chain + per-key daily budget
  config/env.config.ts                         ← 3 optional keys; remove BYTEZ_API_KEY
  lib/mood-text.ts                             ← NEW parseMoodText(): LLM + keyword fallback
  lib/taste-text.ts                            ← NEW parseTasteText(): onboarding prefill
  services/llm-features.service.ts             ← NEW describeToTitles, whyThisPick, attributeFeedback
  app/api/mood-text/route.ts                   ← NEW POST
  app/api/profile/parse-text/route.ts          ← NEW POST (prefill only, never saves)
  app/api/why/route.ts                         ← NEW GET
  lib/cache.ts                                 ← add whyCache, titleLookupCache
  dtos/request/mood-text.req.dto.ts            ← NEW
  dtos/response/mood-text.res.dto.ts           ← NEW
  components/dashboard/mood-text-input.tsx     ← NEW
  components/onboarding/taste-text-step.tsx    ← NEW
  hooks/use-mood-text.ts, use-why.ts           ← NEW
  services/search.service.ts                   ← refactor: LLM fallback on weak results
  app/api/history/route.ts                     ← refactor: optional note -> narrowed genreIds
  [removed] infrastructure/external/bytez.client.ts, lib/mood-analysis.ts, app/api/mood-analyze/route.ts
```

### 1.5 Flow

```mermaid
sequenceDiagram
  PickScreen->>API: POST /api/mood-text { text }
  API->>LLM: askJson(prompt, MoodTextSchema)
  LLM-->>API: genres, languages (or null)
  API->>API: whitelist against GENRE_NAMES / LANGUAGE_NAMES
  API-->>PickScreen: { genres, languages, source: 'llm' | 'rules' }
  PickScreen->>API: POST /api/recommendation { mode: SMART, genres, languages }
```

```mermaid
flowchart LR
  A[askJson] --> B{daily budget left?}
  B -- no --> Z[return null]
  B -- yes --> C[Gemini]
  C -- fail/timeout --> D[Groq]
  D -- fail/timeout --> E[OpenRouter free]
  E -- fail/timeout --> Z
  Z --> F[caller uses rule-based fallback]
```

### 1.6 Components

#### 1.6.1 LLM client (foundation)

One entry point. No feature talks to a provider directly.

| Operation | Status | Notes |
|---|---|---|
| `askJson()` | new | AI SDK `generateObject`, Zod schema, per-provider timeout, returns `null` on total failure |
| per-key daily budget | new | in-memory counter keyed by feature; over limit returns `null` |
| provider chain | new | skips providers without a key |
| `bytez.client.ts` | refactor | deleted in cleanup |
| `analyzeMood()` + `/api/mood-analyze` | refactor | deleted with `mood-analysis.ts` (no callers) |

```ts
export async function askJson<T extends z.ZodTypeAny>(opts: {
  feature: string;            // budget key
  prompt: string;
  schema: T;
  dailyLimit: number;
  timeoutMs?: number;         // per provider, default 2500
}): Promise<z.infer<T> | null>
```

Models (checked against each provider's model list on 2026-12-12; re-check at implementation):

| Provider | Model |
|---|---|
| Gemini | `gemini-flash-latest` (tested, 200) |
| Groq | `openai/gpt-oss-20b` (`llama-3.1-8b-instant` is no longer listed) |
| OpenRouter | `google/gemma-4-31b-it:free` |

**Stays unchanged:** the SMART pipeline and chips.

#### 1.6.2 Mood text box (feature 1)

Typed text becomes `genres` and `languages` on a normal SMART request. Does not change the engine.

| Operation | Status | Notes |
|---|---|---|
| `parseMoodText()` | new | LLM output whitelisted to ids in `GENRE_NAMES` / `LANGUAGE_NAMES`; unknown ids dropped |
| keyword fallback | new | substring match on genre/language names and a small synonym list |
| `POST /api/mood-text` | new | requires session; 200-char max; per-user rate limit |
| `MoodTextInput` | new | above the chips; result flows through the same path as `chipOpts` |

```ts
export const MoodTextReqSchema = z.object({ text: z.string().trim().min(2).max(200) });
export const MoodTextResSchema = z.object({
  genres: z.array(z.string()),
  languages: z.array(z.string().min(2).max(5)),
  source: z.enum(['llm', 'rules']),
});
export async function parseMoodText(text: string): Promise<z.infer<typeof MoodTextResSchema>>
```

**Stays unchanged:** `GenerateRecommendationReqSchema`, SMART pipeline, chips.

#### 1.6.3 Search by description (feature 3)

LLM runs only when TMDB returns fewer than 3 results for a query of 3+ words.

| Operation | Status | Notes |
|---|---|---|
| `describeToTitles()` | new | returns up to 5 candidate titles; each is resolved through TMDB search, so a hallucinated title resolves to nothing |
| `SearchService.search()` | refactor | weak-result fallback, merge and dedupe, cached in `titleLookupCache` |

```ts
export async function describeToTitles(description: string): Promise<string[]>
```

**Stays unchanged:** `/api/search` contract, `SearchResultItem`.
Note: the route is public, so the global daily cap in `askJson` is the only protection against anonymous use of the quota.

#### 1.6.4 Onboarding from text (feature 4)

Prefill only. Never saves; the user edits and confirms through the existing steps.

| Operation | Status | Notes |
|---|---|---|
| `parseTasteText()` | new | output whitelisted; fewer than 3 genres is allowed here, the existing step enforces the minimum |
| `POST /api/profile/parse-text` | new | session required |
| `TasteTextStep` | new | first onboarding step, skippable |

```ts
export const TasteTextResSchema = z.object({
  contentTypes: z.array(ContentTypeSchema),
  genres: z.array(z.string()),
  languages: z.array(z.string()),
});
```

**Stays unchanged:** `OnboardingReqSchema`, `POST /api/profile`. Anime tags are not part of that schema and are out of scope.

#### 1.6.5 "Why this pick" (feature 2, optional, last)

The hero already shows a deterministic `explanation`. The LLM only rephrases it with the title's overview. Ship it only if the existing line reads flat. Loaded after the pick renders, so it never blocks a pick.

| Operation | Status | Notes |
|---|---|---|
| `whyThisPick()` | new | prompt gets the title, its genres and overview, the seed title name when present, and the user's top genre/language names. No raw history. |
| `GET /api/why?id&type` | new | cached per user and title in `whyCache`; per-user daily cap |
| non-LLM line | keep | the existing `explanation` is shown when the call returns null |

```ts
export async function whyThisPick(p: { userId: string; tmdbId: number; contentType: ContentType }): Promise<{ line: string; source: 'llm' | 'rules' }>
```

#### 1.6.6 Seen-it feedback attribution (feature 5)

Narrows which genres get the penalty or boost. The note is not stored.

| Operation | Status | Notes |
|---|---|---|
| `attributeFeedback()` | new | input: note + the title's genre ids; output: subset of those ids |
| history request DTO | refactor | optional `note` (max 200) |
| `POST /api/history` | refactor | on a note, narrow `genreIds` before `updateWeights`; on null, use all genres as today |
| seen-it modal | refactor | optional one-line input |

Why only genre narrowing: the weights model only has genre, language and content type keys. Notes like "too slow" have no key to land on, so they are ignored beyond the sentiment the buttons already give.

**Stays unchanged:** `DELTA` values, decay, empirical blend.

#### Deferred: taste summary (feature 6)

No surface exists (no profile page). Not part of this plan; revisit when a profile or stats page exists.

### 1.7 Dependencies & Env

New packages: `ai`, `@ai-sdk/google`, `@ai-sdk/groq`, `@openrouter/ai-sdk-provider`.

| Variable | Purpose |
|---|---|
| `GOOGLE_GENERATIVE_AI_API_KEY` | Gemini (first in chain) |
| `GROQ_API_KEY` | Groq fallback |
| `OPENROUTER_API_KEY` | OpenRouter free-model fallback |
| `BYTEZ_API_KEY` | removed in cleanup |

All three go through `serverEnv` in `env.config.ts` and are passed to the providers explicitly (`createGoogleGenerativeAI({ apiKey })`). Each is optional. With none set, every feature uses its fallback.

Privacy: free tiers may train on prompts. Prompts carry typed text, title metadata and aggregate genre names only. No emails, user ids or watch history.

---

## 2. Instructions for AI

### 2.1 Phases

#### 2.1.1 Phase 1: Foundation

- Install packages; add the three keys to `serverEnv`.
- Write `llm.client.ts` (`askJson`, chain, budget).
- Pin the model IDs from section 1.6.1 as constants.
- Check Gemini JSON mode on one real prompt before building on it.

#### 2.1.2 Phase 2: Mood text box

- DTOs, `parseMoodText`, route, hook, `MoodTextInput` on the pick screen.

#### 2.1.3 Phase 3: Search by description

- `describeToTitles`, fallback inside `SearchService.search`, cache.

#### 2.1.4 Phase 4: Onboarding from text

- `parseTasteText`, route, `TasteTextStep` as an optional first step.

#### 2.1.5 Phase 5: Feedback attribution

- Optional `note` in the history DTO, `attributeFeedback`, modal input.

#### 2.1.6 Phase 6: Why this pick (optional)

- Only if the existing `explanation` reads flat after phases 1-6 are live.
- `whyThisPick`, route, cache, hook; existing `explanation` is the fallback.

#### 2.1.7 Final Phase: Cleanup

- Delete `bytez.client.ts`; remove its export from `infrastructure/external/index.ts`.
- Delete `lib/mood-analysis.ts` and `app/api/mood-analyze/route.ts` (and its Swagger annotations); then delete `lib/time-recommendation.config.ts` only if nothing else imports it (grep first).
- Remove `BYTEZ_API_KEY` from `env.config.ts` and `.env`.
- Update the CLAUDE.md env list and architecture notes (LLM layer, new caches).
- Run `npm run lint` and `npm run build`.

### 2.2 Decisions (resolved)

- `/api/mood-analyze`: delete (no callers).
- Taste summary: deferred (no surface).
- Feed lane labels: dropped (already exist).
- Daily caps: mood text 300, search 200, why 300, onboarding parse 100, feedback 100.
- Open at implementation: re-check model IDs; confirm Gemini JSON mode on one real prompt.

### 2.3 Acceptance Criteria

- [ ] With all keys unset, every feature falls back and the app behaves as before.
- [ ] Mood text "something cozy and Korean" produces a SMART pick with Korean language and cozy genres.
- [ ] LLM output containing an unknown genre id never reaches the request.
- [ ] Gemini failing moves to Groq, then OpenRouter, then the fallback, within about 8 seconds.
- [ ] A hallucinated title in search resolves to nothing and is not shown.
- [ ] Onboarding prefill never writes to the database until the user confirms.
- [ ] Exceeding a feature's daily cap returns the fallback, not an error.
