# Workouts — domain index

**Owns:** programs and their sessions/exercises, progression styles, set logging, personal records
and 1RM, the AI prescription engine and role ordering, Exercise Readiness, deload, phase tracking,
the in-workout screen and its timers, and workout history/stats.

**Does not own:** cardio sessions ([`cardio`](../cardio/README.md)) or per-set HR interpretation
([`heart-rate`](../heart-rate/README.md)).

**Hard rule:** no hardcoded session names, cycles, or rest-day logic anywhere — session identity is
the DB id, never the name. See CLAUDE.md, "No Hardcoded Session Names or Training Structure".

## Code

| Area | Where |
|---|---|
| Orchestrator + children | `components/workout-screen.tsx`, `components/workout/`, `components/workout-builder/`, `components/exercises/` |
| Write path (one function per domain) | `packages/shared/src/workout/log-exercise.ts` — used by both the API route *and* the `pushMutations` branch |
| Formulas | `packages/shared/src/1rm.ts`, `packages/shared/src/health/soreness-volume.ts`, `workout-density.ts`, `workout-energy.ts`, `strength-progress.ts`, `strength-projection.ts`, `workout-activities.ts` |
| Prescription / AI | `packages/shared/src/ai-periodization/`, `packages/shared/src/session-explain/` |
| Muscle names and their movement pattern | `packages/shared/src/muscles.ts` — `normalizeMuscle` (synonym folding), `movementPattern` / `CLASSIFIED_MUSCLES` (push / pull / legs / other, LB-103). **Do not re-derive either in a component**: Q-305 rejected a private push/pull copy in `components/`, which is why the shared one exists. `shoulders` counts as push and `lower back` as neither — both judgement calls, argued in the module and pinned by tests. |
| Building a program with AI | `components/workout-builder/builder-wizard.tsx` (ten steps, seven in AI Dynamic mode) → `POST /api/generate-program`. **`referenceProgramId` builds the new program similar to an existing one** (BF-67): `ReferenceProgramPicker` on step 1, optional, and the list comes from `GET /api/workout-templates` through the same `workout-templates` key/TTL `config-screen.tsx` uses. ⛔ **An ID crosses the boundary, never a program object** — the structure is read server-side under `listPrograms(userId)`, because accepting it from the client would be an ownership hole and a prompt-injection surface. **`null` is omitted, not sent:** the schema is `.strict()` and the field `.optional()`, so an explicit null is a 400 for the whole generation. ⚠ Step 3 is a `WeightDial` and **`tapInView` scrolls it** — an e2e that asserts a dial's value must set it after the last scroll |
| UI routes | `app/workout/` (the tab, and the full-screen session when `?session=` is set), `app/program/` (the Builder). **PS-35a deleted four aliases** — the routes `/config`, `/stats`, `/session-select` and `/workout-select` no longer exist. The last two keep their **directories**, holding content only: `app/workout-select/workout-select-content.tsx` and `app/session-select/session-select-content.tsx` are mounted by the tab shell (`components/shell/tab-shell.tsx`), so the files are live while the URLs are gone. |
| Past-workout surfaces | No `app/history/` route exists (removed; the row listing it was stale until 2026-08-18), and PS-35a removed `/stats` too — it was an alias redirecting to `/health?tab=training`. History is rendered in place — `components/exercise-history-sheet.tsx`, opened from `app/session-select/session-select-content.tsx`. |
| Tables | `programs`, `program_sessions`, `session_exercises`, `progression_styles`, `style_sets`, `schedules`, `workout_sessions`, `exercise_logs`, `set_logs`, `personal_records`, `exercise_library` |

Mode flow and the orchestrator pattern are documented in [`CLAUDE.md`](../../../CLAUDE.md)
(Architecture → Workout flow).

## Reference docs

- [`docs/reviews/2026-10-06-perceived-latency-sweep.md`](../../reviews/2026-10-06-perceived-latency-sweep.md)
  — **the perceived-latency sweep (#2101).** Opening a workout flashes the tab skeleton when the route
  was not prefetched (#2441). Logging a set is clean on screen, but the persisted workout store is
  rewritten 7–20 times per tap, which is on the device list (D1).
- [`docs/superpowers/plans/2026-09-15-trainer-role.md`](../../superpowers/plans/2026-09-15-trainer-role.md)
  — **BF-9, the trainer role.** A trainer relationship table beside `friendships`, the friendship
  consent handshake copied as-is, and workout programs only (meal plans deferred by the owner).
  **Read §2 before writing any code**: the obvious implementation reproduces RV-42 — a trainer-authored
  program referencing the trainer's own progression style is a cross-account row reference on an
  `ON DELETE SET NULL` foreign key. The plan's answer is copy-on-assign. Not built; the merge is
  owner-gated as an authorization change.


- [`docs/superpowers/plans/2026-08-26-camera-form-capture.md`](../../superpowers/plans/2026-08-26-camera-form-capture.md)
  — **design only, nothing built (PS-7, 2026-08-26).** Camera on a tripod → on-device pose
  landmarks → stick-figure playback of a set, with the bar path taken from the wrist midpoint.
  Camera frames never reach disk or the network; landmarks stay in device SQLite on a 14-day
  window; only a ~1 KB-per-set numeric summary reaches Postgres. Carries the storage arithmetic,
  the hands-free capture state machine, and four rejected alternatives (native capture layer
  first, a pose model on `onnxruntime-web`, stored GIFs, a Wear OS remote). Only the Phase 0
  feasibility spike is queued.
  **Updated 2026-12-17 (§12, #4893):** the native app runs MediaPipe Pose Landmarker in a Kotlin
  module and starts from a recorded 15-second clip, with live capture later; the rep maths is built in
  `packages/shared/src/workout/rep-check/` (#4893).
- [`docs/reviews/2026-09-14-what-triggers-a-deload.md`](../../reviews/2026-09-14-what-triggers-a-deload.md) — **every deload trigger measured, 2026-09-14** (TN-36, sibling of TN-34). **Nine conditions can recommend a deload and exactly one can decline it** — past three training days every branch returns `recommended: true` and readiness only picks the strength, so a readiness of 100 still recommends one. **28 of 45 cleared days were cleared by the streak counter; none on merit.** And the step change has a date: deload went **19% in August to 79% in September** because `7c428a7f` fixed TN-22's storage defect and the stress override, which had never reached its 120 threshold, began firing — **0 times then 9 times**, on the number TN-33 measured as carrying no signal.
- [`docs/reviews/2026-09-25-sweep-61-ai-to-logic.md`](../../reviews/2026-09-25-sweep-61-ai-to-logic.md) — **sweep 61, 2026-09-25: where AI can be replaced with logic.** 121 calls in 30 days, which is cents, so the case is offline use and correctness. Entries RV-200 to RV-204.
- [`docs/reviews/2026-09-26-sweep-63-design-review.md`](../../reviews/2026-09-26-sweep-63-design-review.md) — **sweep 63, 2026-09-26: a design review from 69 web screenshots and a static audit.** Entries RV-207 to RV-215: initials, pressed states, colour and format consistency, the type scale, the keyboard, empty-account truths and loading states.
- [`docs/reviews/2026-09-03-progression-exact-adherence-ratchet.md`](../../reviews/2026-09-03-progression-exact-adherence-ratchet.md) — **exact adherence is not 1RM-neutral, 2026-09-03** (sweep 46, RV-43/RV-44). `1rm.ts` claims — and the 2026-07-10 workout review repeated — that `prescriptionFactor` makes *"exact adherence 1RM-neutral"*. It is, for the exact prescribed weight; the plate **ceiling** round between formula and barbell breaks it, and `prescriptionFactor` amplifies that round-up by **1/pct** (1.43× at 70%). Measured over 1,201 starting 1RMs: **p50 +2.60%, p90 +7.12%, max +13.55%** on a barbell, settling in 3 sessions, and permanent because `upsertPersonalRecordIfBetter` is monotone. **It converges rather than running away**, which caps the severity; the fix is a scoring decision and is `Gate: owner`. Also clean: Home's `scoreBand` is a single source with no re-derived thresholds, and **AI-10 from the 2026-07-10 review is fixed** — `mround125Up` now has zero call sites, superseded by the equipment-aware `mroundStepUp`.
- [`docs/reviews/2026-09-21-sweep-52-what-the-owner-sees.md`](../../reviews/2026-09-21-sweep-52-what-the-owner-sees.md) — **the visual sweep, 2026-09-21** (RV-84…RV-102), ranked by where the owner actually is (resume telemetry: Home 22 · Nutrition 14 · Health 11 · More 7 · Workout 2). **Systemic:** `cachedFetch` cannot reject — its network section is wrapped in `try/catch/finally` — so every `.catch()` chained onto it is dead code at **16 sites**, and the error states built on them are unreachable (RV-84). **Home carries three failure-vanish bugs:** the score row disappears with no skeleton or message (RV-85, whose helper `fetchWithRetry` retries 3× then gives up *silently*, landing on the blank widget its own header says it exists to prevent), a failed streak fetch paints a confident **0-day streak** (RV-86), and Profile invents *Level 1 · Novice · 0 XP* (RV-87). **One stored 1RM renders four numbers** — 92.5 / 92.25 / ~92 / 92.3 — with four sites calling the shared `displayOneRm` for the bodyweight branch and hand-rolling the weighted one (RV-89); `mround125` doing display duty already shipped BF-127. **A real CSS bug:** `truncate` on a flex container clips the name with no ellipsis *and* clips the green done-tick out of existence (RV-92). **A number painted the wrong band's colour:** the ACWR value is hard-coded to the `high` amber while its label says "Optimal" (RV-97). Layout findings are measured against production content (130 of 337 food items exceed the 22-char budget; the owner's lower-back injury is live).
- [`docs/reviews/2026-09-20-sweep-51-efficiency.md`](../../reviews/2026-09-20-sweep-51-efficiency.md) — **the efficiency sweep, 2026-09-20** (RV-64…RV-79). **The headline is not an AI finding:** `/api/hr-profile` pulls **128,734** production rows into JS and sorts them to produce two order statistics and a mean — an aggregate answers in **54 ms, one row** — and `LiveHrChart` remounts it *once per rest period*, so a 5×4 workout triggers ~20 full scans on the same pool as `log-exercise` (RV-64, with `cardio-week` pulling the window twice more, RV-73). **On "logic not AI":** the app makes only **49 LLM calls in 14 days**, so cost is not the argument — the two real cases are the prescription, whose prompt tells the model a deterministic layer will overwrite its numbers and then does (RV-65, which asks for the raw-vs-final *measurement* first, BF-110-style, because only the reconciled output is stored), and `nutrition-goals/recommend`, where a model picks inside a **545 kcal band** around a computed baseline and the result is shown as fact and written into targets (RV-66). Also records a comment at `health-content.tsx:338` claiming `cachedFetch` honours its TTL — it does not, the gate is opt-in, **191 read sites and 8 flags** (RV-67). **Corrects two mid-sweep errors of mine:** reduced motion IS handled globally via `MotionConfig reducedMotion="user"`, and every bare `pb-safe` is permitted page-level scroll padding — no safe-area violation exists.
- [`docs/reviews/2026-09-18-sweep-50-twelve-days.md`](../../reviews/2026-09-18-sweep-50-twelve-days.md) — **twelve days, 50 commits, 671 files, swept for safety/logic/performance/efficiency, 2026-09-18** (RV-51…RV-63). **The one live user-affecting defect is RV-51:** `equipmentEligible`'s exclude-on-empty rule rests on *"an empty list should not occur"*, and production holds **2 of 156** catalogue rows with `equipment = []` — `Dumbbell Lunges` and `Cable Lat Pulldown` — which `.some()` makes invisible to every equipment selection including `full_gym`. Everything else in the sweep is one shape: **a rule written down correctly and then half-applied** — a constant called a contract that one of its two files imports (RV-57), a case-insensitive comparison that lowercases one side (RV-58), three cache keys in zero invalidation groups beside siblings in three and four (RV-52/53/54), three date params that validate separator but not calendar (RV-56). Records **BF-110's reading as in and decisive — native-layer** — and corrects two stale session-start numbers in `CLAUDE.md` (`error_events`' 52 MB is TOAST bloat behind 115 rows, not retained payload; growth is 1.71 MB/day, not ~0.4, and bounded). Clean: zero N+1s in the added data layer, every new query pattern indexed, no new dependency, all four cache/render gate scripts exit 0.
- [`docs/reviews/2026-09-10-q52-phase-hold-remeasure.md`](../../reviews/2026-09-10-q52-phase-hold-remeasure.md) — **Q-52's precondition cleared, and clearing it broke the measurement, 2026-09-10.** The entry asked for a re-measure *"once at least two sessions have cycled"*; eight transitions since 2026-08-03 satisfy that, but the active program (**Bankai**) was created 2026-09-06 and all eight belong to its predecessor, so every last-vs-previous 1RM pair straddles the rebuild. Reads 6 up · 10 down with five declining compounds — three mid-`baseline` re-anchoring, two just out of realisation. **A programmed drawdown and a stall are indistinguishable in that recipe once blocks actually cycle**, so the precondition and the recipe were mutually exclusive all along; the 2026-08-03 "one exercise would benefit" claim is now unsupported rather than refuted. Not answerable before mid-October, and deliberately **not** gated (`Gate:` resolves to a person or the S25; what is owed is elapsed training time). §5 records a checked-and-not-filed finding: ten `estimated_1rm = 0` logs with `exercise_deloaded = false` are **pre-Q-298 residue**, and both read paths already require the two markers together.
- [`docs/reviews/2026-09-06-deload-confirm-eviction-gap.md`](../../reviews/2026-09-06-deload-confirm-eviction-gap.md) — **the owner's stale-screen report traced to cause, 2026-09-06** (RV-49 — the Home deload confirm calls `invalidatePrescriptionChanged()` id-less, which the group's own conditional turns into a no-op for every `workout-card:<id>`, and `next-session` is not in the group; RV-50 — three raw seed-only `readCacheSync('workout-card:<id>')` reads that can never revalidate). The nutrition add surface swept in the same pass is **clean at source** — all nine writers close the `onLogged` loop.
- [`docs/reviews/2026-09-05-app-checkpoint.md`](../../reviews/2026-09-05-app-checkpoint.md) — **the whole-app checkpoint, 2026-09-05/06** (twenty-six lanes collated; PS-24…PS-39. For this pillar: see the report's pattern sections and per-lane table). **PS-26 fixed 2026-09-06** (v1.436.18) — `listRecent1rm` skips deloads on both ranks, so the strength card stops publishing a deload sentinel as a current 1RM.
- [`docs/reviews/2026-09-03-acwr-ewma-day-shift.md`](../../reviews/2026-09-03-acwr-ewma-day-shift.md) — **what the uncoupled-EWMA ACWR switch would actually change, measured before writing it, 2026-09-03** (Q-279). Over 95 comparable days of real history the **scales agree** (mean 0.919 → 0.955), so **no threshold has to move with the switch** — the result that keeps this a small change rather than a recalibration of `lowMax`, `EARLY_DELOAD_ACWR_MIN` and `ACWR_TAPER_START` together. But ~20% of days flip at the early-deload boundary (12/95 → 15/95 firing, **19 individual days change**), and the over-exertion taper goes from **4 firings to 1**, because the EWMA's weighting damps exactly the single-heavy-session spike the taper reacts to — the sharpest question in the document and the owner's to answer. Also refines the entry: chronic divides by the **observed span in weeks**, not a flat 4, so there is no `/ 4` to go looking for. Entry is now `Gate: owner`.
- [`docs/reviews/2026-09-03-coach-write-bounds-vs-user-routes.md`](../../reviews/2026-09-03-coach-write-bounds-vs-user-routes.md) — **the Coach's four undriven handlers, and its number bounds, 2026-09-03** (sweep 44, RV-41). Closes the gap the 2026-08-18 Coach review named in its own method section — `nutrition_targets`, `user_goals`, `injury`, `program_phase` and `early_deload` were *"read, not driven"*. **All four are clean**: they write correctly, undo correctly (a created injury is soft-deleted so the sync delta carries a tombstone), refuse another account's target with 404, and refuse a stale proposal with 409 plus a drift array naming field, expected and actual — which materially strengthens **Q-467**, since the Undo button it asks for has working machinery behind it. **RV-41** is the finding: the patch schema bounds every goal number at `max(100_000)` under a comment claiming it refuses 26,000 kcal, and it does not — one column, two validators, and the Coach's is looser on six of seven fields (protein/carbs/fat by **50×**). `stepsGoal` also loses its `.int()`, turning a client input error into a 500.
- [`docs/reviews/2026-09-03-ownership-rule-a-and-body-supplied-ids.md`](../../reviews/2026-09-03-ownership-rule-a-and-body-supplied-ids.md) — **ownership rule (a) audited, and the id guard's blind spot, 2026-09-03** (sweep 43). **Rule (a) is CLEAN and now has the evidence it lacked** — all 21 unscoped child deletes across 12 functions are guarded, and both incidents the rule was written from are verified fixed end to end with the child rows counted: B forging A's progression-style id gets 404 and A's 3 `style_sets` survive; B forging A's saved-meal id gets 404 and A's item survives. Nothing outside `lib/data/postgres/` has the shape. **RV-40** is the defect one layer out: `invalidUuidResponse` is used by 27 route files, **27 of 27 dynamic `[id]` routes and zero body-id routes**, so `POST /api/progression-styles` answers a malformed body id with a **zero-byte 500** (on a route RV-33 already fixed for the ownership path) and `POST /api/workout-templates` with `500 Save failed`, while three siblings say `400 Invalid id`. Both also store the raw SQL in `error_events`. §6 records the probe traps, including a near-miss that read as a cross-user hijack and was not one.
- [`docs/reviews/2026-08-20-rpe-prefill-mapping-fit.md`](../../reviews/2026-08-20-rpe-prefill-mapping-fit.md)
  — **Q-423 REFUTED, 2026-08-20.** `defaultRpeFromPct`'s `clamp(floor(pct/10), 6, 10)` is the
  **modal rating at all sixteen observed `planned_pct` values**, covering 313 of 313 sets; `round`
  misses five of them and inverts the asymmetry (25 raises / 0 lowers becomes 19 / **82**). Q-423's
  headline — 233 raised against 32 lowered, +0.41 — was computed over 625 sets of which **312 have
  no `planned_pct` at all** (the column only exists since July 2026) and were filled from
  `intensity_pct`, the *achieved* intensity rather than the planned percentage the prefill reads. On
  the 313 that do carry one: **288 unchanged, 25 raised, 0 lowered, +0.125**. Also records why the
  entry's own acceptance criterion picks the wrong mapping — 92% of the ratings were never touched,
  so they *are* the prefill, and any statistic over all of them is the prefill agreeing with itself.
- [`docs/reviews/2026-08-18-orientation-index-paths.md`](../../reviews/2026-08-18-orientation-index-paths.md) — **the orientation indexes named paths that do not exist, 2026-08-18** (Q-554 — `module-map.md:232` carried a row for `lib/oura-ble/steps-motion-decoder.ts` → `decodeStepsPacket`, **neither of which has ever existed**; the real port is the row below and is itself flagged "NOT yet wired", so the map presented planned work as existing infrastructure. Plus three stale domain rows — `app/history/`, `docs/oura-models/`, `app/overview/` — and 49 malformed history display labels (a stray `../` made them resolve to a non-existent root `overview/`).) Now enforced by `scripts/check-index-doc-paths.js`, step 42 of 42, over **748 paths**.
- [`2026-09-20-feat-or118-movement-balance-card`](../../overview/history-2026-09-22-folded-1.md#2026-09-20-feat-or118-movement-balance-card)
  — **the push/pull/legs split over 60 days (OR-118), 2026-09-20.** First caller of both
  `/api/muscle-sets` (LB-111) and `movementPattern()` (LB-103), which had shipped with none. No
  target and no verdict — there is no honest universal push:pull ratio — and all four rows render
  including zeros, because **an empty pull column is the finding**. Not `muscle-tonnage-trend`,
  which is windowed but measures tonnage and so flatters legs. **The entry was startable and
  invisible for four days** behind a `⛔` used for emphasis (LB-121). **The S25 look is owed.**
- [`2026-09-09-fix-injury-header-crowding`](../../overview/history-2026-09-12-folded-1.md#2026-09-09-fix-injury-header-crowding)
  — **the injury warning moved to where the swap is decided (BF-135), 2026-09-09.** The
  active-exercise header is `flex-none` above a `min-h-0` set list with **no scroll container in that
  branch**, so two stacked banners pushed set 1 under the logging sheet with nothing to recover it.
  The full banner is now on the ready screen — which carried **no injury warning at all** before
  this, so it used to arrive after the weight was chosen — and during the set it is a chip with Swap
  intact. The AMRAP banner is **deleted**: the ready screen already says the same thing at more
  length, for every exercise. `injury-muscles.ts` holds the per-exercise filter, now reading
  `activeInjuredMuscles()` rather than a second hand-rolled one. **The two-banner baseline case was
  never rendered, and none of it has been seen on the S25.**
- [`2026-09-01-rest-day-stored`](../../overview/history-2026-09-10-folded-5.md#2026-09-01-rest-day-stored) — **a chosen rest day became a stored fact (BF-84, engine half), 2026-09-01.** It was a `localStorage` key and a route that persisted nothing, so the choice never reached the server and a refetch of `/api/next-session` reverted it. `rest_days` (migration 247) + a `rest_days` outbox domain; `getNextSession` prefers the row over inferring rest from a gap, after already-trained and before the readiness branch. **The Home button is Lane B's and still owed**, and the offline outbox path is **not device-verified**.
- [`docs/reviews/2026-08-24-rest-adherence-clustering.md`](../../reviews/2026-08-24-rest-adherence-clustering.md) — **does rushed rest cluster in time-constrained sessions? 2026-08-24 (Q-300): no.** 39.8% of 344 sets are rushed, and it is uniform — per-session fraction mean 0.411 sd 0.138, with **zero of 26 sessions rush-free and zero mostly-rushed**. Two traps recorded: session duration correlates but **rest is a component of duration**, so the correlation is circular; and **Q-85's shortened-session hypothesis has no instances here** — every shortened session predates `planned_rest_sec`. The real finding is that actual rest barely responds to the prescription (planned 60 s → 75 s *taken*, 90 → 65, 120 → 110, 187 → 133).
- [`docs/reviews/2026-08-16-deferred-measurements.md`](../../reviews/2026-08-16-deferred-measurements.md)
  — the measurements four entries deferred. **Rest is NOT the confound behind Q-289** (the error
  survives in all four rest bands), **Q-304's escape hatch did not fire** (28 of 29 high-rep sets
  carry no `planned_pct`), and **Q-298 is a one-line fix** (`log-exercise.ts:264` stores only the AI
  deload flag while `:196` also zeroes on the phase). Root cause under Q-289/Q-299/Q-304 is shared:
  prescribed sets score r=0.50 vs unprescribed r=0.30 — **get a style onto more than 28% of sets**.
- [`docs/reviews/2026-08-16-multi-user-load-test.md`](../../reviews/2026-08-16-multi-user-load-test.md)
  — **Q-298 RESOLVED**: the unexplained zero-1RM rows were a `Pull` session whose phase entered
  `deload` that day; the estimate was zeroed by design and `exercise_deloaded` was never stamped,
  which is why Q-228's filter misses them. Also §2: the emergency-deload RPE trigger (`> 2.0`) sits
  0.07 inside Q-289's measured +1.93 error — blocked on Q-289 (Q-306). Phase engine reviewed: **clean**.
- [`docs/reviews/2026-08-15-workout-model-round-3.md`](../../reviews/2026-08-15-workout-model-round-3.md)
  — round 3. **Corrects Q-298**: five of its ten zero-1RM rows are zero by design (`estimateOneRm`
  returns 0 when `deloaded`); the surviving issues are the `0`-vs-`null` sentinel and three rows that
  should compute and do not. Plus the high-rep AMRAP gap (Q-304, carries a qualifier that may close it)
  and volume landmarks computed but never surfaced (Q-305). §5 lists what is still unreviewed.
- [`docs/reviews/2026-08-15-pillar-model-soundness-review.md`](../../reviews/2026-08-15-pillar-model-soundness-review.md)
  — round 2. Ten `exercise_logs` store `estimated_1rm = 0` and Q-228's `exercise_deloaded` filter
  misses half of them (Q-298); autoregulation reads missing prescription data optimistically on the
  add-load path (Q-299); 37% of sets are rushed and `expectedRpe` has no rest term (Q-300).
  **Progressive overload is working** — 10 of 12 lifts improving. §7 lists what is still unreviewed.
- [`docs/reviews/2026-08-15-uncovered-lenses-review.md`](../../reviews/2026-08-15-uncovered-lenses-review.md)
  — **the first review of whether the training model is sound, not just correct.** `expectedRpe`
  measured against 569 real production sets: r = 0.348, and its systematic error at expected RPE 5
  (+1.93) and 10 (−2.19) **exceeds the `RPE_DEAD_BAND` of 1.5 that autoregulation triggers on**
  (Q-289). Logged RPE itself has sd 0.87 (Q-290). `MUSCLE_LANDMARKS` and the `repFactor`-inversion
  method both came out sound — read §1.1 before changing either.
- [`docs/prescription-intensity-matrix.md`](../../prescription-intensity-matrix.md) — the intensity
  reference computed from the live engine; what the engine actually prescribes.
- [`docs/reviews/2026-07-10-workout-system-review.md`](../../reviews/2026-07-10-workout-system-review.md)
  and [`docs/reviews/2026-07-05-workout-backlog-review.md`](../../reviews/2026-07-05-workout-backlog-review.md).
- Plans: `ls docs/superpowers/plans/*workout*` (7 today) and `*prescription*`.
- [`docs/superpowers/plans/2026-08-02-owner-bug-batch-sync-anchor-prescription-strap.md`](../../superpowers/plans/2026-08-02-owner-bug-batch-sync-anchor-prescription-strap.md)
  — Workstream D (**shipped**, #995 / v1.250.1, see
  [`docs/overview/history-2026-07-30.md`](../../overview/history-2026-07-30.md)):
  accepting a phase transition emptied the prescription card permanently, because `advancePhase`
  writes `prescriptionStatus: 'none'` and every recovery path (the "Preparing" placeholder, the
  bounded poll, the client-side regeneration trigger) keys on `'consumed'`. The status a transition
  leaves behind now lives in one named constant,
  `app/api/ai-periodization/session/[sessionId]/transition/status.ts` — change it and the whole
  recovery chain goes dark, so it carries its reasoning with it.
- [`docs/reviews/2026-08-03-cross-domain-bug-review.md`](../../reviews/2026-08-03-cross-domain-bug-review.md)
  — 3 workouts findings (Q-53/54/55), all queued: prescription-flow cache staleness after a
  mutation, a prescription-generation write race under concurrent triggers, and a third unfixed
  instance of the bodyweight-1RM-as-kg bug (`overview-screen.tsx:484`).
- **One phase for the whole program (#3766, owner-signed 15 Nov).** The program holds the phase and
  every session type follows it: all of the program's `session_periodization` rows share `phase` and
  `phase_started_at`, and every move writes them all. Time is counted in **training weeks** (a local
  Mon–Sun week with at least one completed session of the program); caps 6 / 5 / 2 / 1 weeks. The
  program moves early when at least half of this week's session types agree and none asks to stay
  for recovery. A one-day deload stays the one session's (#3799). The switch-over puts every type
  in accumulation week 1 on the Monday after the last unfinished deload ends, with a 3-week first
  block. It runs once, only for a program whose types were on their own phases when the rule
  shipped; the Monday is stored on every row as soon as it is known. Every program move marks the
  rows (`pending_transition.programPhase`), and a marked program whose rows later disagree is
  re-aligned to its latest move, never switched again. A move's own week counts for the new phase
  only when no session that week came before the move. Where it lives: the "program's phase" row in
  `docs/module-map.md`.
- [`docs/superpowers/plans/2026-08-02-per-exercise-phase-hold.md`](../../superpowers/plans/2026-08-02-per-exercise-phase-hold.md)
  — **planned, Q-52.** Phase is per session type, so every compound in a session transitions
  together; a stalled secondary gets dragged into a heavier zone by a progressing primary. Adds a
  backwards-only `phase_offset` on `session_exercises`, **derived by the engine at transition time
  and never user-configured** (an owner steer — a static offset handicaps a lift whose problem is
  temporary). Records why real per-exercise phase state was rejected (transition signals, the
  multiplied transition flow, and no single phase left to render), and why the offset cannot go
  forwards (`capLoadToAnchor`).
- [`docs/superpowers/plans/2026-08-24-exercise-roles.md`](../../superpowers/plans/2026-08-24-exercise-roles.md)
  — **planned, BF-15/16/17.** The settled design for how `exercise_role` is recommended at session
  creation: one anchor picked as Primary, the rest filled to a shape scaled from
  `program_sessions.time_budget_minutes` (1 P / 2 S / 2 A at 60 min, calibrated against 9 of 9 real
  sessions and measured at 90% over 70 slots). Also carries the agreed vocabulary
  (Primary/Secondary/Accessory for the exercise, Target/Assisting for the muscle) and **four
  designs that were proposed and rejected with reasons** — position-based roles, isolation→accessory,
  never-auto-Primary, and a remembered per-exercise preference. Read it before re-opening any of them.
- [`docs/superpowers/plans/2026-08-05-measured-warmup-scale-with-preset.md`](../../superpowers/plans/2026-08-05-measured-warmup-scale-with-preset.md)
  — **planned, Q-83.** Once a per-lifter warmup median is learned, it's a fixed absolute minute
  count subtracted from every Quick/Normal/Long preset budget with no scaling — so Quick loses
  proportionally far more of its budget to warmup than Normal/Long do, which is why a 30-min Quick
  session can get trimmed to just 1 main + 1 secondary exercise.

- Reviews: [`docs/reviews/2026-08-07-full-app-review.md`](../../reviews/2026-08-07-full-app-review.md) — **full-app deep review, 2026-08-07** (saving/caching/performance/logic across all 201 routes and 40 pages; 53 findings queued as Q-117…Q-138, plus root cause for Q-73 and mechanisms for Q-72/Q-107)

- [`docs/reviews/2026-08-17-failure-cells-running-the-app.md`](../../reviews/2026-08-17-failure-cells-running-the-app.md) — **the failure-cells lens, run against a live app, 2026-08-17** (Q-451 — a no-program account's Workout tab is an empty card with a dead "Start Workout" button). Findings Q-450…Q-455; four areas recorded **clean**.

- [`docs/reviews/2026-08-18-workout-write-path.md`](../../reviews/2026-08-18-workout-write-path.md) — **the workout write path, driven live and probed cross-user, 2026-08-18** (Q-460 the session-RPE route reports success for a write that matched nothing and the outbox then discards it, Q-461 the Start Set bounce makes the core flow un-automatable, Q-462 an ownership refusal reported as a 500). Findings Q-460…Q-462; **cross-user write protection holds across the whole workout surface** (verified against a second live account, with a control for every probe), plus three more clean results.

- [`docs/reviews/2026-08-18-tier-a-enqueue-silence.md`](../../reviews/2026-08-18-tier-a-enqueue-silence.md) — **swallowed failures on write paths, 2026-08-18** (Q-486 — the four `queueMutation` calls in `workout-screen.tsx` are the only ones in the app that swallow, and all four are Tier-A; the surrounding layering is good and the last layer is silent). **Not reproduced** — needs a broken local SQLite on a device.
- [`2026-08-24-tier-a-enqueue-visibility`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-tier-a-enqueue-visibility) — **Q-486, the four swallowed `queueMutation` calls, 2026-08-24** (they warn and toast now via `reportEnqueueFailure`; the badge deliberately stays out of it, because a thrown enqueue leaves no row for the Data & Sync card to retry). **Still not reproduced** — `Gate: device`.
- [`docs/reviews/2026-08-18-write-concurrency.md`](../../reviews/2026-08-18-write-concurrency.md) — **write concurrency measured for the first time, 2026-08-18** (Q-473 — four concurrent `complete-workout` calls for one session increment `sessions_in_phase` up to three times, reproduced in 4 of 5 bursts; Q-474 — `workout_sessions` carries a dead second FK to `program_sessions` whose name shadows the live column). Four clean results recorded, one deliberately not filed.
- [`docs/reviews/2026-08-18-coach-apply-path.md`](../../reviews/2026-08-18-coach-apply-path.md) — **the AI Coach's write path, reviewed for the first time, 2026-08-18** (Q-468 — Coach `undo` writes `beforeState` back without checking the target still holds what the change set; undoing two stacked swaps leaves an exercise nobody chose). Findings Q-467/Q-468; the **apply** path came back clean and is documented at length as the reference for LLM-initiated writes.

- [`docs/reviews/2026-08-18-ai-double-trips.md`](../../reviews/2026-08-18-ai-double-trips.md) — **the AI-usage screen's double-trips traced to cause, 2026-08-18** (Q-470 — `regeneratePrescriptionInBackground` is fire-and-forget from two sites in `GET /api/workout-data` with a rate limit but no in-flight guard). Findings Q-469…Q-471; corroborates **Q-295** exactly and confirms **Q-170's latency fix is holding** (7-day Coach average 2,307 ms).
- [`docs/reviews/2026-08-18-acwr-calibration.md`](../../reviews/2026-08-18-acwr-calibration.md) — **the first calibration review of this pillar, 2026-08-18.** `ACWR_THRESHOLDS` **is correctly placed and must not be tuned** — over 77 sessions the decision-driving variant reads mean 0.99, median 1.05, bands 18/69/13/0%, and the `> 1.5` emergency deload has never fired (max 1.48), which is correct behaviour. The bugs are the call sites: **Q-512** — `health-insight` passes a 7-day list into a helper gating on a 21-day span, so its ACWR is null on **110/110** days; **Q-513** — `build-day-audit` passes the *full history*, making chronic a lifetime average, so the score-audit panel and the engine land in a **different band on 38% of days** (and the gap widens with any sustained volume increase).

- [`docs/reviews/2026-08-18-rpe-autoregulation-calibration.md`](../../reviews/2026-08-18-rpe-autoregulation-calibration.md) — **RPE autoregulation calibrated, 2026-08-18** (Q-514 — `RPE_DEAD_BAND = 1.5` is correctly placed and must not move; the bias is in the input. `expectedRpe`'s **floor** clamp binds on 6.5% of sets — ordinary 50–67% × 7–13-rep accessory work, not warm-ups — giving them a **+1.89** mean delta against **−0.34** for everything else. Excluding them removes **64% of back-off triggers and zero push triggers**, so two thirds of the engine's 5–10% load cuts were a clamp artefact. **✅ SHIPPED 2026-09-02** — `isExpectedRpeRepresentable` beside `expectedRpe`, and `perExerciseRpeDelta` drops those sets rather than neutralising them; `rpeTrendFromSets` deliberately still sees every set, because it is the emergency-deload net and the bias makes it fire early. The re-measure is Tuning's. Also: `calcAmrap1RM`/`amrapScaleFactor` have **no production call site**).

- [`docs/reviews/2026-08-18-production-verification.md`](../../reviews/2026-08-18-production-verification.md) — **this run's own findings checked against production, 2026-08-18** (Q-460 cannot be adjudicated from production — 74% of completed sessions lack an RPE, which is consistent with both a dropped write and a skipped prompt). Filed Q-472; **amended Q-460, Q-465, Q-467, Q-468** — one refuted, two re-scoped to zero exposure, one shown unprovable either way.
- [`docs/reviews/2026-08-20-non-workout-write-surface-ownership.md`](../../reviews/2026-08-20-non-workout-write-surface-ownership.md) — **the non-workout write surface, probed live with two accounts, 2026-08-20** (RV-32 — `POST /api/phase-sets`, `POST /api/workout-templates` and `POST /api/log-exercise` all persist a **progression-style id owned by another user**, while the `PUT` twin of the first rejects the identical value 400; the unscoped join at `programs.ts:427` then returns the other user's style *name*. RV-34 — a client-supplied `program_sessions.id` that is not yours is a raw `pg 23505` 500). **Rule (b) came back clean** — 325 `.set()` sites, zero raw request bodies. Six more clean results recorded, including Q-129's guard verified live.
- [Rules prescription engine plan (BF-199)](../../superpowers/plans/2026-09-29-rules-prescription-engine.md) — sets/reps/pct/rest from rules, the model kept for the prose; shadow, then switch, then represcribe offline.

## Open issues

Open issues are GitHub Issues labelled `area: workouts`.

Live at the time of writing (2026-07-30):

- ⚠️ **The review screen can set an exercise's role now** (BF-125, 2026-09-07, v1.436.40). The one
  screen where the whole program is visible — so where a session having two main lifts is
  *noticeable* — was the only one where the role was not editable; the route to fix a bad generation
  was save → Config → find it → expand. The badge is now a control, and the three roles are named
  once in `components/workout/exercise-role-labels.ts` as Main / Secondary / Accessory (they had two
  wordings across the two screens). **The new control was never rendered in the harness** — reaching
  it needs a live generation — and it is not device-verified.
  [`journal`](../../overview/history-2026-09-10-folded-6.md#2026-09-07-fix-bf-124-125-role-vocabulary).
- 🔴 **A deload session was invisible on both workout surfaces** (BF-8, fixed 2026-08-24, v1.343.0).
  The Intensity control said "Full · As prescribed" beside a card saying "Deload session ·
  Auto-applied", and the in-workout header showed no marker — the owner trained one believing it was
  a full session. Both asked `isDeloadActive` ("is the PHASE a deload week") instead of whether
  today's session is one. **Not device-verified** —
  [`journal`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-deload-visible-on-both-surfaces).
- ⚠️ **Editing and deleting logged training was unreachable for a fortnight** (LB-1, fixed 2026-08-23,
  v1.334.0). Q-110 moved the calendar day-tap to `/health/day` and left the four controls on a sheet
  nothing opens. They now live on the day screen, driven by `lib/hooks/use-day-entry-mutations.ts`,
  which `health-content.tsx` shares. **Not device-verified** —
  [`journal`](../../overview/history-2026-09-10-folded-2.md#2026-08-23-day-screen-edit-delete).

- 🔴 **`personal_records` is not the all-time best, and "starting weights" never reach the bar** —
  open and enlarged since first found; a corrective migration is written but awaiting the owner.
- ~~Workout tab card didn't show "trained today" right after finishing~~ **fixed 2026-08-05 (Q-89,
  v1.266.7)** — a stale `useMemo` in `workout-select-content.tsx`, not a missed cache-invalidation
  key.
- ~~The "trained today" state itself was too subtle~~ **fixed 2026-08-05 (Q-97, v1.266.8)** — a
  full-width "Completed Today" banner replaces the 12px inline icon+text. Not confirmed on-device
  against clipping/overflow at the S25 viewport.
- ~~The exercise-summary/rest screen showed nothing about what's coming next~~ **fixed 2026-08-06
  (Q-87, v1.267.2)** — an "Up Next" card (name + planned starting weight via the shared
  `computeInitialWeights` formula) now renders on the rest countdown, null-safe at the last
  exercise of a session. Outcome:
  [`docs/overview/history-2026-08-04.md`](../../overview/history-2026-08-04.md).
- ~~The header refresh button on the pre-workout screen flashed "done" while an AI regeneration
  was still in flight underneath it~~ **fixed 2026-08-06 (Q-86, v1.267.3)** — a decoupled-feedback
  bug, not a caching bug: the button was bound only to its own unrelated re-fetch's loading flag.
  Now bound to `prescriptionPending` too, so it stays disabled/spinning for the whole generation
  window. Outcome:
  [`docs/overview/history-2026-08-04.md`](../../overview/history-2026-08-04.md).
- 🟡 **Q-11 (shared with `heart-rate`)** — the two attribution-timing defects are fixed (v1.257.2,
  v1.266.1); a device-side coverage-quality question remains, to be re-measured now that new
  sessions attribute same-day.
- **Role ordering** ships with the clamp observed firing but two knobs untuned.
- The **local `exercise_library` mirror shipped in v1.234.2**, so offline bodyweight exercises now
  type correctly. Backlog Q-20 still asks for a confirming read — treat that entry as "verify",
  not "build".
- **`active-workout-screen.tsx` has grown past the 800-line guidance** — extract into
  `components/workout/` children rather than appending.
- Exercise Readiness rework, the AI prescription review batch, and most rest-timer work are
  shipped but **not device-verified**.
- **`ai_dynamic` phase labels now show "Phase · Session N" instead of a meaningless "Cycle 1/1"**
  (v1.246.5) — traced end to end from `workout-data`'s `PhaseStatus.openEnded` through all four
  render sites, but not yet visually confirmed against a live AI-adaptive session. See the journal
  entry below.
- **A pending AI prescription can no longer silently auto-dismiss after 7 days** (v1.247.0) — found
  via a real production "Upper" session that had been auto-flipped to `dismissed` with no user
  action. Generation also moved from session-completion to pre-workout-open, so a prescription is
  never more than minutes stale by the time it drives load.
- 🔴 **Q-310 (open) — an ai_dynamic deload phase that fell into the generic `workout-data` fallback
  branch is a deload in name only.** `phaseName` correctly title-cases `aiPeriodizationState.phase`
  into `"Deload"` for display, but `isDeloadActive`/`phaseType` are hardcoded `false`/`'normal'` in
  that same branch (two identical copies) — so weight prescription stays full-intensity and the
  `shouldCountTowardPr` PR gate never engages, meaning a genuine `personal_records` row can be
  written from what should be submaximal work. Owner-reported 2026-08-17. This is a third,
  distinct gap in the same area as the two entries below it — not a duplicate of either.
- ~~The warm-up timer's denominator always read "10:00" regardless of the session's real
  budget-scaled warm-up goal~~ **fixed 2026-08-15 (PR #1350)** — a hardcoded literal string in
  `warmup-screen.tsx`, one line, `formatTime(warmupGoalSec)`. The numerator and completion state
  were already correct; only the label lied.

## History

- [`handoff-2026-10-05-workouts-bugfix-intake-prescription-cluster`](../../handoffs/handoff-2026-10-05-workouts-bugfix-intake-prescription-cluster.md)
  — **BugFix intake, the prescription cluster (2026-09-28 → 10-05).** Five owner reports traced to
  source: the `Full` toggle dead on a stored whole-session deload (`BF-198`'s fix could not reach a
  prescription already generated; changing the duration preset forces a rebuild, confirmed on his
  phone); **9 of 25 exercises in the active program silently missing a progression style**, `Lower`
  all five (`BF-217`, shipped #1937); **the accessory rep band enforced nowhere** — 7 reps at 77.5%
  against a band of 8–12 at 66–75%, and the two violations are one, since accessory load floats to
  hold a target RPE at whatever reps arrive (`BF-221`, shipped #1999); a load that returned **RPE 10
  three times with reps falling 9→6** while nothing in load selection reads that history (`BF-219`,
  `Lane: T`); and **nothing in a live session consults RPE at all** (`BF-220`, shipped #1993).
  **`BF-218` was lost for a week** — pushed to a branch whose PR had auto-merged three minutes
  earlier — and is restored there; its arithmetic predates `BF-221` and needs re-measuring.

- [`2026-09-15-bf163-intensity-chip-load-only`](../../overview/history-2026-09-17-folded-1.md#2026-09-15-bf163-intensity-chip-load-only)
  — **BF-163 (2026-09-15): the intensity chip was correct and still had to change.**
  `intensityZoneForPct` reads %1RM only, so 72.5% → Hypertrophy is right by the band's own
  definition — while the chip's tooltip claimed `typically 8–12 reps` one line above a prescribed
  **2×6**, which the same table calls Strength. The tooltip now names its input
  (`— named from load alone`) rather than asserting reps it cannot see. **`zone.reps` is now unused
  and deliberately kept**: judging load *and* reps together is the better answer, needs the field,
  and is **Lane A's** (the band table is `packages/shared`). Note the two tables disagree —
  `goal-ranges.ts` calls 6 reps legal for hypertrophy, the display band calls it Strength.

- **[`2026-09-02-lb-47-deload-override-honesty`](../../overview/history-2026-09-10-folded-5.md#2026-09-02-lb-47-deload-override-honesty)**
  — **LB-47 (2026-09-02).** `deloadOverrideOutcome` and the card's `nothing-to-revert` copy. **Read
  this before reasoning about the `Full` override on a session-level deload:** the toggle is not
  rendered at all in that state (`phase: 'deload'` → `isDeloadActive` → `pre-workout-screen` gates the
  whole control on it), so an entry concluding "the override does nothing" has the measurement right
  and the mechanism wrong. What the fix corrects is a card that *claimed* a revert when
  `deloadRevertNames` and `deloadOverrideBlocked` both returned empty. Latent — it needs a
  prescription whose `deload` flag and `phase` disagree, 0 of 5 in production.
- **[`2026-09-01-phase-aware-volume-targets`](../../overview/history-2026-09-10-folded-5.md#2026-09-01-phase-aware-volume-targets)**
  — 🆕 **BF-59**: the Training card's weekly set targets are **derived** from `volumeLandmarks` scaled
  by the week's phase mix, not read from `program_volume_targets`. Read it before touching volume
  targets anywhere: the stored rows are now a **roster** and re-seeding their numbers recreates the
  second source of truth this removed, and **`signals.ts` still steers off the old stored number**, so
  the engine and the screen currently disagree.
- **[`2026-08-31-voice-filler-words`](../../overview/history-2026-09-10-folded-4.md#2026-08-31-voice-filler-words)**
  — 🆕 BF-66: `parseVoice` stripped every character outside `[0-9.\s kgreps×x]`, a denylist that keeps
  the `r` of `for` and the `es` of `times` — so **`60 by 6` and `60 at 6` worked and `60 for 6` and
  `60 times 6` did not**, and the owner's correct transcript came back in red as if it had been
  misheard. Replaced by a positive tokenizer (take the numbers and the unit/rep keywords, ignore the
  words between), so a phrasing works by construction rather than one stripped filler at a time. The
  seven existing tests all passed and none of them **could** have failed: every case was adjacent
  numbers or an explicit keyword. **Not device-verified** — no transcript has ever come out of
  Android's recogniser in any test, so the parser is proven on strings, not on speech; the press is
  W4 in [`device-verification-queue.md`](../../archive/device-verification-queue.md), sharing a sitting with
  LA-37.
- **[`docs/handoffs/handoff-2026-08-20-workouts-energy-accuracy-and-rpe-intake.md`](../../handoffs/handoff-2026-08-20-workouts-energy-accuracy-and-rpe-intake.md)**
  — 🆕 the workout-energy intake cluster (Q-391 · Q-419 · ~~Q-423~~ · Q-420 · Q-421 · Q-422), from one
  owner question about making the burn estimate more accurate. Records that `computeActiveEnergy`
  **already** calls the estimator per strength session and discards the split; that the done screen
  re-estimates on every RPE tap while the day budget hardcodes `'moderate'`; that per-set RPE is
  **prefilled** from the planned percentage (`clamp(floor(pct/10), 6, 10)`), so the rated sets are not
  all judgements and the 6 floor is a clamp; and that the ONNX energy model is vendored, downloaded
  and tested with **zero production callers**. Owner decisions recorded there and not to be
  re-litigated: no Oura models, and the rounded-mean derivation kept in set-RPE units.
- **[`2026-08-17-workout-select-empty-state`](../../overview/history-2026-09-10-folded-1.md#2026-08-17-workout-select-empty-state)**
  — 🆕 Q-451: `/workout-select` with no program rendered the carousel anyway (position-0's palette
  emoji standing in for absent content) under a **Start Workout** button that short-circuited on the
  missing `currentSession` and did nothing. Now three states, not one — the new `programLoaded` flag
  is what separates "no program" from "still loading", and it is deliberately never set in a
  `finally`, so a failed load holds the skeleton rather than claiming the account has no program.
  **Observed working but not guarded**: the E2E harness has one seeded account and it has a program.
  That gap is **Q-352**. The sweep also cleared Home's `recommendation-card.tsx:281`, which has the
  same `x && f(x)` shape but is inside a `displaySession ?` branch — redundant, not a bug.

- Cross-domain, but the deload work lives here:
  [`docs/handoffs/handoff-2026-08-11-platform-queue-drain-deload-coverage-coach-charts.md`](../../handoffs/handoff-2026-08-11-platform-queue-drain-deload-coverage-coach-charts.md)
  (Q-175 — a confirmed deload **week** never reached the AI-dynamic prescription, the second of the
  app's two deload entry points; and **Q-185**, still open, which the fix exposed: the reduction
  lives inside `if (aiDrivesLoad)`, so an exercise the prescription does not name is not reduced by
  either entry point).
- Handoffs: `ls docs/handoffs/handoff-*-workouts-*.md` — most recently
  [`docs/handoffs/handoff-2026-08-17-workouts-owner-bug-batch-deload-fallback.md`](../../handoffs/handoff-2026-08-17-workouts-owner-bug-batch-deload-fallback.md)
  (Q-310 root-caused and queued — the ai_dynamic generic fallback's hardcoded `isDeloadActive:
  false`; also shipped the warm-up timer label fix, PR #1350. Q-245/246/247/248, filed earlier in
  the same owner-bug-batch thread, were picked up and shipped by other sessions before this handoff
  was written — see #1375/v1.317.0 and v1.317.1). Before that,
  [`docs/handoffs/handoff-2026-08-05-workouts-measured-warmup-preset-scaling.md`](../../handoffs/handoff-2026-08-05-workouts-measured-warmup-preset-scaling.md)
  (Q-83 **built** — the measured warmup median is now capped at 20% of the budget, but only when
  today's budget is below the session's own configured length; carries the sandbox traps for probing
  the AI time-budget path, and why an ungated cap is wrong. Produced **Q-85**: rest, not warmup,
  dominates a short budget). That superseded
  [`docs/handoffs/handoff-2026-08-05-workouts-time-budget-and-cadence-backlog-planning.md`](../../handoffs/handoff-2026-08-05-workouts-time-budget-and-cadence-backlog-planning.md)
  (the same work, triaged and queued but not yet built). Before that,
  [`docs/handoffs/handoff-2026-08-03-workouts-auto-apply-phase-transitions.md`](../../handoffs/handoff-2026-08-03-workouts-auto-apply-phase-transitions.md)
  (auto-apply set a status but never called `advancePhase`, so four of five session types sat in
  accumulation since June against prescriptions already written at intensification loads — fixed in
  #1025 / v1.252.0; carries the prod-audit evidence, the local test-env traps, and why deloads and
  ceiling-forced transitions still ask). Plus
  [`docs/handoffs/handoff-2026-07-29-ai-prescription-engine.md`](../../handoffs/handoff-2026-07-29-ai-prescription-engine.md)
  and [`docs/handoffs/handoff-2026-07-29-ingest-and-records.md`](../../handoffs/handoff-2026-07-29-ingest-and-records.md),
  both written before the domain went into handoff filenames.
  Also [`docs/handoffs/handoff-2026-08-24-workouts-review-sweep-40-write-surface.md`](../../handoffs/handoff-2026-08-24-workouts-review-sweep-40-write-surface.md)
  (Review sweep 40 — three program-config write paths accepted a progression-style id owned by another
  user while the `PUT` twin of one refused the identical value; all three fixed, RV-32…RV-34, and the
  write-up's FK inventory names the 23 edges still unprobed).
  Also [`docs/handoffs/handoff-2026-08-02-cross-owner-bug-batch-investigation.md`](../../handoffs/handoff-2026-08-02-cross-owner-bug-batch-investigation.md)
  (Q-38 — a phase transition emptying the prescription card permanently), filed under `cross` because it spans five pillars.
  Also [`docs/handoffs/handoff-2026-08-03-cross-owner-bug-batch-triage.md`](../../handoffs/handoff-2026-08-03-cross-owner-bug-batch-triage.md)
  (Q-63 — skip button needs a confirm; Q-64 — voice logging dead on the APK; Q-65 — PiP missing the
  rest countdown on the exercise-summary screen), same reason.
- Journal: `grep -rl 'workout\|prescription\|1RM' docs/overview/entries/` — including
  [`2026-09-27-rv219-day-workout-card.md`](../../overview/history-2026-09-28-folded-1.md#2026-09-27-rv219-day-workout-card)
  (RV-219 ② — the Day card's exercise name wraps instead of cutting the distinguishing words; why
  shrinking the icons was ruled out by the 48 px tap-target floor; and why the "0 kg" half needs a
  field on `day-log`, since `DayExercise` carries no `exerciseType` and nothing resolves one
  client-side),
  [`2026-09-27-rv214-session-card`](../../overview/history-2026-09-28-folded-1.md#2026-09-27-rv214-session-card)
  (RV-214 ①③④ — three surfaces printed `session.icon` as text because they bypassed the map A-7's
  comment said everyone used; plus why the check is keyed narrowly, and what ②⑤ still need),
  [`2026-09-27-rv202-label-the-numbers-source`](../../overview/history-2026-09-28-folded-1.md#2026-09-27-rv202-label-the-numbers-source)
  (RV-202 ③ — the pre-workout list names which day its numbers came from; and `LB-165`, the
  five-link trace showing RV-202 ①'s rules fallback reaches no screen at all, so the ~30 s
  "Preparing your AI workout…" wait it was written to remove is still there),
  [`docs/overview/history-2026-07-28.md`](../../overview/history-2026-07-28.md)
  and [`docs/overview/history-2026-08-07.md`](../../overview/history-2026-08-07.md)
  (Q-115-followup — the sore-muscle check-in now predicts and warns about a whole-session deload
  escalation instead of always promising a narrow one).
  Also [`docs/overview/history-2026-08-07.md`](../../overview/history-2026-08-07.md)
  (Q-109 — Home's manual Deload choice now actually reduces the prescribed load on an AI-dynamic
  session instead of only tagging cosmetic metadata).
  Also [`docs/overview/history-2026-08-07.md`](../../overview/history-2026-08-07.md)
  (Q-106 — the home "Recommended Today" card's memo now recomputes once the `workout-data:all`
  batch actually populates its `workout-card:<id>` cache entry, instead of freezing on "Last: —").
  Also [`docs/overview/history-2026-08-04.md`](../../overview/history-2026-08-04.md)
  (Q-117 — confirming an early deload and logging an injury both now invalidate the caches that
  hold today's plan, and the injury fingerprint reaches the server-side re-evaluation skip check
  too; previously up to 6 hours stale on both counts).

## Gotchas specific to this domain

- **A prescribed set is scored against the bar it was given, not its planned % (issue 2200,
  batch ms44).** The bar is `mroundStepUp(basis × pct/100, step)`, a ceiling round; dividing by the
  planned pct credited every exactly-hit set with the round-up (27.5 × 10 at 70.5 % of 36.5 stored
  39.0). `withPrescribedBars(style, bars, basis)` attaches the stored bar (`planned_weight_kg`) and
  the basis to the style; `estimateOneRm` then uses the bar's real share, but only when that bar is
  what rounding `basis × pct` up could have produced — a stale or foreign bar falls back to the
  planned pct. Every estimate path must pass both: the device (`styleWithPrescribedBars`), the live
  readout (same), the server log (`prescriptionBasisKg` in the payload, else the last real 1RM before
  the log via `getPrescriptionBasisBefore`, which is all a stranded replay has) and the edit path
  (stored bars + `getPrescriptionBasisBefore`). Rows before #2445 have no bar and score as before.
- **A styleless working set is undiscounted; baseline and bodyweight sets keep the AMRAP discount
  (issue 2357 reversed Q-304).** The discount is a straight line between its anchors (issue 2193),
  and above 30 reps a set counts at 30 on every path. **Stored bodyweight estimates keep the old
  stepped encoding** (past rows are not rewritten), so `repMaxFromAmrapOneRm` reads both; a few
  legacy values equal a lower rep count's current value (10 reps then = 9 reps now at bodyweight)
  and read one rep low. Prefer the logged reps (`bodyweightRepMax({ storedReps })`) wherever you
  have them.

- **Every exercise PICKER filters `mergedInto` itself (RV-51).** `listExerciseLibrary` is
  deliberately unfiltered — the catalogue is global and other consumers resolve metadata for rows
  another user still has logged — so a picker that forgets offers duplicates. `generate-program`,
  `builder-chat` and `builder-review.tsx` all filter it now. **Do not rely on an empty equipment list
  to hide a merged row**: that was excluding only two of production's four merged rows, and the other
  two were being offered beside the canonical rows they were merged into. A merged row with equipment
  is the shape a test fixture needs; an unlabelled one passes against a broken filter.
  ([`2026-09-18-lane-a-rv51-merged-duplicate-exclusion.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-18-lane-a-rv51-merged-duplicate-exclusion))
- **A missing day in `trainedDays` reads as a REST day, not as missing data (BF-176).** The streak
  loop walks back 365 days; if the supplier sends fewer, every day past its window looks like rest
  and three of them break the streak. The failure is not an under-count by the difference — **the
  number becomes a property of the window**, sliding as the edge moves, so it can go DOWN on a day
  the lifter trained. `STREAK_LOOKBACK_DAYS`
  (`packages/shared/src/workout/streak-window.ts`) is shared by both sides for that reason. **Two
  streak implementations exist and they are different quantities:** `computeStreak`
  (`lib/achievements.ts`) counts **training days** with a `maxRestGap`; the home loop counts
  **calendar days spanned** (`1 + consecutiveRest`). Do not unify them to make them agree — it
  silently changes what the number means.
  ([`2026-09-18-lane-a-bf176-streak-window.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-18-lane-a-bf176-streak-window))
- **The leaderboard's streaks are deliberately UNBOUNDED, and must stay that way (LA-117).**
  `app/api/friends/leaderboard/route.ts` reads every trained day with no day filter, because
  `allTimeStreak` promises all-time and any window caps it — 365 would cap it just as the old 90
  did. `weeklyStreak` on the same route reads the same day list, so a bound there silently caps two
  fields, not one. Chosen over renaming the field only after measuring the scan (`workout_sessions`:
  133 rows / 96 kB whole-database, indexed on `(user_id, started_at)`). If the app ever grows a real
  user base, bound it on **rows** and rename the field rather than reinstating a day window under a
  name that promises all-time.
  ([`2026-09-18-lane-a-la117-leaderboard-all-time-streak.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-18-lane-a-la117-leaderboard-all-time-streak))
- **One query attributes sets to muscles — go through it (LA-118, #2420).** `muscleAttributionRows`
  in `lib/data/postgres/slices/periodization.ts` takes local-date
  `{ from, to (inclusive), tz, dateColumn, programId?, measure: 'sets' | 'tonnage', weekAnchor? }`.
  `dateColumn` and `programId` are parameters because they are what four separate copies used to
  disagree about while every one of their comments claimed they matched. **State both at the call
  site:** `started_at` only when the unit being measured is a programme session (that is
  `getWeeklySetsByMuscleGroup`, whose callers grade a week against that programme's targets),
  `logged_at` for anything per-day; and a `programId` only when a previous programme's sets should
  vanish. `weightedSetsByMuscle` sums its `'sets'` rows per muscle. For a windowed per-muscle set
  count from a client, the route already exists: `GET /api/muscle-sets?from=&to=`. The muscle-tonnage
  trend is no longer a separate copy: since #2542 `/api/muscle-tonnage-trend` reads
  `getMuscleTonnageByWeek`, which is the same query with `measure: 'tonnage'` and weeks anchored on
  `from`.
  ([`2026-09-18-lane-a-lb111-muscle-sets-window.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-18-lane-a-lb111-muscle-sets-window))
- **Muscle names are matched through `muscles.ts`, never compared raw (BF-171).** `normalizeMuscle`
  folds synonyms (`core` → `abs`, `quadriceps` → `quads`) and `moodMuscleMatches` expands a broad
  check-in pill to the catalogue muscles it covers — **`Back` is a pill and is not a muscle**; the
  library has `lats`, `upper back` and `traps`. `sessionRecoveryScore` was the one consumer of seven
  matching raw, so a sore `Back` moved every score by zero and a `core` assignment missed its own
  recovery entry. **A miss in `recoveryPct` returns 100**, which is what makes this class expensive:
  a synonym mismatch is indistinguishable from a fully rested muscle. Before adding a seventh
  comparison, check `muscles.ts` — its own header records cleaning up a hand-rolled synonym list once
  already.
  ([`2026-09-17-lane-a-bf171-muscle-name-matching.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-17-lane-a-bf171-muscle-name-matching))
- **A pre-selected check-in answer is not evidence, and the scorer must not treat it as such
  (BF-173).** `suggestedSoreMuscles` pre-ticks any muscle trained within 48 h and under
  `RECOVERED_PCT` — it reads the recovery model. `sessionRecoveryScore` reads that same model, so
  clamping an accepted suggestion counts one fact twice, and because the clamp is a flat
  `min(pct, 40)` the second count also deletes the ordering the first one computed. Ticks now carry
  provenance (`mood_logs.suggested_sore_muscles`, migration 276) and only lifter-added ones clamp.
  Two things to keep straight: **NULL is "unknown", not "none"** (a pre-276 row scores the old way),
  and **the clamp being dormant is the correct end state**, not a regression to repair — an owner who
  accepts the pre-selection produces no lifter-added ticks, and the recovery pct already carries the
  fact. The soreness-driven deload is a separate path: `computePerExerciseDeload` reads
  `soreMusclesInSession` straight from the mood log and never touches the clamp.
  ([`2026-09-17-lane-a-bf173-sore-provenance.md`](../../overview/history-2026-09-21-folded-1.md#2026-09-17-lane-a-bf173-sore-provenance))
- **Bodyweight exercises have bitten repeatedly** — two incommensurable 1RM eras produced a
  phantom +40% Pull-Up PR; sets counted as zero volume; a prescription was recorded that was never
  given. Any load maths must ask whether the exercise is bodyweight.
- **A stored `estimated_1rm` is not always kilograms.** For a bodyweight exercise it is a
  `BW_REF`(100)-relative index — a monotone function of reps and added load. Two consequences that
  are easy to get backwards, and both have shipped as bugs:
  1. **Never `max()` across records without filtering by basis.** In production a pull-up (118) and
     a hanging leg raise (128) outrank a real 96 kg bench press, so a plain max picks the wrong
     exercise, not merely the wrong label. Use `pickHeadlinePersonalRecord`
     (`@trainingai/shared/1rm`).
  2. **Render through `displayOneRm`/`describePersonalRecord`, never a hardcoded `kg`.** Every
     surface that shows a stored 1RM resolves its unit there. **Sweep the derived fields too** —
     `target80` is `estimated1rm * 0.8` and inherits the same basis; v1.252.4's sweep grepped only
     for `estimated1rm` and missed a third site (`overview-screen.tsx:484`, fixed in v1.252.5).
     Note two `target80` sites are guarded by an earlier `isBodyweight ? null :` short-circuit in
     the same ternary chain rather than an explicit check — grep alone will read them as unguarded.
  The *trend* is fine and must stay in stall/trend judgement — more reps reads as up. Only the
  absolute value needs the basis. ([`2026-08-03-year-review-bodyweight-1rm.md`](../../overview/history-2026-07-30.md))
- **1RM lives in `packages/shared/src/1rm.ts` only.** Divergent client/server/edit-path copies once
  inflated PRs.
- **`useFor1rm: false` on every set of a style is ambiguous on its own — don't rely on it to mean
  "exclude everything."** `calculate1RM`'s selection logic falls back to "use all sets" whenever
  none is marked `true`, because some real progression styles (e.g. "General") store `false` on
  every set and are still supposed to compute a normal estimate from all of them. A deload needs to
  exclude its sets unconditionally, which `useFor1rm` alone cannot express — use `estimateOneRm`'s
  explicit `deloaded` option instead (short-circuits to a zero estimate before either formula runs).
  Found because the obvious `useFor1rm: !presc.deloaded` fix silently didn't work (Q-115,
  [`docs/overview/history-2026-08-04.md`](../../overview/history-2026-08-04.md)).
- **A deload signal set on `AiPrescriptionExercise` needs to reach `estimateOneRm`'s `deloaded`
  option at every construction site** — `buildWholeSessionDeloadPrescription` once built exercises
  with no per-exercise `deloaded` flag at all (only a prescription-level boolean nothing downstream
  read), silently bypassing the 1RM gate, the client's PR-flash gate, and the server's
  `shouldCountTowardPr` simultaneously. New deload-construction paths must stamp `deloaded: true` on
  each exercise, not just at the prescription level.
- **A manual UI toggle (`aiDeload`) is not automatically wired into an AI-driven prescription's
  actual numbers just because a static-progression-style equivalent exists.** Home's manual Deload
  choice set `sessionPhaseStatus.isDeloadActive`, which `deloadAwareStylePhase()` reads — but that
  function is bypassed entirely once `aiDrivesLoad` is true, so `buildWorkoutExercises` applied the
  stored AI prescription unconditionally with zero reference to the manual flag, silently no-op'ing
  the toggle on every AI-dynamic session (the normal state for this program). Fixed by reading
  `aiDeload` inside the `aiDrivesLoad` branch and applying `deloadOverrideForGoal()` directly, skipped
  when the exercise is already auto-deloaded (`p.deloaded`) so the two reductions don't compound
  (Q-109, [`docs/overview/history-2026-08-07.md`](../../overview/history-2026-08-07.md)).
  Any future manual override of AI-driven behaviour needs the same check: does the flag actually
  reach the branch that's live, or only a parallel mechanism that AI-dynamic mode bypasses?
- **…and there are TWO deload-confirmation entry points, so fixing one leaves the bug alive.** The
  Q-109 fix above covered the pre-workout toggle (`?aiDeload=1`) only. Home's "Take deload week now"
  writes `programs.earlyDeloadWeekStart` and passes no param — and `isDeloadActive()` needs a
  `ProgramPhase` to consult, which an `ai_dynamic` program does not have — so a confirmed deload
  *week* still produced full-intensity numbers for seven days. `isEarlyDeloadWeek()` now answers the
  window without a phase, both `workout-data` paths surface it, and the builder reads
  `aiDeload || isDeloadActive` (Q-175,
  [`docs/overview/history-2026-08-08.md`](../../overview/history-2026-08-08.md)).
  **Q-185 is closed** (this line previously said "still open"): the un-prescribed branch below the
  `if (aiDrivesLoad)` block reduces an exercise the prescription does not name — every accessory,
  and every session with an expired prescription — verified in source and on the dev server
  2026-08-17.
- **…and there is a THIRD deload path, which no user confirms at all.** The two above are both
  things the owner *chose*. The AI periodization engine also picks `phase: 'deload'` itself off
  accumulated fatigue, and because nobody confirms it, it reaches neither branch — it lands in
  `/api/workout-data`'s ai_dynamic catch-all, which hardcoded `isDeloadActive: false` while
  title-casing the *same* `aiPeriodizationState.phase` field into the header label "Deload". So the
  session announced a deload and prescribed full weights, and the fatigue that triggered it never
  cleared, so another deload kept being recommended. Both copies of that branch now call
  `aiDynamicFallbackPhaseStatus()` (Q-310,
  [`entries/2026-08-17-ai-dynamic-deload-fallback-not-flagged.md`](../../overview/history-2026-09-10-folded-1.md#2026-08-17-ai-dynamic-deload-fallback-not-flagged)).
  Two lessons worth carrying: a **catch-all branch whose comment says what it cannot see** is where
  to look first — the comment above this one read "not baseline, not deload" — and a phase **label**
  derived from the same field as a phase **flag** will not disagree visibly, so the label is not
  evidence the flag is right.
- **The server's PR gate does not depend on `/api/workout-data` being right.** `logExerciseFromPayload`
  reads `session_periodization` itself and stamps `currentPhaseType = 'deload'` independently, so a
  wrong `isDeloadActive` on the route corrupts the **client's** optimistic 1RM/PR badge and the local
  SQLite copy, not `personal_records`. When triaging a "phantom PR" report, check which of the two
  you are looking at before reaching for a corrective migration — Q-310's production check found the
  server side clean.
- **A `memo`'d component that does its own `readCacheSync('workout-card:<id>')` read inside render
  goes stale the moment `workout-data:all`'s batch fetch seeds that cache key — three independent
  sites have shipped this exact bug (Q-89 `workout-select-content.tsx`, Q-91 a sibling card, Q-106
  `RecommendationCard`).** `setCached` is a side effect outside React state; a memo compares props,
  not cache contents, so a card whose first render lands before the batch resolves freezes on
  whatever it read at that first render (usually "—") for the rest of the visit. The fix is always
  the same shape: an epoch counter (`dataEpoch`/`workoutCardEpoch`) bumped in the batch's `onData`
  callback, threaded in as a prop, and added to a `useMemo` wrapping the cache read (with an
  `eslint-disable-next-line react-hooks/exhaustive-deps` on the deps line, since the epoch is a
  proxy dependency the linter can't infer). Any new card doing a raw `workout-card:<id>` read needs
  this pattern from the start, not bolted on after an owner report.
- **Submit/complete needs an in-flight guard** — five rapid taps once fired four
  `complete-workout` POSTs.
- **Never delete-and-reinsert program rows** — `ON DELETE SET NULL` wiped session identity on every
  config save across four deploys. Upsert in place and round-trip DB ids.
