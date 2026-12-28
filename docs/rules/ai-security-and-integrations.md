# AI, security and external integrations

> Moved verbatim from `CLAUDE.md` on 2026-10-05, when it was cut from 121 KB to the short form (release train, Phase 4). `CLAUDE.md` keeps each rule as one line pointing here; **this file keeps the reasons and the incidents behind them**, which is what makes a rule hold. Some passages describe the retired seven-agent process (lanes, batons, the backlog file) — where they do, the rule they carry still stands and the mechanism around it is history.

## Live AI calls in testing: one key, one balance

Every Gemini key we hold — production on Railway and every agent's machine — draws on **one prepaid
Google balance**, and when it reaches $0 Google stops every key at once. On 2026-10-11 agents testing
the Coach on `pnpm dev` against real Gemini ([#2793](https://github.com/nekodas-neko/TrainingAi_Open/pull/2793),
[#2796](https://github.com/nekodas-neko/TrainingAi_Open/pull/2796)) made **about 460
`gemini-3.6-flash` requests and about 3.8M input tokens**. That emptied the balance, and every AI
feature in the live app failed ([#2815](https://github.com/nekodas-neko/TrainingAi_Open/issues/2815),
[#2814](https://github.com/nekodas-neko/TrainingAi_Open/issues/2814)). The owner chose to keep the one
key and make testing safer instead ([#2816](https://github.com/nekodas-neko/TrainingAi_Open/issues/2816)).

- **Logic is tested with mocks.** A route's handling of a model reply — parsing, tool wiring, error
  paths, what reaches the DB — never needs the real model. Mock `ai` or `@/lib/ai/instrument` as the
  existing route tests do.
- **Real Gemini only to measure model behaviour** — whether a prompt change moves what the model
  does — and then with the fewest runs that answer the question. Decide the number before starting.
- **Every PR that made live calls says roughly how many** under "How it was tested", and "none" when
  it made none.
- **The dev cap enforces it.** `lib/ai/dev-call-budget.ts` refuses a live request once a machine has
  made **100 in a rolling 24 hours** (`DevAiBudgetError`, before anything is sent). It counts model
  *requests*: a retry is one, and **one Coach turn is up to 7** (`COACH_LOOP_STEPS`, one more than
  `COACH_MAX_STEPS`), so the default is roughly 14 Coach turns a day. It is on for `pnpm dev`, plain node scripts and `RUN_LIVE_AI_TESTS=1`
  runs; off in production (`NODE_ENV=production`, or any Railway environment variable) and in the
  ordinary test suite. It covers every call through `lib/ai/instrument.ts` and the direct
  `@google/genai` calls in `lib/exercise-image-gen.ts`.
- **Raising `AI_DEV_DAILY_CALL_LIMIT` needs the owner's say-so**, asked as a `type: question` issue
  stating how many requests and why. It is the owner's money and every user's AI.
- **`AI_DEV_DAILY_CALL_LIMIT=0` gives a mocks-only session**: any code path that would call Gemini
  fails fast with `DevAiBudgetError` instead.
- **The whole-day meal measurement (#5065, the owner's yes on #5081: at most 6 requests, once).** A second block
  in the same live file, opened by `LIVE_AI_APPROVED_BY_ISSUE=5081` in place of 4505, with the same other
  conditions. It runs the whole-day plan `LIVE_AI_MEAL_RUNS` times (default: the ceiling) under `LIVE_AI_CEILING`,
  which must be 1 to 6, and writes each meal's targets, results and fats to a report file (`meal-day-measure.ts`).
  A meal's top-up counts against the ceiling, so a side can hold fewer plans than asked; a plan cut by it says so.
- **The one-off measurement driver (#4504, run only on the owner's yes on #4505).**
  `lib/ai/__tests__/live-measurement.live.test.ts` posts the twelve cases to the real routes in-process, in one
  file and one fixed order, against a **local scratch database** seeded with a made-up account (`live-seed.ts`).
  It refuses `trainingai_dev` (any case, slash or `?dbname=` form), a database named `railway`, any host that
  is not this machine, and any database with a second user; the user count is a bare query made before any
  migration runs. Full command (nothing else opens it):
  `DATABASE_URL=<local scratch db> RUN_LIVE_AI_TESTS=1 LIVE_AI_APPROVED_BY_ISSUE=4505 AI_DEV_DAILY_CALL_LIMIT=50
  GOOGLE_GENERATIVE_AI_API_KEY=… npx vitest run lib/ai/__tests__/live-measurement.live.test.ts`.
  It also needs: no Railway variable and `NODE_ENV` not production, the cap's store empty, and the harness's
  own count file absent (below). Anything missing skips every case with one line and builds nothing.
  - **The ceiling is held at the wire, not by arithmetic.** `live-wire.ts` wraps `fetch` before any route is
    imported and counts every *attempt* to any host but this machine (a refused connection and every SDK retry count).
    At 49 it throws before sending and latches: nothing more leaves. It does not read the cap store,
    `NODE_ENV` or any Railway variable. The count is in memory and in the harness's own file
    (`LIVE_AI_COUNT_FILE`, default `trainingai-live-ai-wire-count.json` in the temp folder), written and read back
    before the first request. **"Once" means once:** a file from a finished or part-finished run closes the gate.
    To run again on purpose, delete that file (`rm "${TMPDIR:-/tmp}/trainingai-live-ai-wire-count.json"`) and
    wait out or clear the cap's store. The dev cap at 50 is a second fuse beside it.
  - **Order, and why later cases may not run.** One case of each feature first (`scan-text`, `coach-chart`,
    `meal-plan-day`, `program-build`, `exercise-new`), then second cases. The worst cases add up to far more
    than 49: a Coach turn is up to 21 (7 steps × the first try and 2 SDK retries each), a meal plan 8, a
    re-rolled meal 4, the rest 2. Before each case the harness skips it if the requests used plus its worst
    could pass 49 (a cheaper later case may still run); the wire stop is what guarantees the ceiling.
  - **Stops.** A feature stops at Google's first non-rate-limit 4xx, or at a rate limit that fails a case. A
    billing refusal (`lib/ai/provider-paused.ts`) stops the whole run.
  - **Output is counts only**, on failure too: accepted, status, attempts, Google's statuses, tools by name,
    chart outcome, steps, tokens, time, and how many log lines were withheld. The routes' own error logs (which
    carry Google's message text) are silenced during a case. Never reply text, never a figure from the seed.
  - **Cost.** At most 49 requests. The expected run is about 25 requests and 250,000 input tokens; the worst
    is about 600,000 tokens (#4505). The price per request is not known here and is not estimated.
  - `RECORD_AI_FIXTURES=1` keeps each *response* in a **temp folder outside the source tree** (the source-write
    guard refuses any write under `lib/`, and is not bypassed). The folder's path is printed once at the start
    (`trainingai-live-fixtures-<pid>-<time>` under the temp folder). **A person reviews those files and copies
    them into `lib/ai/__fixtures__/live/` by hand**; nothing lands there by itself. A body is refused if it holds
    the seed email, a uuid not in the seed, a key shape (`AIza…`, `AQ.…`, `sk-…`, a bearer token) or the exact
    value of `GOOGLE_GENERATIVE_AI_API_KEY`; a CI test scans `lib/ai/__fixtures__/live/` with the same patterns.
    A recorder that fails never aborts a paid run: the line says `fixture=error:<category>` (never the message)
    and the run carries on. CI runs the same cases against the fake Gemini (`live-cases-fake-model.test.ts`)
    and makes no call.
  - **The wire counts every non-loopback host.** It does not name the model's host: any `fetch` attempt to a
    host other than `localhost`, `127.0.0.1` or `::1` counts (a trailing dot, user-info, a regional or
    `aiplatform` host, a bare IP, `http`, a `URL` or `Request` object included), and all are refused at 49.
  - **A billing refusal in the middle of a Coach turn** latches the wire at once, so the SDK's own retries of
    that turn send nothing more. Google refuses those requests anyway, so they cost nothing.
  - **Once-only is a file in the temp folder, and the temp folder can be cleared.** `LIVE_AI_COUNT_FILE`, a
    different `TMPDIR`, a temp clean-up or a reboot all reset it. The owner's yes on #4505 covers **one** run:
    a reset is a second approval, not a convenience.
  - **The scratch database keeps Google's error text.** `error_events` there holds the message of every failed
    case. Drop the scratch database after the run and never copy it anywhere.

---

## The account's daily limit (#4631)

At most **400 model requests a day for one account**, and one alert to the owner at **200**.
`lib/ai/daily-limit.ts`, called where a request leaves (`withAiLogging`, `loggedStreamText`, the image
tool), so a route cannot forget it; `userId` is required on `AiCallMeta`. The owner chose the numbers on
#4631. No single heaviest day is recorded anywhere; the nearest figures are averages of about 4 to 11
calls a day (121 calls in 30 days; 255 calls in 24 days, both in `docs/overview/`).

- A request is counted before it is sent, retries and Coach steps included. One the provider answered
  with an HTTP error, or that never connected, is given back, pictures included
  (`isUnbilledAiFailure` is the one rule).
- The day is the account's local day. The account sets that zone, so a second count runs on the UTC
  date (#5034), capped at **800**: one UTC day covers parts of two local days, so someone who never
  changes zone can honestly make 2 × 400 inside it and still meets the 400 first. A request given
  back is given back to both. The alert stays on the local day.
- The count is in `rate_limits`. When it cannot be read, each server process counts on its own and still
  stops at 400. Those requests are added later only when the failed write certainly did not happen; a
  slow one is waited for. When it cannot be known (the connection dropped under the statement) they are
  left out, so the count errs low and nobody is refused early.
- At the limit a route answers `503 {code:'ai_paused'}` with the limit's own sentence; a workout plan
  falls back to the program as written.
- The alert is an `error_events` row under the owner, message starting `ai_daily_calls_high`. If the
  row cannot be stored, the account's next call that day tries again.

---

## One set of rules for every AI call (#3752)

- **Settings live in one table.** `AI_SECTIONS` in `lib/ai/instrument.ts`, keyed by section name:
  model, thinking level, SDK retries, time limit. A route names its `section:` and passes none of
  them: the wrapper (`loggedGenerateObject`, `loggedGenerateText`, `loggedStreamText`) hands the call
  its settings, and a route spreads them into the SDK options. A new AI call adds a row, not a
  `maxRetries: 0`. There is **no temperature**: Google's guidance for these models is to leave it at
  the default and newer ones ignore it, so a repeatable answer has to come from code deciding more.
- **The model's confidence is not asked for.** The workout plan prompt used to ask for one and the
  code threw it away in favour of `computeConfidence`. It is gone from the prompt and
  `PrescriptionSchema`; an older answer that still carries the key parses and the key is dropped.
- **A custom rule holds the line.** `node scripts/check-ai-call-sites.js` (a Custom Rules step, so
  `pnpm check:rules`): `generateObject`, `generateText` and `streamText` are called only inside a
  logged wrapper whose `section:` is a literal key of the table (also under an alias or a namespace
  import, and `streamObject`, `embed`, `embedMany`, `ToolLoopAgent`); no SDK call carries its own
  `model`, `maxRetries` or `providerOptions`; `@google/genai` (any subpath) is imported only by
  `lib/exercise-image-gen.ts`; and `mobile/src` imports only the client chat plumbing from `ai`. The
  script's header lists what it still cannot catch.
- **The image tool logs.** `lib/exercise-image-gen.ts` spends from the same key and writes one
  `ai_call_log` row per model request under section `exercise-image` (success, a reply with no image,
  or a throw). Its rows are given no user, so `user_id` is empty there (the daily limit does count them,
  against the admin who asked). That makes those rows
  invisible to the read-only views (`claude_ro.ai_call_log` keeps only the owner's rows, matched on
  `user_id`); the admin AI-usage queries (`getAiCallUsageSummary`, no user filter) do show them.

### One food reference for the AI food routes (#3749)

- **The model names the food and its weight; code supplies the per-100 g numbers when it knows
  them.** The scan, both meal-plan generators and the top-up share `ModelIngredientSchema` and pass
  the reply through `resolveModelIngredients`: the user's own barcode-sourced saved food, then the
  bundled USDA FoodData Central table, else the model's figure marked `estimated`. Exact folded
  name only, never a near match. Map: [`docs/module-map.md`](../module-map.md).
- **The table is generated, never typed.** `scripts/build-food-reference.mjs` reads the SR Legacy
  download and writes `fdc-sr-legacy.ts`; every row carries its `fdcId`. Do not add a number by
  hand: a made-up reference is worse than the model's guess, because the app shows it as fact.
- **A food whose numbers depend on its state has no bare name**, in the table or from a saved
  barcode food: `STATE_DEPENDENT_FOOD_KEYS` (`food-reference/state-dependent.ts`) is the one list,
  and a test over the generated table fails when a bare name is pinned to one state of a food the
  table holds in several.
- **The scan's confidence badge is code's, by calories**: high when every ingredient matched, medium
  when the matched ones carry at least half of the meal's calories, low otherwise or when
  `sanitiseNutrition` corrected the totals (`matchConfidence`). The model is not asked for it.
- **A top-up tries arithmetic first** (`planStapleTopUp`), and calls the model only when no staple of
  the meal's style, clear of every recorded restriction, can close the gap in at most two additions
  of 15 g or more without pushing calories or a macro over target.

### What the person sees when the model is down

Checked against the code on 2026-11-21. "Paused" means Google refused on billing
(`aiPausedResponse`, a 503 `ai_paused` with a fixed message); any other failure is the route's own
error.

| Feature | When the model is down today | What it should offer instead (not built) |
|---|---|---|
| Workout plan (`prescription`) | The program as written, from rules, with its own reasoning line (a deload week as the program runs it, or the program's own sets). An error only when no exercise in the session has a progression style: there are no numbers to fall back to, so the route returns a 502 "AI generation failed". | Where the session has no progression styles, show its plain exercise list instead of the error. |
| Workout recap | No model is involved: the route answers from the session's numbers (#3748), the same text every time. | Nothing to add. |
| Coach (`coach`) | When the refusal is billing: the fixed "paused" sentence. Any other failure: a generic error line (`An error occurred.` in the stream, or a 500 `Coach failed`). | Say plainly it could not be reached, and link the screens that answer without it (today's plan, the log). |
| Food scan (`nutrition-scan`) | An error: 502 "AI service unavailable. Please try again." (or paused). | Offer food **search** and **barcode** on the same screen, with the photo kept so it can be retried. |
| Meal plan (`meal-plan-generate`) | An error (502, or paused), **except** slots the library fills and a plan that needs nothing from the model, which come back without one. Rerolling or rewriting one meal (`meal-plan-generate-meal`, `meal-plan-edit-meal`) is an error. | Fill every slot from the saved-meal library and offer the last plan again; say which slots could not be filled. |
| Meal top-up (`meal-plan-top-up`) | The meal as scaled, with its gap shown. Never an error: the route swallows any failure of the call, a billing refusal included, and says nothing. | Nothing to add. |
| Program builder (`generate-program`) and builder chat (`builder-chat`) | An error (502/500, or paused). | Offer to start from a saved program or a blank one in the program editor, and keep what the person typed. |
| New exercise (`exercises-generate`) | A name the library already holds is answered from the library with no model call (#3751). Any other name is an error (500, or paused). | Offer the manual add form (name, muscles, equipment) and the library search. |

The issue listed the recap as "the facts joined into a line" and the coach as "a paused message";
both were corrected above: the recap no longer calls a model, and the coach shows the paused message
only for a billing refusal.

---

## AI & Security Defaults

- Every LLM call returning structured data uses `generateObject`/a response schema — never `JSON.parse` of free text. Keep it that way: prose-only `generateText` routes must never grow a `JSON.parse` of model text, and every `generateText`/`streamText` call is wrapped in try-catch returning a JSON error (`health-insight` and `weekly-digest` once shipped without). Deterministic math lives in code: no LLM self-reported number (confidence, totals) may gate an automatic action **or be shown to the user as fact** — a model handed a score of 80 called it *"perfect"* twice (Q-292), which gates nothing and is read as true. Prose routes import `PROSE_GUARDS` (`lib/ai/prompt-guards.ts`): quote the given numbers, no superlatives, metric units only, and no diagnosis — describe a deviation, never name a condition or suggest infection (#2421, TN-46).
- Security checks fail **closed**: a missing signature header, missing signing key, or oversized/mistyped input is a rejection, not a skip (the Oura webhook once skipped verification when the header was absent).
- **Write-path ownership discipline (this bug class recurred across 3 domains — 2026-07-06 review):**
  (a) after a user-scoped UPDATE whose row id came from the client, **check the affected-row count** before any dependent child write — a 0-row match followed by an unscoped `DELETE … WHERE parent_id = id` + re-insert is a cross-user wipe (the `saveProgressionStyle`/`updateSavedMeal` class);
  (b) **never pass a raw request body into Drizzle `.set()`** — `userId`/`deletedAt`/`createdAt` are settable column keys and the TypeScript `Omit<>` is compile-time only; Zod-whitelist every PATCH/PUT body at creation (`updateInjury` is the reference);
  (c) **client-supplied row ids in upserts must be ownership-verified even when the table has no `user_id` column** — pre-check via a join to the owning table (exercise/set logs → `workout_sessions`), exactly as `ensureWorkoutSession` does for session ids.
- **Webhooks verify signatures before any DB lookup keyed on unverified payload fields.** The lookup itself (e.g. a per-user signing key) can't always be avoided, but the *response* must not diverge before verification completes — branching to a different status code for "user not found" vs "bad signature" is an enumeration oracle. Look the user up, but let verification (which already fails closed on an undefined key) produce the response.
- **Ingest routes get a Zod schema at creation**, same as sibling routes — untyped numeric passthrough to the driver is not validation.
- **Self-fetching cards need an explicit failure state** — `cachedFetch`/`useCachedValue` swallow `!res.ok`, including your own rate limit, *unless the caller passes `onError`*; a bare `return null` with no `onError` makes the card vanish silently instead of showing an error state (Q-499).
- **Cumulative per-day fields from an external API must treat "today" as a partial day** — don't assume a full 86,400s (the Oura `wornHours` mistake); a partial-day cumulative reads as an anomaly if compared against completed-day values.
- Every new AI or expensive route gets the standard rate limit at creation — check its sibling routes and match them.
- **The door for a person's own assistant is read-only and says nothing about why it is shut** (#5019). `/api/mcp` and `/api/assistant/nutrition/day` accept a key and nothing else, a session accepts no key, and every bad key gets the same 401. Both go through `throughAssistantDoor` (`lib/api/assistant-door.ts`), which also says which kind of key a route takes: a totals-only key (#5287) is good for the nutrition day alone. A tool picks the fields it returns one by one (never spreads a row that carries a name, place, route or photo), runs inside `runReadOnly`, and gets a line in `lib/assistant/__tests__/nothing-private.test.ts`. A new way to cut off an account's sign-ins also calls `revokeEveryAssistantKey`. Owner page: [`../assistant-connection.md`](../assistant-connection.md).
- No silent fallbacks on failure paths: log and surface an error state; wrap AI/external calls in try-catch returning JSON errors. When adding a DB column, update **every** row→object mapper (`rowToX`, SELECT lists) — a missed field fails silently as "save doesn't persist" (sessions 29, 64).

---

## External API & Plugin Field Names — verify against the pinned source

Field names written from memory have shipped dead integrations repeatedly: Oura's v2 field is `latency` (not `onset_latency` — NULL in the DB since the integration shipped), Health Connect record keys were wrong **twice in a row** (the pinned alpha uses legacy keys — only the version's sources jar settled it), HRV used `Sdnn` instead of `Rmssd`.

- Before using any external field/key/scope string, read the pinned version's actual source or spec (the bundled Oura OpenAPI, the plugin source in `node_modules`) — not the latest docs, not memory.
- Then prove end-to-end that a **non-null value lands in the DB column** before calling the integration done — a wrong field name reads as `undefined` and fails silently.
- One bad key can reject an entire batch call (Health Connect `requestPermissions`).
- Zod `.optional()` rejects `null` — clients must omit empty fields, never send null (this broke every food save in v1.42.4).

---

## One Formula, One Place

Domain math — 1RM, ACWR, weekly cadence, expected RPE, score bands, muscle-name normalisation — lives exactly once and is imported everywhere. **Most of it is in `packages/shared/src/`, not `lib/`** — the monorepo extraction moved it and this rule kept saying `lib/` for months (Q-153). Check [`docs/module-map.md`](../module-map.md) for where a given formula actually is rather than guessing a directory. The weekly-cadence formula once existed in **four** copies with two different semantics; 1RM had divergent client/server/edit-path copies (wrong high-rep guard → inflated PRs). `computeVolumeAcwr` is the only ACWR implementation (the old inline flat-÷4 copy in `app/api/training-load` was retired — verified gone 2026-07-06); clients render the route's `interpretation`, never re-band raw numbers themselves. Score-band labels come from `scoreBand()` — never re-derive the 70/50 thresholds with local label strings (two divergent copies found 2026-07-06: `packages/shared/src/session-explain/group-signals.ts`, `app/api/ai/health-insight`). Time windows for stats/AI tools anchor at `todayMidnightUtc(tz)`, never `Date.now() − N×86400000` — six copies of the banned ms-offset pattern shipped in `lib/ai-chat/tools.ts` (2026-07-06 review) after the same class was fixed in session 62. Before writing any formula, grep for an existing implementation. When fixing a formula, grep for its duplicates and fix or delete them in the same PR. Two implementations of the same metric is a bug by definition. **[`docs/module-map.md`](../module-map.md) indexes where each formula and shared module already lives — check it before writing a new one.**

---

## No Hardcoded Session Names or Training Structure

**This is a strict rule.** The app must work for any user with any program structure — not just Push/Pull/Legs.

- **Never hardcode session names** like `"Push"`, `"Pull"`, `"Legs"` anywhere in the codebase. All session references must come from the user's active program fetched from the DB.
- **Never hardcode training cycles, rest day logic, or rotation patterns.** Rest days, training frequency, and cycle length are all user-configured via the schedule in their program.
- **Fallback arrays** (e.g. `FALLBACK_SESSIONS`) are only acceptable as a loading placeholder while the real program loads — they must be empty shells with no named content, or omitted entirely.
- **Session identity = DB id**, not name. Any logic that keys off a session name (tab lookups, cache keys, colour assignments) must use the session's `id` or `position` instead.

---
