# Platform — domain index

**Owns:** the infrastructure every pillar depends on — offline sync and the outbox, the local
SQLite store, the client cache, Postgres/Drizzle and migrations, auth and security, AI
infrastructure (chat, tool calls, rate limits), notification transport, the admin surfaces, and CI
and dependency hygiene.

**Test for whether something belongs here:** would the bug exist for every domain equally? A wedged
outbox, a missed cache invalidation, migration drift, an auth hole — those are platform. A wrong
sleep score is not.

## Code

| Area | Where |
|---|---|
| Sync & outbox | `packages/shared/src/sync/`, `lib/local-store/`, `lib/data/postgres/adapter.ts` (`pushMutations`) |
| Cache | `lib/sqlite/cache.ts`, `lib/cache-groups.ts`, `packages/shared/src/cache-ttl.ts` |
| Data access | `lib/data/repository.ts`, `lib/data/postgres/` (schema, migrations, client) |
| Auth & security | `auth.ts`, `lib/security/`, `packages/shared/src/validation/`, `packages/shared/src/validators/` |
| AI | `lib/ai/`, `lib/ai-chat/` |
| Background & SW | `lib/background/`, `lib/sw/`, `app/sw.js/route.ts` |
| Admin & ops | `lib/admin/`, `app/admin/`, `lib/export/`, `scripts/` |
| User preferences (server-authoritative) | `packages/shared/src/user/preferences.ts`, `app/api/user/preferences/route.ts`, `users.preferences` JSONB (mig 206) |
| Account deletion (#2120) | `lib/data/postgres/slices/account-deletion.ts` (`deleteAccount`, `OUTSIDE_THE_CASCADE`), `app/api/account/route.ts`, `lib/account/delete-account.ts`, `components/more/delete-account-sheet.tsx`, migration `202610060645_account_deletion_fk_rules.sql`; schema-derived test `lib/data/postgres/__tests__/account-deletion.test.ts` |

**[`docs/module-map.md`](../../module-map.md) is this pillar's real index** — §0 (there is **no cron
layer**) through §16. Read it before building any shared helper.

## Reference docs

- [`docs/assistant-and-gym-camera-plan.md`](../../assistant-and-gym-camera-plan.md) — **2026-12-27, parked: how the owner's own assistant and a gym camera should work with the app.** The rule (the app decides, the assistant explains), what to build in what order, what was refused, and the first evening's camera test.
- [`docs/architecture/scoring-layers-and-data-inputs.md`](../../architecture/scoring-layers-and-data-inputs.md) — **2026-10-11: the overview for the native move.** Device data is server-first and typed data is device-first; native services authenticate with the WebView cookie today; the API is unversioned; shared code is mostly portable. Section 12 lists what a native app has to keep.
- [`docs/data-residency.md`](../../data-residency.md) — **2026-10-07: where every table lives.** All 107 Postgres, 42 JS SQLite and 3 native tables, each with its class (device-first, server-first mirror, server-only, and so on), writer and reader, tombstone, export and account-deletion status. CI fails a new table that has no entry (#2489). Read it before adding a table or a delete path.
- [`docs/admin-actions.md`](../../admin-actions.md) — **2026-10-06: every admin, maintenance and debug button**: what it calls, its scope, whether it is safe to repeat, its auth and danger, and which ones an agent may run (#2381). Found the one-tap ring-key delete (#2382) and six misbehaving actions (#2383).
- [`docs/architecture/adaptive-scoring.md`](../../architecture/adaptive-scoring.md) — **2026-10-05: scores that learn the person** — any new signal declared once, baselines at hour/week/month/season scale, scores as per-person configuration, and an insights engine ("how does X affect you") with accuracy guards. Epic #2321.

- [`docs/owner-manual.md`](../../owner-manual.md) — **2026-10-05: the owner's manual for the release train.** The switch-over steps in order, renaming the repository (including the local clone), bringing in a second contributor, the weekly routine, rollback / hotfix / broken-CI procedures, and who does what across the three remaining agents.
- [`docs/local-agent-environment.md`](../../local-agent-environment.md) — **OR-194, 2026-09-27: running an agent on a persistent local machine.** One worktree and one database per lane, `pnpm db:rebuild` at session start, why `.env.local` there holds production URLs, and the Windows gotchas (build script, orphaned dev server; the nine Windows-only test failures were fixed by LA-163).
- [the archived backlog](../../archive/implementation-backlog-2026-10-05.md) **RV-143 (2026-09-23)** — `next-item.js --sittings` never consults `Gate:`, so **24 entries that are blocked ON the device agent are invisible TO it**, parked from both implementer lanes at the same time. Includes Q-51 and BF-22. The cause is a role that changed a field's meaning: before the DV role existed, `Gate: device` meant *wait for the owner*, so excluding it was right; now it means *the DV agent can unblock this*, which makes it more urgent than a `Verify:`, not less. Carries a triage of all 24 and an explicit warning against bulk-converting them to `Verify:` — that field means **shipped**.
- [`docs/device-agent-probe-checklist.md`](../../device-agent-probe-checklist.md) — **Part B added 2026-09-23: the performance half** (P11–P16), filed as RV-137…RV-142. Cold start and per-tab time-to-interactive, Q-51's lone 1086 ms `/workout` mount turned into a distribution, the per-screen network waterfall and its **chain depth** (invisible to any source-reading sweep), main-thread long tasks, path structure including **what a tab-shell teardown actually costs** (RV-110 counts 37 sites and has no number), and whether a long session slows down (the timing half of RV-133, which together decide BF-22). Cold start is measurable now because `performance.getEntriesByType` survives the page's life, so attaching *after* a normal cold start loses nothing.
- [`docs/reviews/2026-09-24-sweep-59-queue-against-code.md`](../../reviews/2026-09-24-sweep-59-queue-against-code.md) — **sweep 59, 2026-09-24: the implementer queue re-read against code, and DV-14 reproduced.** Of 59 READY entries, 5 are already shipped, 2 are wrong as written and 7 cannot be started (RV-189). Production was 22 merges behind. A local 3 GB heap cap reproduces Railway's exact failure; the changelog is not the driver, and the Sentry wrapper is. RV-188 heads Lane A.
- [`docs/reviews/2026-09-24-sweep-60-security-and-privacy.md`](../../reviews/2026-09-24-sweep-60-security-and-privacy.md) — **sweep 60, 2026-09-24: security and privacy.** Ten entries. RV-191 (HIGH): the feedback screenshot is opened as a URL in the admin panel. RV-190: admin query session state persists on the pool (reproduced locally). RV-192: unverified registration. RV-196: the ring-key plugin boundary. RV-199: three owner privacy questions. Nothing was probed on production.
- [`docs/reviews/2026-09-25-sweep-61-ai-to-logic.md`](../../reviews/2026-09-25-sweep-61-ai-to-logic.md) — **sweep 61, 2026-09-25: where AI can be replaced with logic.** 121 calls in 30 days, which is cents, so the case is offline use and correctness. Entries RV-200 to RV-204.
- [`docs/reviews/2026-09-25-sweep-62-dv-design-capture.md`](../../reviews/2026-09-25-sweep-62-dv-design-capture.md) — **sweep 62, 2026-09-25: a design and feel pass for DV.** Probes P23 to P28 cover a screen gallery sent to a private Artifact, tap latency, scroll frames, keyboard occlusion, a token census and a motion inventory. The work is RV-205.
- [`docs/reviews/2026-09-24-sweep-58-rules-and-performance.md`](../../reviews/2026-09-24-sweep-58-rules-and-performance.md) — **sweep 58, 2026-09-24: the unmechanised rules, and where the time goes.** RV-180 is the likely cause of DV-13: `resolveDsToMs` re-sorts 12,396 anchors per row. RV-181: one HR query is 51% of all DB time. RV-171: a failed load deletes every saved dietary restriction. RV-172: the sync pull nulls supplement dose snapshots. RV-186 is the device agent's baseline sitting.
- [`docs/reviews/2026-09-24-sweep-57-data-census.md`](../../reviews/2026-09-24-sweep-57-data-census.md) — **sweep 57, 2026-09-24: a census of the owner's production data.** Every daily series was checked for gaps, duplicates, stuck values and cross-table contradictions. Most are clean, and the clean list is recorded. Seven new entries (RV-163 to RV-169). RV-159 is answered as a body-comp re-stamp. The history-row policy is finally one owner question (RV-170).
- [`docs/reviews/2026-09-24-sweep-56-reads-nobody-ran.md`](../../reviews/2026-09-24-sweep-56-reads-nobody-ran.md) — **sweep 56, 2026-09-24: the reads nobody ran.** Of 105 entries waiting on a query or a re-measure, about 33 could be answered with one SELECT today, and 23 of those answers changed the entry. The headline: **12 of 27 recent nights are missing from `sleep_sessions`** (PS-17). Also found: an unattributed rewrite of 106 stored score rows (RV-159), and five pass tests blocked by a baseline re-derive that has never run (RV-161). RV-162 proposes a `Due:` field so an owed read fires on its date.
- [`docs/reviews/2026-09-24-sweep-55-device-verification-debt.md`](../../reviews/2026-09-24-sweep-55-device-verification-debt.md) — **sweep 55, 2026-09-24: the device checks nobody can see.** 155 Known-Issues rows say "NOT device-verified", and `next-item.js` never reads `projectOverview.md`, so DV has never seen any of them. The rows split into about 60 checks the phone alone can run (RV-155, six stations), about 55 that need the owner (RV-157, six sittings) and about 30 already answered (RV-156). `docs/archive/device-verification-queue.md` has only 5 live rows of 41 and should retire. Production reads settled five rows outright and answered Q-270's owed read: OTS is refused `insufficient_met` on 20 of 20 days. The guard is RV-158.
- [`docs/reviews/2026-09-23-sweep-54-reading-the-instruments.md`](../../reviews/2026-09-23-sweep-54-reading-the-instruments.md) — **sweep 54, 2026-09-23: what the instruments already recorded**, rather than what the source implies. Two findings of one shape — an instrument answered and the doc that directs people still states the question. **BF-110's reading is in** (25 `recheck stuck`, **0** `resized`, **0** `dom-lost` across 62 reported resumes) so the fix is native by the module's own criterion, but its `Keep:` still says the reading is owed, which parks it in KEEP as *"not new work"* (RV-135); the blank resume has tripled since sweep 50. **CLAUDE.md's fetch-once rule was 19 wrong** — it claimed 19 can-bite sites where the script's baseline has said **0 since 2026-08-19**; corrected in place, and it had propagated into RV-125. Measured healthy: DB **232 MB / 1.53 MB per day**, on trend; no fault of the owner's in 7 days that is not `bf110`.
- [`docs/device-agent-probe-checklist.md`](../../device-agent-probe-checklist.md) — **what the device-verification agent should instrument, and what to send back (2026-09-22).** Ten probes for the things only CDP can answer, which is exactly what every Review sweep ends on (*nothing was rendered or reproduced*): counting requests after a write to decide the Q-402 shape mechanically (P1), a `window.fetch` census over a fixed walk to find which effects never re-run inside the persistent shell (P2), the local-store write path that `getLocalStore` returning null makes untestable in the sandbox (P3), computed-style enumeration at 384 px (P4), transition frame capture for RV-113/114/115 (P5), and an offline pass (P8). **Its contract is that every probe returns a number, a list or an artifact** — "looks fine" cannot be filed as an entry. Complements the owner's tap-list in `device-verification-queue.md` rather than repeating it.
- [`docs/superpowers/plans/2026-09-15-trainer-role.md`](../../superpowers/plans/2026-09-15-trainer-role.md)
- [`docs/reviews/2026-09-22-sweep-53-stale-surfaces-and-movement.md`](../../reviews/2026-09-22-sweep-53-stale-surfaces-and-movement.md) — **the user-visible sweep, 2026-09-22** (RV-103…RV-122), on the angles the owner named. **His report was a RE-report:** BF-177's docblock already quotes him on the same symptom, and its fix is `cachedFetch(...).catch(() => {})` with no `onError` — dead per RV-84 — so any failure leaves the pre-meal budget in place with no retry and nothing on screen (RV-103). **The asymmetry that proves the class:** deleting a food refetches the weekly chart, adding one does not, and the delete site calls itself *"BF-177's third site, which that entry did not name"* (RV-104), plus four more stale surfaces (RV-106…RV-109). **Why the guard missed them:** `check-fetch-once-effects.js` matches only `useEffect(…, [])`, and inside the persistent shell `[userId]`/`[today]` never change either (RV-105). **Movement:** 37 cross-tab `router.push` sites against 5 `navigateToTab`, Home doing both on adjacent lines (RV-110); back during the barcode scanner discards the whole Log Food flow (RV-111). **Consolidation:** two Home widgets answer one question from one cache key — the Q-401/Q-415 shape (RV-116); `aiVolume` is built, unreachable and unfiled (RV-120).
- [`docs/reviews/2026-09-15-base-data-reachability-and-composites.md`](../../reviews/2026-09-15-base-data-reachability-and-composites.md) — **base data reviewed against Health Connect, score reachability measured, and four composite metrics, 2026-09-15** (TN-42/43/44). **Readiness has never reached 90 in 62 days** — the `temperature` contributor is scored closer-better and its baseline is miscentred, so 100 is unreachable by construction (TN-6/BF-13). ⚠ **Retires "skin temperature has no second source"**: Health Connect defines `SkinTemperatureRecord` and `HeartRateVariabilityRmssdRecord`, so the ring-only list is about our read list and the user's device, not the platform.
  — **BF-9, the trainer role.** A trainer relationship table beside `friendships`, the friendship
  consent handshake copied as-is, and workout programs only (meal plans deferred by the owner).
  **Read §2 before writing any code**: the obvious implementation reproduces RV-42 — a trainer-authored
  program referencing the trainer's own progression style is a cross-account row reference on an
  `ON DELETE SET NULL` foreign key. The plan's answer is copy-on-assign. Not built; the merge is
  owner-gated as an authorization change.


- [`docs/reviews/2026-09-15-pillars-against-the-connector-guide.md`](../../reviews/2026-09-15-pillars-against-the-connector-guide.md) — **the pillars audited against the connector guide's own invariant, 2026-09-15** (TN-37). **The input layer holds** — `body_metrics` carries a per-field `source_map` resolved by `SOURCE_RANK`, measured at 16 fields across two live sources over 30 days. **§5.4's invariant does not**: *"every calculation reads generic tables, never a device-specific one"*, while `readiness-payload.ts:278-291` reads four device-specific stores and **~20 payload fields never pass the normalise layer**. ⚠ Latent rather than live — `oura_daily`'s recent scored columns are all NULL and Health Connect writes nothing today.
- [`docs/reviews/2026-09-15-every-metric-and-the-core-line.md`](../../reviews/2026-09-15-every-metric-and-the-core-line.md) — **every metric the app records, tiered by the cheapest device that can supply it, with three candidate core/adjustment lines costed against real weights, 2026-09-15** (TN-38 task C). **The line barely matters for Activity (63% → 100% core on a basic wearable), matters some for Readiness (35% → 66%), and is the whole question for Sleep (35% → 55% → 87%)** — 48 of sleep's 110 points sit in HRV, stages and restfulness. ⚠ Argues against putting sleep stages in the core: stage estimates differ wildly between devices, which reintroduces the incomparability the core exists to remove.
- [`docs/reviews/2026-09-03-fk-edges-meal-plan-cross-user-refs.md`](../../reviews/2026-09-03-fk-edges-meal-plan-cross-user-refs.md) — **the FK edges into user-scoped tables, 2026-09-03** (sweep 45, RV-42). The inventory is **31 edges, not the 27** sweep 40 counted, 20 with no `user_id` on the child — re-run the query in §2 rather than the remembered number. **Four nutrition edges hold, each proven with a control**: `food_logs.food_item_id`, `.meal_type_id`, `.saved_meal_id` (400, against a 201 control) and `supplement_logs.supplement_id` (404, against a 200). **RV-42**: `meal_plan_meals.saved_meal_id` and `.meal_type_id` take client ids with no ownership check through two routes. No name leaks — the read joins neither table — but both are `ON DELETE SET NULL`, so the referenced row's owner deleting their own saved meal silently nulled the other account's plan row, driven end to end. The workout and device edges are **untouched, not clean**.
- [`docs/reviews/2026-09-03-ownership-rule-a-and-body-supplied-ids.md`](../../reviews/2026-09-03-ownership-rule-a-and-body-supplied-ids.md) — **ownership rule (a) audited, and the id guard's blind spot, 2026-09-03** (sweep 43). **Rule (a) is CLEAN and now has the evidence it lacked** — all 21 unscoped child deletes across 12 functions are guarded, and both incidents the rule was written from are verified fixed end to end with the child rows counted: B forging A's progression-style id gets 404 and A's 3 `style_sets` survive; B forging A's saved-meal id gets 404 and A's item survives. Nothing outside `lib/data/postgres/` has the shape. **RV-40** is the defect one layer out: `invalidUuidResponse` is used by 27 route files, **27 of 27 dynamic `[id]` routes and zero body-id routes**, so `POST /api/progression-styles` answers a malformed body id with a **zero-byte 500** (on a route RV-33 already fixed for the ownership path) and `POST /api/workout-templates` with `500 Save failed`, while three siblings say `400 Invalid id`. Both also store the raw SQL in `error_events`. §6 records the probe traps, including a near-miss that read as a cross-user hijack and was not one.
- [`docs/reviews/2026-09-02-db-growth-archive-attribution.md`](../../reviews/2026-09-02-db-growth-archive-attribution.md) — **the DB growth is partly the archive the baseline predates, 2026-09-02 (BF-55, Q-283).** Total re-read at **200 MB** (down from 206 — migration 249 took the 21 MB index). `oura_raw_packed`'s **first pack is dated 2026-08-18, the same day as the 171 MB baseline**, and it has grown **18 MB / ~1.2 MB/day** since, never pruned — **~62% of the excess, and the ~0.4 MB/day expectation cannot have included it.** **Q-283 is stale by ~14×**: its one real candidate was already dropped, and excluding PKs/unique constraints the droppable remainder is **30 indexes / 800 kB**, 0.4% of the database. `stats_reset` is NULL, so the counters are lifetime — which strengthens "never scanned" and still does not make a constraint droppable. Records a fresh recurrence of the `n_live_tup` trap (**76** vs **1,072** real).
- [`docs/handoffs/handoff-2026-08-18-platform-database-reclaim.md`](../../handoffs/handoff-2026-08-18-platform-database-reclaim.md)
  — **the database reclaim, 2026-08-18.** 819 MB against a 500 MB target with an end-of-week deadline.
  Everything is built and merged — migration 193's index drop (136 MB, needs no press), the Q-541
  frame packer (~630 MB) and a `VACUUM FULL` route for `error_events` (49 MB) — but **the last two
  have never run against production**, because a sandbox session cannot authenticate there. Carries
  the paste-ready runbook, the three ways to unblock it, and what protects the run.

- [`2026-08-19-sandbox-energy-constants`](../../overview/history-2026-09-10-folded-2.md#2026-08-19-sandbox-energy-constants)
  — **`pnpm dev` could not render the energy screens at all, and CI could not tell you (Q-361).**
  `/api/nutrition/energy-balance` and `/api/body-metadata` answered **500 in every session** because
  the gitignored model constants are never on disk here; the boot delivery now falls back to the
  committed synthetic fixtures outside production. Records why each CI job missed it (build reads on
  first use, vitest already points at the fixtures, no E2E spec visits either screen) — and the
  caveat to carry forward: **the energy numbers a sandbox now shows are arbitrary**, so they verify
  plumbing and never a value.

- [`docs/handoffs/handoff-2026-08-17-cross-comprehensive-review-six-rounds.md`](../../handoffs/handoff-2026-08-17-cross-comprehensive-review-six-rounds.md)
  — the six-round comprehensive review (Q-271 … Q-308), its five findings that died on verification,
  the Q-number collision and the conflict-markers-on-`main` incident. **Also records that PR #1401 did
  not make the public-repo migration** and how to port it.
- [`docs/reviews/2026-08-25-railway-and-db-readings.md`](../../reviews/2026-08-25-railway-and-db-readings.md) — **Railway console + production DB readings, 2026-08-25** (**Q-549's premise is falsified**: `prod_DB` reads **423 MB flat** at 0.0 vCPU, not the 0.79 GB the entry's ~$7.87/month rests on — that average spanned the 2026-08-17 `disk_full` outage, and the entry's own prediction that 0.79 GB "will return" failed on a week-warm container. Recommends closing it; `max_connections = 500` is all that is left and it is a console setting. **Q-547's deploy-marker half corroborated** — the charted window holds five known merges, so it is the opposite of the quiet baseline still owed. Plus the DB growing **~1.6 MB/day against `CLAUDE.md`'s stated 0.4**, almost all `oura_raw_samples`.) **A trap recorded rather than fallen into:** the `/api/body-battery` fault stopped **18 minutes before its fix merged**, and TN-4's guard now swallows recurrences, so a zero `error_events` count proves nothing about it.
- [`docs/reviews/2026-08-18-cross-user-isolation.md`](../../reviews/2026-08-18-cross-user-isolation.md) — **cross-user isolation, driven with two real accounts, 2026-08-18** (**10 of 11 probes rejected by the route's own ownership check**, including logging a set into another user's session and completing their workout; **the enumeration control passed** — a nonexistent id and another user's id return byte-identical responses. Q-556 — `DELETE /api/activity-logs` returns `200 {"success":true}` for a row it did not delete; **verified not a leak**, the row is intact, but it is inconsistent with every sibling and a false 2xx confirms an outbox mutation away). **The first run reported eleven clean results and proved almost nothing** — six hit routes that do not exist, and an HTML 404 reads exactly like an access-control pass.
- [`docs/reviews/2026-08-18-offline-read-surfaces.md`](../../reviews/2026-08-18-offline-read-surfaces.md) — **offline read surfaces, driven for real, 2026-08-18** (**both paths work** once the SW controls the page: a reload serves the precached offline document, and an offline tab tap paints **2515 chars vs 2486 online, ~101%**. Q-555 — in the **uncontrolled** state, which is the first-ever load, the same tap is a **silent no-op**: no navigation, no offline page, no feedback). **Web only** — `cachedFetch` falls back to `localStorage` there, so the seed path was verified, not the native SQLite store.
- [`docs/reviews/2026-08-18-module-map-symbol-claims.md`](../../reviews/2026-08-18-module-map-symbol-claims.md) — **do the module map's `path → symbol` claims hold? 2026-08-18** (**yes — 110 of 110**, every claim names a symbol that exists in the file it is attributed to). Bounds the Q-554 worry: the never-built row was one row, not a pattern. Now ratcheted by `scripts/check-module-map-symbols.js`, step 43 of 43. **A correction worth keeping:** the first probe implied 38 broken paths, contradicting a check shipped an hour earlier — the probe was wrong (it omitted the `lib/…` → shared-package remap), and *a measurement that contradicts a green check is a bug in the measurement until proven otherwise*.
- [`docs/reviews/2026-08-18-orientation-index-paths.md`](../../reviews/2026-08-18-orientation-index-paths.md) — **the orientation indexes named paths that do not exist, 2026-08-18** (Q-554 — `module-map.md:232` carried a row for `lib/oura-ble/steps-motion-decoder.ts` → `decodeStepsPacket`, **neither of which has ever existed**; the real port is the row below and is itself flagged "NOT yet wired", so the map presented planned work as existing infrastructure. Plus three stale domain rows — `app/history/`, `docs/oura-models/`, `app/overview/` — and 49 malformed history display labels (a stray `../` made them resolve to a non-existent root `overview/`).) Now enforced by `scripts/check-index-doc-paths.js`, step 42 of 42, over **748 paths**.
- [`docs/reviews/2026-08-18-known-issue-duplication.md`](../../reviews/2026-08-18-known-issue-duplication.md) — **a Known Issue in two lists at once, 2026-08-18** (Q-553 — **Q-139 read `🔴 OPEN` in `projectOverview.md` and `✅ fixed` in the resolved archive for ten days**, 69 lines describing a bug fixed 2026-08-08; **Q-81** was a byte-identical 31-line entry in both. Both were also **archived early** — the rule forbids moving while a device check is owed, and both name one. Fixed here, and now enforced by `scripts/check-known-issue-duplication.js`, step 41 of 41.)
- [`docs/reviews/2026-08-18-card-429-reproduction.md`](../../reviews/2026-08-18-card-429-reproduction.md) — **Q-499 reproduced in a browser, 2026-08-18** (`/api/weights-summary` forced to 429 by route interception at the S25 viewport: **`Estimated 1RM` went 1 node → 0, no error wording anywhere**; **control holds** — blocking a different endpoint left it at 1). **The vanish is invisible on a warm cache and visible on a cold one**, so it reads as intermittent. Also **Q-552** — the Q-number block ledger omitted 544–551, so the README's own *"next block of 50 above 529"* instruction would have collided with fourteen live numbers; claimed 552–601 and added the missing grep-before-claiming step.
- [`docs/reviews/2026-08-16-goal-invalidation-audit.md`](../../reviews/2026-08-16-goal-invalidation-audit.md)
  — Q-262: does `invalidateGoalRecommendations()` do anything? **No, for all six keys.** Establishes
  the method for auditing any cache group: an invalidation can only change a *settled* value where a
  call site passes `freshWithinTtl` or a read path is seed-only, because `cachedFetchCore` always
  revalidates otherwise. Q-263 applies it to the remaining groups, which are **not** expected to come
  out the same way.

- [`docs/reviews/2026-08-16-multi-user-load-test.md`](../../reviews/2026-08-16-multi-user-load-test.md)
  — **the multi-user load test, with a committed harness** (`scripts/load-test/`). Nothing breaks at
  10 users or at 100; first failures extrapolate to ~300 concurrent syncs. **A bigger pool does not
  help**, and the whole fan-out is 22.6 ms of query work for 21 connections (Q-308) — read this
  before treating Q-107/Q-213's "pool contention" as settled cause.
- [`docs/reviews/2026-08-15-uncovered-lenses-review.md`](../../reviews/2026-08-15-uncovered-lenses-review.md)
  — web push has no senders and no subscribers (Q-285), stranding the supplement reminder toggle
  (Q-286); the AI surfaces contradict each other and stated a false score (Q-291/292); no
  self-service account deletion and `/api/export` covers 27 of 80 tables (Q-287/288); AI **cost is
  a measured negative result** — do not optimise it (Q-295).
- [`docs/reviews/2026-08-15-comprehensive-app-review.md`](../../reviews/2026-08-15-comprehensive-app-review.md)
  — §3 confirms the 5,771-hit `[pg 21000]` hr-ingest fault stopped when Q-214 landed, and that the
  fix reached **one of three** same-shaped batch upserts (Q-280). §3.2 records `pnpm check:rules`
  at 35 of 35 and sweeps every standing bug class. §4 covers unused indexes (Q-283); §5 the
  accessibility-scanning gap in CI (Q-282).

- **AI Coach (backlog Q-157)** — three ordered plans plus the design rounds behind them. Read the
  protocol plan before touching anything AI-write-related; it records two findings that are easy to
  re-derive wrongly (why the `<sheet_chart>` in-text block pattern must not be extended to input
  widgets, and why the SDK's tool-approval flow cannot carry per-row toggles).
  - [`plans/2026-08-08-ai-coach-widget-protocol.md`](../../superpowers/plans/2026-08-08-ai-coach-widget-protocol.md)
    — client-side tools as widgets, the patch schema, `POST /api/coach/apply` with drift
    re-validation, undo.
  - [`plans/2026-08-08-ai-coach-route-and-thread.md`](../../superpowers/plans/2026-08-08-ai-coach-route-and-thread.md)
    — the `/coach` route, `useChat`, the resolved-widget collapse, persistence, `gemini-3.6-flash`
    + grounding, repointing all four entry points.
  - [`plans/2026-08-08-ai-coach-write-domains.md`](../../superpowers/plans/2026-08-08-ai-coach-write-domains.md)
    — the remaining widgets and write domains, the tier-3 pushed confirm. **Injury is nearly free:
    the deload/swap behaviour already exists downstream and Coach must not reimplement it.**
  - Design: [`docs/design/2026-08-08-ai-coach-mockups.html`](../../design/2026-08-08-ai-coach-mockups.html)
    (capability map + tiers) · [`-conversational-ui.html`](../../design/2026-08-08-ai-coach-conversational-ui.html)
    (widget vocabulary, interaction rules) · [`-round3-widgets.html`](../../design/2026-08-08-ai-coach-round3-widgets.html)
    (paired widgets, the added domains; §4 records every settled decision).
  - **Shipped** across #1191, #1195, #1197, #1199 and the `early_deload` follow-up. Journals:
    [`…-widget-protocol`](../../overview/history-2026-08-07.md) ·
    [`…-route-and-thread`](../../overview/history-2026-08-08.md) ·
    [`…-write-domains`](../../overview/history-2026-08-08.md) ·
    [`…-tier3-and-widgets`](../../overview/history-2026-08-08.md) ·
    [`…-early-deload`](../../overview/history-2026-08-08.md). Six write domains;
    remaining follow-ups (device verification, cardio goals) are **Q-168**.
- **[`docs/superpowers/specs/2026-10-05-release-train-design.md`](../../superpowers/specs/2026-10-05-release-train-design.md)**
  — 🆕 proposal (2026-10-05, not live): weekly releases cut as tags from `main` (merges stop
  deploying), GitHub Issues replacing the backlog file, four agent roles instead of seven, and a
  lean `CLAUDE.md`.
  Owner decisions are its §9. Phase 1's per-entry verdicts:
  [`2026-10-05-backlog-triage.md`](../../superpowers/specs/2026-10-05-backlog-triage.md).
- **[`docs/superpowers/plans/2026-08-02-public-repo-migration-roadmap.md`](../../superpowers/plans/2026-08-02-public-repo-migration-roadmap.md)**
  — 🆕 backlog **Q-49**, the top platform item. How the gitignored models still reach Railway (they
  run server-side, and the loaders fail silently), then the repo cut itself: snapshot, CI, the
  Railway repoint, archive. **Releases the Q-1 + Q-30 gates on Q-31/Q-32.** Read the triage plan
  below first — it decides *what*, this decides *how it ships*.
- [`docs/superpowers/plans/2026-08-02-oura-ip-triage.md`](../../superpowers/plans/2026-08-02-oura-ip-triage.md)
  — what to do about the vendored Oura model constants and weights before any public repo cut:
  seven live imports (not the two Q-31 claims), one production-unreachable module whose deletion is
  a **D7 decision rather than a sweep** (its golden test pins D5's replacement — see that plan's
  2026-08-02 correction, and Q-50 item 1), a
  replace/gitignore/delete verdict per module, and the fresh-repo-vs-history question that blocks
  the gitignore half.
- [`docs/superpowers/plans/2026-08-17-admin-db-snapshot-endpoint.md`](../../superpowers/plans/2026-08-17-admin-db-snapshot-endpoint.md)
  — backlog **Q-530**, the designed half of Q-251. A prod-shaped snapshot for local migration
  rehearsal, built by paginating over the **existing** `claude_ro` views rather than writing a second
  scoping map. Carries the production volume measurements (**477 MB DB; `oura_raw_samples` is 360 MB
  and 99.98% of it is the owner's, so scoping is a consent fix and never a size fix**), the runtime
  drift gate that makes an unregenerated view schema **fail the export** rather than omit a table,
  and the leak analysis for the new secret.
- [`docs/module-map.md`](../../module-map.md) — what exists and where, for all infrastructure.
- [`docs/db-volume-cleanup-handover.md`](../../db-volume-cleanup-handover.md) — the Postgres volume
  investigation (approaching 1 GB for one user); structural fix still pending. **Its recommended
  `bytea` migration is in tension with the Oura on-device program's own D4 decision** (drop the raw
  table after it's pulled to device, vs `bytea` — mutually exclusive per that plan's owner-decision
  table) — see backlog Q-30.
- **[`docs/offline-first-target-architecture.md`](../../offline-first-target-architecture.md)** —
  the owner's offline-first destination (2026-07-30): device-primary compute, Railway holds
  calculated data only. Sequences Phase 3, the Oura on-device program, the DB volume fix and the
  public-repo migration against each other.
- **[`docs/handoffs/handoff-2026-08-02-platform-offline-architecture-review.md`](../../handoffs/handoff-2026-08-02-platform-offline-architecture-review.md)**
  — 🆕 open question, not yet resolved: whether Next.js+Capacitor is the right architecture at all
  (prompted by #952 breaking production during the Phase 3 workspace split), vs a from-scratch
  native rewrite. Has a stress-test-me opinion and a ready-to-run research prompt for the next
  session. Read before resuming the Phase 3 workspace-split infra blocker below.
- [`docs/handoffs/handoff-2026-07-30-platform-public-repo-migration-gated-on-apk-offline-build.md`](../../handoffs/handoff-2026-07-30-platform-public-repo-migration-gated-on-apk-offline-build.md)
  — the public-repo/Oura-IP audit: what's vendored, what's live vs dormant, why the release is
  gated on Phase 3 + the DB volume fix. Backlog Q-30–Q-32.
- [`docs/data-quality-review-charter.md`](../../data-quality-review-charter.md) — the charter the
  data-quality audits run under.
- [`docs/superpowers/plans/2026-08-02-owner-bug-batch-sync-anchor-prescription-strap.md`](../../superpowers/plans/2026-08-02-owner-bug-batch-sync-anchor-prescription-strap.md)
  — Workstream B: the local SQLite store fails its version upgrade on **every** launch (the v13
  `ADD COLUMN attempts` re-runs forever because the fallback reopen never stamps the version
  forward), WAL has never actually been enabled (the PRAGMA is sent through `execute()`, which
  cannot return rows), and a local-apply failure is reported with the same generic toast as a
  network failure. Backlog Q-37 — **device gate applies**.
- Reviews: [`docs/reviews/2026-08-08-db-scalability-and-tooling-review.md`](../../reviews/2026-08-08-db-scalability-and-tooling-review.md) (**the only review of the database layer** — index coverage, table growth and connection behaviour; the `err.cause` diagnostic gap, the failure distribution that argues against pool contention, and the 12 MB/day volume re-measurement behind Q-30) ·
  [`docs/reviews/2026-08-02-native-convergence-roadmap-review.md`](../../reviews/2026-08-02-native-convergence-roadmap-review.md) (roadmap alignment vs the native endpoint — eight findings, backlog Q-46) ·
  [`docs/reviews/2026-08-05-data-analysis-opportunities.md`](../../reviews/2026-08-05-data-analysis-opportunities.md) (what else the recorded data can tell us — and why the shared `correlationInsight` engine behind eight live surfaces cannot tell a real finding from noise, Q-75) ·
  [`docs/reviews/2026-07-27-prod-data-audit.md`](../../reviews/2026-07-27-prod-data-audit.md) ·
  [`docs/reviews/2026-07-16-data-efficiency-review.md`](../../reviews/2026-07-16-data-efficiency-review.md) ·
  [`docs/reviews/2026-07-11-offline-support-review.md`](../../reviews/2026-07-11-offline-support-review.md) ·
  [`docs/reviews/2026-07-06-full-app-overview-review.md`](../../reviews/2026-07-06-full-app-overview-review.md)
- Runbooks: [`docs/runbooks/db-backup-restore.md`](../../runbooks/db-backup-restore.md) ·
  [`docs/runbooks/account-recovery.md`](../../runbooks/account-recovery.md)

- Reviews: [`docs/reviews/2026-08-07-full-app-review.md`](../../reviews/2026-08-07-full-app-review.md) — **full-app deep review, 2026-08-07** (saving/caching/performance/logic across all 201 routes and 40 pages; 53 findings queued as Q-117…Q-138, plus root cause for Q-73 and mechanisms for Q-72/Q-107)

- [`docs/reviews/2026-08-17-failure-cells-running-the-app.md`](../../reviews/2026-08-17-failure-cells-running-the-app.md) — **the failure-cells lens, run against a live app, 2026-08-17** (Q-453/454/455 — date-param fallback, auth-after-validation, bodiless 500; plus the clean sweeps: 122 GET routes anonymous, 122 as a zero-data user, 51 screen renders). Findings Q-450…Q-455; four areas recorded **clean**.

- [`docs/reviews/2026-08-17-repo-migration-architecture.md`](../../reviews/2026-08-17-repo-migration-architecture.md) — **the repo migration reviewed as an architecture change, 2026-08-17** (Q-456 the owner user ID in 18 committed migrations, Q-457 the archived-repo release default, Q-458 `.env.example` drift both ways, Q-459 the APK 404 window). Findings Q-456…Q-459; **no credentials leaked and the public-repo CI posture is correct**, plus five more clean results.

- [`docs/reviews/2026-08-18-silent-card-failures.md`](../../reviews/2026-08-18-silent-card-failures.md) — **three lenses: leaked error text, AI rate-limit coverage, and cards that vanish, 2026-08-18** (Q-499 — 78 components call `cachedFetch`, **18** reference its `onError` hook; two verified by hand conflate "fetch failed" with "no data" and simply disappear, including on a **429 from the app's own limiter**. **Corrects `CLAUDE.md`'s premise**: `cachedFetch` does *not* unconditionally swallow `!res.ok` — `cachedFetchCore` takes `onError` and swallows only when the caller declines it.) **Two lenses came up clean:** every route returning `err.message` is admin- or session-gated (and `admin/db-query` doing so is correct by design), and every route that actually calls an LLM has a rate limit — the 7 that looked unlimited make **zero** LLM calls.
- [`docs/reviews/2026-08-18-unbounded-request-bodies.md`](../../reviews/2026-08-18-unbounded-request-bodies.md) — **request-body size guards, and which routes never got one, 2026-08-18** (Q-498 — 113 routes take a body, **7** are guarded, **93** are not, and of those exactly **3 are reachable without a session**: `auth/register`, `auth/exchange-mobile-token`, `health-connect/ingest`. Measured: 20 MB was cut off at 2.9 MB on a guarded route and accepted **whole** on the unguarded ones. **`health-connect/ingest` reads and Zod-parses the body at lines 35/40 but rate-limits at 53 and checks the secret at 58** — a caller holding no secret makes the server parse an arbitrary body, unthrottleable. Compounds with Q-493.) **`readJsonLimited` itself is correct** — `Content-Length` is only a fast path, the authoritative check is the streamed measurement.
- [`docs/reviews/2026-08-18-admin-range-loop-termination.md`](../../reviews/2026-08-18-admin-range-loop-termination.md) — **the admin date-range routes, and a loop that does not terminate, 2026-08-18** (Q-497 — `shiftDateStr` does not pad the year, so one day after `9999-12-31` is `10000-01-01`, and the loop's `d <= end` **string** compare makes that *true*. `from=9999-12-01&to=9999-12-31` passes every guard and spans exactly 31 = `MAX_RANGE_DAYS`, then runs forever at ~12 queries an iteration; measured still looping at 5000. **Two sites — `backfill-derived-scores` has it too and that one writes.**) All three of `CLAUDE.md`'s claims about `day-review` (GET-only, fail-closed, token widens transport not authority) **hold**, and its `normalizeDateParamIso` returning 400 where `health-connect/ingest` returns 500 corroborates Q-496 directly.
- [`docs/reviews/2026-08-18-health-connect-ingest.md`](../../reviews/2026-08-18-health-connect-ingest.md) — **the secret-gated Health Connect ingest route, driven for real, 2026-08-18** (Q-493 — the SEC-I3 brute-force gate keys on `x-forwarded-for`'s **leftmost, client-supplied** hop, so rotating one header bypassed it: fixed header → 1 limiter key at count 20, rotating → **30 keys at count 1, all reaching the secret compare**; 7 sites share the pattern. Q-494 — `{"date":"9999/12/30","weightKg":499}` took `getMostRecentConfirmedWeightKg` from **81 kg to 499 kg permanently**, and the ranked source merge is orthogonal to it because ranking is per column *per date*. Q-495/Q-496 — coercion laundering and a 500-on-invalid-date). **What the route gets right is stated first** — the gate precedes the compare, `safeCompare` is length-safe, the date regex takes both separators.
- [`docs/reviews/2026-08-18-workout-write-path.md`](../../reviews/2026-08-18-workout-write-path.md) — **the workout write path, driven live and probed cross-user, 2026-08-18** (Q-460 missing affected-row check on a client-id-driven scoped UPDATE, Q-462 a permanent ownership refusal reported as a transient 500). Findings Q-460…Q-462; **cross-user write protection holds across the whole workout surface** (verified against a second live account, with a control for every probe), plus three more clean results.

- [`docs/reviews/2026-08-18-write-surface-not-found.md`](../../reviews/2026-08-18-write-surface-not-found.md) — **nutrition/cardio/activity writes probed cross-user, and the whole write surface measured for the not-found answer, 2026-08-18** (Q-463 — 16 bare `throw new Error('… not found')` in the repository layer reach five routes as 500s; the sync client classifies 5xx as retryable). Finding Q-463; **cross-user protection holds across all four write pillars**, and the idempotent `DELETE` pattern is recorded as clean rather than filed.

- [`docs/reviews/2026-08-18-ingest-and-input-validation.md`](../../reviews/2026-08-18-ingest-and-input-validation.md) — also carries **Q-466**: CI re-downloads the Playwright browser on every E2E run with no cache, and stalled twice on 2026-08-18 on a required check.

- [`docs/reviews/2026-08-18-ms-offset-to-calendar-day.md`](../../reviews/2026-08-18-ms-offset-to-calendar-day.md) — **the banned ms-offset time-window pattern, sorted, 2026-08-18** (Q-489 — five sites turn an ms offset into a calendar day, and on the 25-hour DST fall-back day three of them compute "today" when they mean "yesterday"; measured). **Records that most of the 12 instances are correct** — rolling instant windows feeding hours-based consumers — so a sweep that greps the pattern and files all of them files mostly false positives.
- [`docs/reviews/2026-08-18-local-first-write-coverage.md`](../../reviews/2026-08-18-local-first-write-coverage.md) — **the generalisation of Q-488, 2026-08-18**: every mutating write to a local-first domain audited for a local-store call *inside the handler*. All eight delete/patch handlers write locally; **Q-488 is the only instance**, so its fix is one handler rather than a class sweep. Records that the file-level version of the check is unsound (it clears the Q-488 file) and that "no pull mapping" is not evidence of a gap — `saved_meals` is push-only and hydrate-on-read by design.
- [`docs/reviews/2026-08-18-seed-only-read-paths.md`](../../reviews/2026-08-18-seed-only-read-paths.md) — **case (b) of the staleness test, 2026-08-18**. Five seed-only candidates, **all five revalidate** — via `cachedFetch`, a raw `fetch`+`setCached`, or a **local-store read**+`setCached`. Records that the mechanical test (`readCacheSync` minus `cachedFetch`) over-reports and why, and that a `Q-NNN:` comment in this codebase is usually a fix's rationale rather than an open defect — the second time that cost a false alarm this run.
- [`docs/reviews/2026-08-18-load-bearing-cache-audit.md`](../../reviews/2026-08-18-load-bearing-cache-audit.md) — **every `freshWithinTtl` cache key audited against its invalidation group, 2026-08-18**. Seven load-bearing keys, all `TTL_LONG`; all covered, and every client writer calls its group — **no gap**. Closes the audit `CLAUDE.md` flagged as never done for any group but `invalidateGoalRecommendations`. Records that the invalidations are **device-local** (a shared table stays stale ≤6 h on other clients — deliberate today, a real problem if multi-user lands) and that **case (b), seed-only read paths, is still unaudited**.
- [`docs/reviews/2026-08-18-production-verification-round-2.md`](../../reviews/2026-08-18-production-verification-round-2.md) — **this run's fourteen findings checked against production, 2026-08-18**. Q-475 upgraded: `/api/sync/pull` has **69** recorded faults and `/api/sync/push` has **zero, ever**, across six days with 125 database connection failures — and `sync-provider.tsx` runs push *before* pull in the same cycle, so the zero means push cannot report. Q-482/Q-483 confirmed never triggered; Q-484 latent confirmed; Q-481/Q-485 shown unprovable from production, one with a trap query recorded so it is not cited.
- [`docs/reviews/2026-08-18-implausible-value-silent-drop.md`](../../reviews/2026-08-18-implausible-value-silent-drop.md) — **the same out-of-range value sent down both write paths, 2026-08-18** (Q-485 — web refuses it with a message, sync-push writes the row, drops the field and reports `errors: []`, with no log and no `error_events` row; 12 of 14 value checks in `pushMutations` coerce silently while 2 throw). **The bounds themselves mirror correctly** — both paths share one validation module.
- [`docs/reviews/2026-08-18-unvalidated-create-bodies.md`](../../reviews/2026-08-18-unvalidated-create-bodies.md) — **oversized and unvalidated request bodies, 2026-08-18** (Q-484 — `POST /api/injuries` accepts and stores a 10 MB note and an unvalidated `startedDate` while its own PATCH sibling caps the same fields; 33 body-bearing routes read `req.json()` with no schema parse, a candidate count rather than a defect count).
- [`docs/reviews/2026-08-18-malformed-route-ids.md`](../../reviews/2026-08-18-malformed-route-ids.md) — **every dynamic route called with an id that is not a UUID, 2026-08-18** (Q-483 — three routes reply with the raw driver error including the full `SELECT` and every column name of `workout_sessions`, from their own catch, unredacted in production; Q-482 — 21 route/method pairs across 14 routes 500 on a malformed id while answering a valid-but-missing one correctly, and only 2 of 30 dynamic routes validate the id at all).
- [`docs/reviews/2026-08-18-empty-and-single-datapoint-accounts.md`](../../reviews/2026-08-18-empty-and-single-datapoint-accounts.md) — **126 static GET routes driven at zero data and at n=1, 2026-08-18**. No unguarded division anywhere in the aggregate code; no route changes behaviour between no history and one reading; `onRequestError` verified writing `error_events` for a bodiless 500. **Carries a method correction worth reading before writing any numeric-corruption probe:** `JSON.stringify` turns `NaN` and `Infinity` into `null`, so grepping a response body for them detects nothing.
- [`docs/reviews/2026-08-18-outbox-replay-idempotency.md`](../../reviews/2026-08-18-outbox-replay-idempotency.md) — **the same mutation pushed twice, 2026-08-18** (Q-481 — `waterMlDelta` replayed three times stores 750 ml for 250 logged; it is the only non-idempotent branch of nineteen, and the server keeps no record of processed mutation ids). Three clean replay results, including a second independent confirmation of the Q-473 fix on the outbox-replay vector.
- [`docs/reviews/2026-08-18-server-tz-and-rate-limit-verification.md`](../../reviews/2026-08-18-server-tz-and-rate-limit-verification.md) — **verification, not bug-hunting, 2026-08-18**: the server side of the Q-477 timezone problem does not exist. Every caller of the tz-defaulting repository and shared-sleep helpers threads the session tz, all four timezone-sensitive SQL sites are parameterised, all 13 AI routes are rate-limited and all 104 rate-limit keys are user- or IP-scoped. One finding (Q-480): the `CLAUDE.md` line calling the repo helpers timezone-hardcoded is stale and misdirects anyone picking up Q-477.
- [`docs/reviews/2026-08-18-auth-session-boundaries.md`](../../reviews/2026-08-18-auth-session-boundaries.md) — **privilege revocation and the fail-closed secret gates, tested for the first time, 2026-08-18** (Q-479 — `app/api/exercises` trusts the JWT `isAdmin` claim, which refreshes only once a day, so a revoked admin wrote a row into the shared `exercise_library`; the `requireAdmin` control refused at the same instant). Five clean results: all 61 `requireAdmin` routes DB-check, `health-connect/ingest` is the reference fail-closed implementation, and both bearer paths reject on partial config.
- [`docs/reviews/2026-08-18-timezone-non-default-user.md`](../../reviews/2026-08-18-timezone-non-default-user.md) — **the app driven as a user who is not in Brisbane, for the first time, 2026-08-18** (Q-477 — the Profile "Auto-detect timezone" button is what breaks dates: the server honours the new zone, 100 of 125 client call sites do not, and the calendar marks the wrong day; Q-478 — two cache today-guards compare a server-stamped date to a client `DEFAULT_TZ` date, so they are false for up to 14 hours a day and one of them leaves a loading state that never clears). **Every API route threads the user's timezone** — all findings are client-side.
- [`docs/reviews/2026-08-18-outbox-under-failure.md`](../../reviews/2026-08-18-outbox-under-failure.md) — **the outbox pushed for real, including with the database stopped, 2026-08-18** (Q-475 — a DB outage returns HTTP 200 with per-item errors, so the client resets its 5xx backoff and dead-letters every queued mutation after ~43 minutes of downtime; Q-476 — a schema-rejected mutation is deleted with no badge, toast or retry, while a strictly-worse in-handler failure is kept and retryable). **The poison-pill rule itself holds** — poison isolated by outbox id, all four siblings written; four clean results recorded.
- [`docs/reviews/2026-08-18-coach-apply-path.md`](../../reviews/2026-08-18-coach-apply-path.md) — **the AI Coach's write path, reviewed for the first time, 2026-08-18** (Q-467/Q-468 — a complete undo subsystem with no caller, and an apply/undo asymmetry (`driftAgainst` on the way in, nothing on the way back)). Findings Q-467/Q-468; the **apply** path came back clean and is documented at length as the reference for LLM-initiated writes.

- [`docs/reviews/2026-08-18-ai-double-trips.md`](../../reviews/2026-08-18-ai-double-trips.md) — **the AI-usage screen's double-trips traced to cause, 2026-08-18** (Q-471 — the double-trip fingerprints are too coarse on three meal-plan sections, so deliberate rerolls read as redundant and the screen's top row is an artefact). Findings Q-469…Q-471; corroborates **Q-295** exactly and confirms **Q-170's latency fix is holding** (7-day Coach average 2,307 ms).

- [`docs/reviews/2026-08-18-production-verification.md`](../../reviews/2026-08-18-production-verification.md) — **this run's own findings checked against production, 2026-08-18** (the `error_events` read done properly — nothing unrecorded in 7 or 30 days; the 5,771-hit `[pg 21000]` on `hr-ingest` is already recorded and fixed). Filed Q-472; **amended Q-460, Q-465, Q-467, Q-468** — one refuted, two re-scoped to zero exposure, one shown unprovable either way.

- [`docs/reviews/2026-08-18-claude-md-prose-counts.md`](../../reviews/2026-08-18-claude-md-prose-counts.md) — **every count in `CLAUDE.md`, verified mechanically, 2026-08-18** (Q-492 — script-backed counts 3 of 3 current, hand-typed prose counts **7 of 9 stale**: hex literals 471 → **428**, the >800-line hotspot list still names a 476-line file, "22 of 33" → **29 of 40**). Two items are more than drift: `more/profile-tab.tsx` should already have been struck under the file's own rule, and the rollup-glob maintenance command at `CLAUDE.md:976` is scoped to the directory the glob covers, so it **can only confirm the glob against itself** (latent — nothing mis-timed today). Recommendation: **cite the command, or delete the number and keep the rule.**
- [`docs/reviews/2026-08-18-model-version-clobber.md`](../../reviews/2026-08-18-model-version-clobber.md) — **the readiness model stamp is erased within hours, 2026-08-18** (Q-518 — same row read at 04:38:27 carries `{"bodyComp","readiness"}` and at 10:18:40 carries `{"bodyComp"}` alone; stamped rows table-wide go 1 → 0. `upsertOuraDailyDerived` sets every column with `COALESCE(excluded, existing)`, which for a `jsonb` column replaces the document **whole**, so the merge is left to each caller and only `readiness-payload.ts` does it. **Retracts PR #85's claim that the merge "held in production"** and defeats Q-501's purpose. Fix belongs in the upsert (`existing || excluded`), the same shape as Q-280).
- [`docs/reviews/2026-08-20-non-workout-write-surface-ownership.md`](../../reviews/2026-08-20-non-workout-write-surface-ownership.md) — **the non-workout write surface, probed live with two accounts, 2026-08-20** (RV-33 — `POST /api/progression-styles` and `PATCH /api/nutrition/food-logs/[id]` answer a correct ownership refusal with an **empty-bodied 500** and file it into `error_events` as a server fault; the Q-462/Q-463 class on two routes that fix missed). **`CLAUDE.md`'s write-path ownership rule (b) — a raw request body into Drizzle `.set()` — is audited for the first time and is clean**: 116 mutating routes, 325 `.set()` sites, every one built field by field. Rule (a) remains the one with no evidence.
- [`docs/reviews/2026-09-20-sweep-51-efficiency.md`](../../reviews/2026-09-20-sweep-51-efficiency.md) — **the efficiency sweep, 2026-09-20** (RV-64…RV-79). **The headline is not an AI finding:** `/api/hr-profile` pulls **128,734** production rows into JS and sorts them to produce two order statistics and a mean — an aggregate answers in **54 ms, one row** — and `LiveHrChart` remounts it *once per rest period*, so a 5×4 workout triggers ~20 full scans on the same pool as `log-exercise` (RV-64, with `cardio-week` pulling the window twice more, RV-73). **On "logic not AI":** the app makes only **49 LLM calls in 14 days**, so cost is not the argument — the two real cases are the prescription, whose prompt tells the model a deterministic layer will overwrite its numbers and then does (RV-65, which asks for the raw-vs-final *measurement* first, BF-110-style, because only the reconciled output is stored), and `nutrition-goals/recommend`, where a model picks inside a **545 kcal band** around a computed baseline and the result is shown as fact and written into targets (RV-66). Also records a comment at `health-content.tsx:338` claiming `cachedFetch` honours its TTL — it does not, the gate is opt-in, **191 read sites and 8 flags** (RV-67). **Corrects two mid-sweep errors of mine:** reduced motion IS handled globally via `MotionConfig reducedMotion="user"`, and every bare `pb-safe` is permitted page-level scroll padding — no safe-area violation exists.
- [`docs/reviews/2026-09-18-sweep-50-twelve-days.md`](../../reviews/2026-09-18-sweep-50-twelve-days.md) — **twelve days, 50 commits, 671 files, swept for safety/logic/performance/efficiency, 2026-09-18** (RV-51…RV-63). **The one live user-affecting defect is RV-51:** `equipmentEligible`'s exclude-on-empty rule rests on *"an empty list should not occur"*, and production holds **2 of 156** catalogue rows with `equipment = []` — `Dumbbell Lunges` and `Cable Lat Pulldown` — which `.some()` makes invisible to every equipment selection including `full_gym`. Everything else in the sweep is one shape: **a rule written down correctly and then half-applied** — a constant called a contract that one of its two files imports (RV-57), a case-insensitive comparison that lowercases one side (RV-58), three cache keys in zero invalidation groups beside siblings in three and four (RV-52/53/54), three date params that validate separator but not calendar (RV-56). Records **BF-110's reading as in and decisive — native-layer** — and corrects two stale session-start numbers in `CLAUDE.md` (`error_events`' 52 MB is TOAST bloat behind 115 rows, not retained payload; growth is 1.71 MB/day, not ~0.4, and bounded). Clean: zero N+1s in the added data layer, every new query pattern indexed, no new dependency, all four cache/render gate scripts exit 0.
- [`docs/reviews/2026-09-05-delete-reports-success-for-nothing.md`](../../reviews/2026-09-05-delete-reports-success-for-nothing.md) — **the delete surface's not-found answer, probed live with two accounts, 2026-09-05** (RV-45 — `activity-logs`'s Q-556 comment claims its 404 was made to *"match every sibling delete"*; six siblings answer `200` for a nonexistent id **and** for another account's row, with the row read back out of Postgres to prove ownership held and only the answer was wrong. RV-46 — `PATCH /api/admin/activity-types` is the one route of thirteen without the Q-463 mapper, answering 500 with an empty body and filing a correctly-refused request into `error_events`). Records **`isRetryableWriteError` as clean** — one call site, but placed in `pushMutations`'s per-mutation catch where it covers every domain. **RV-45 shipped 2026-09-05; RV-46 shipped 2026-09-06** (v1.436.10) — the thirteenth route now maps its typed error, and a source scan in `typed-error-mapper-coverage.test.ts` keeps the count at thirteen.
- [`docs/reviews/2026-09-05-body-supplied-ids-skip-the-guard.md`](../../reviews/2026-09-05-body-supplied-ids-skip-the-guard.md) — **every `PUT`/`PATCH` probed for its not-found answer, 2026-09-05** (RV-47 — `invalidUuidResponse` reaches **27 of 27** dynamic `[id]` routes and **zero** body-id ones; `admin/exercises` answers 500 for `not-a-uuid` and 404 for a well-formed missing id, `admin/users` and `meal-types` answer 500 with an empty body, and all three log the raw `22P02` statement. RV-48 — three update routes answer `200 {ok:true}` for a write that matched nothing, each against a positive control). **Clears three surfaces the baton listed as unverified**: `activity-logs/[id]/metrics` cross-user, and RV-40's `complete-workout` and `log-exercise` malformed-id behaviour. Verifies `CLAUDE.md` ownership rule (c)'s `ensureWorkoutSession` claim live. **RV-47 and RV-48 shipped 2026-09-05** (v1.436.9). Two of the five routes deliberately got no format guard — `oura_workouts.id` and `activity_types.id` are `text`, so there is no `22P02` to prevent and a uuid regex there is BF-53 repeated.
- [`docs/reviews/2026-09-15-vendor-table-rename-discriminator-audit.md`](../../reviews/2026-09-15-vendor-table-rename-discriminator-audit.md) — **Q-44 Phase 3's missing requirement, measured 2026-09-15.** The rename plan never mentions `source`, "discriminator" or "audit". **The second recording device already exists and did not share a table** — `colmi_readings` (4,237 rows), `colmi_raw_frames` (1,173), `colmi_sleep_segments` (158) are live — and the two devices use **opposite idioms**: Oura is one table per metric with a `source` column, Colmi is one table with a `kind` column. So *"use the same tables for other recording devices"* is a design problem, not a rename. `oura_bucket`, singled out as the table a second device would most need to share, holds **0 rows**. The plan's 13 tables omit **five** `oura_*` tables of 18. Recommends renaming only `oura_heartrate` (**73% Polar chest strap**, so its name actively misleads) and filing the real goal separately. **Q-44 is now `Gate: owner`.**
- [`docs/reviews/2026-09-05-app-checkpoint.md`](../../reviews/2026-09-05-app-checkpoint.md) — **the whole-app checkpoint, 2026-09-05/06** (twenty-six lanes collated; PS-24…PS-39. For this pillar: see the report's pattern sections and per-lane table). **PS-24 fixed 2026-09-06** (v1.436.11) — `auth()` refuses an inactive session on the freshly-read row, so deactivation lands on the next request; the entry stays open for the Edge middleware, which still gates on a claim it cannot verify. Its `isAdmin` sub-claim is refuted by measurement.

- [`docs/reviews/2026-08-19-cross-pillar-score-ranges.md`](../../reviews/2026-08-19-cross-pillar-score-ranges.md) — **every pillar's range side by side, and why range alone is the wrong test, 2026-08-19.** Only **Body Battery** genuinely spans (sd 29.6 — though 5 of 51 days sit exactly on a clamp bound); **activity is the most compressed** (sd **6.0**, zero days under 50); sleep's stored 85.3 is the **old** model. Range catches the stuck-score class instantly but **cannot see a score that moves the wrong way** — Q-507's stress metric has a fine spread and correlates **+0.40** with readiness. Pair it with a correlation against an independent signal.

- [`docs/reviews/2026-08-19-daily-summary-replace-wipe.md`](../../reviews/2026-08-19-daily-summary-replace-wipe.md) — **`oura_daily_summary` holds 1 row against 198,223 raw samples, 2026-08-19**
  (Q-528). `replaceOuraDailySummary` **deletes unconditionally and then checks for emptiness** —
  the guard sits on the INSERT, not the DELETE — so a full-history pass over a narrow input wipes
  the history and returns successfully, with no error and no log. The windowed path is safe, which
  is why it survived: only the rarely-taken `fullHistory` branch can do it. **Illness scores from
  the same array survived** because they write through a COALESCE upsert to a different table.
  Also records `oura_bucket` and `step_live_windows` at **0 rows system-wide** — the first carries
  `met_mean`/`motion_mad`, the drift-proof anchor Q-522 needs. **Corrects Q-525's diagnosis.**

## Open issues

Open issues are GitHub Issues labelled `area: platform`.

Live at the time of writing (2026-07-30):

- ⚠️ **`cachedFetch` cannot tell a caller a revalidation failed** (LB-128, 2026-09-22). Both its
  failure paths gate `onError` on `cached === null`, and `fetchWithRetry` counts a cached paint as a
  response — so a refresh that fails while a stale entry is present is unreportable by any caller.
  Found while shipping RV-103; the flake was the finding (the same code reported and stayed silent
  on consecutive runs). **Do not fix by ungating `onError`** — every caller reads it as "I have
  nothing to show" and `useCachedValue` renders an error state on it.

- ⚠️ **Sixteen writes revalidated around their push, not after it** (LB-6, 2026-08-24, v1.344.0).
  Invalidating beside a fire-and-forget `pushMutations` makes subscribers refetch and **re-cache**
  the pre-write payload for the key's full TTL; one site had the mirror image and repainted nothing
  offline. The entry found six — its finder looked only *above* each call.
  `scripts/check-invalidate-after-push.js` holds the class shut. **Not device-verified: every
  converted branch takes the web fallback here** —
  [`journal`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-invalidate-after-push-sweep).

- ⚠️ **Q-155 — the DB suite is largely blind to a loss of user scoping.** Partly mechanised
  2026-08-09: `scripts/check-repository-user-scoping.js` fails any adapter/slice method that takes
  `userId` and never uses it (368 take it, all use it today). That catches an *omitted* scope, not
  a wrong one, not a join that mentions `userId` without constraining, and not a broken pre-check.
  See [`the journal entry`](../../overview/history-2026-08-08.md).

- 🔴 **Postgres volume approaching 1 GB for one user** — handed over, structural fix pending.
- **`/mobile-signin` sits behind the auth gate**, which likely breaks first-run APK sign-in.
- **Deactivating a user has no effect until their JWT is re-minted.**
- ⏰ **Claude read-only prod-DB access is approved for the beta period only** — revisit on beta exit.
- 📊 **Reach for `pg_stat_user_indexes.idx_scan` and `pg_relation_size` before assuming a size problem
  is a row-count problem.** Measured 2026-08-13: the database was 484 MB with **54% of it indexes**,
  and one never-scanned index on `oura_heartrate` was 52 MB against 6.6 MB of actual rows. A REINDEX
  took it to 2.75 MB and the database to 435 MB (Q-219).
- 🧭 **Owner decision 2026-08-13 — device-primary is the direction, and the reason is multi-user.**
  Raw/timeseries is **364 MB** against **1.6 MB** of derived data the app actually renders — a **231×**
  ratio, or ~3.6 GB/year/user versus ~16 MB/year/user. That ratio is what makes the current shape
  single-user-only. Confirms D4 over any in-place compaction; see Q-30 for what it does *not* settle
  (device retention is currently a 14-day cache window, which an archive cannot live inside).
- **Dependabot** is a standing backlog item worked on a threshold (≥5 high/critical, or any
  critical older than a week), not every session.

## History

- [`handoff-2026-10-05-platform-release-train-restructure.md`](../../handoffs/handoff-2026-10-05-platform-release-train-restructure.md)
  — **Release-train restructure, 2026-10-05.** The design session's work, handed to the Orchestrator
  as the only session driving it: the spec and the owner's decisions, the Phase 0 freeze (routines
  paused, sessions stopped, PRs closed or held, #1849 merged through the hold), the Phase 1 triage
  and its regenerator, the branch-sweep workflow, and the traps.
- [`handoff-2026-10-05-platform-orchestrator-architecture-and-restructure.md`](../../handoffs/handoff-2026-10-05-platform-orchestrator-architecture-and-restructure.md)
  — **Orchestrator: the ingest/scoring architecture and the restructure review, 2026-09-28 → 10-05.**
  The 263 MB → ~12 MB measurement behind device-first storage; the coverage identity showing a
  neutral default equals a renormalised score shrunk by missing weight; permanent roles with bounded
  context; and two corrections the session made to its own earlier advice.

- [`handoff-2026-10-05-platform-device-verification-sweeps-2-to-5.md`](../../handoffs/handoff-2026-10-05-platform-device-verification-sweeps-2-to-5.md)
  — **Device Verification, sweeps 2 → 4b and the sweep 5 plan, 2026-09-23 → 2026-10-05.** About 40 entries
  verified on the S25; DV-13 to DV-19 filed; the harness, its traps, and the private design gallery.
- [`handoff-2026-10-05-platform-lane-b-comparative-checkin-and-idle-queue.md`](../../handoffs/handoff-2026-10-05-platform-lane-b-comparative-checkin-and-idle-queue.md)
  — **Lane B, 2026-09-30 to 2026-10-05.** Rebuilt the morning check-in's comparative control
  (#2026, #2027) and carries the rule it produced: the prompt on screen and the `vs_question`
  marker stamped on the row move together, or every row in between is mislabelled with nothing
  downstream able to detect it. Then four days with `READY 0`, which the doc establishes as a real
  state and separates from the repo-wide stall in #2032. Also records four git traps worth
  avoiding — a backlog conflict that is a deletion against a modification, gating with unmerged
  paths in the tree, `git checkout HEAD --` on a conflicted file, and a mid-flight rename landing
  under an open green PR.
- [`handoff-2026-09-27-platform-lane-a-security-cluster.md`](../../handoffs/handoff-2026-09-27-platform-lane-a-security-cluster.md)
  — **Lane A, the Review-sweep-60 security cluster, 2026-09-27.** TN-78 and BF-211 merged;
  RV-192, RV-193, RV-195 ② and RV-197 built, CI-green and **owner-gated** (#1779, #1781, #1784,
  #1789). Two entries could not be built as written and say why: RV-195 ① names a client
  component that cannot set an httpOnly cookie, and RV-195 ③ needs a column the schema does not
  have. Carries the `secureCookie`-is-the-salt trap, the separate `check-test-typecheck` gate,
  and why `pnpm start` cannot boot in the cloud container.
- **[`2026-08-30-meal-label-style-gate`](../../overview/history-2026-09-10-folded-4.md#2026-08-30-meal-label-style-gate)**
  — 🆕 **LB-19**: the meal-label spec's style gate was releasing on the **previous** style's canvas,
  4 of 4 measured, so its decode loop had effectively never checked three of its four layouts — and
  passed anyway, because every style encodes the same meal. **⚠ The general shape is the one to carry
  away: a gate whose condition is satisfied by the state it is waiting to replace.** Both specs in
  that entry were it. Fixed with a style-derived signal (the `mm at N×N modules` figure) plus a
  *settled* canvas read; canvas dimensions are identical across styles and are not usable.
- **[`docs/handoffs/handoff-2026-08-20-platform-migration-gate-and-energy-weight.md`](../../handoffs/handoff-2026-08-20-platform-migration-gate-and-energy-weight.md)**
  — the CI job named **Migration Check** could not fail on a broken migration: `migrate.js` exited 0
  whatever happened, and it had no error classifier, so it also called four already-applied
  migrations "failed" where `ensureSchema()` calls them benign. Fixing the gate immediately caught a
  real one — **`142_claude_ro_views.sql` creates a view over a table `143` creates**, so on every
  fresh CI database 142 aborted and every view below it rolled back, in three green jobs. Also
  carries the CSP work (`'wasm-unsafe-eval'`, and two dead Oura Cloud hosts removed) and the
  body-weight source fix behind the done screen's calorie figure.

- **[`docs/handoffs/handoff-2026-08-13-cross-combined-backlog-handover.md`](../../handoffs/handoff-2026-08-13-cross-combined-backlog-handover.md)**
  — ⭐ **START HERE for backlog work.** Reconciles the two sessions that ran in parallel on 2026-08-13
  (the queue drain and the production outage) into one queue and one pickup prompt, and corrects two
  places where they disagreed: the outage cause is **event-loop starvation, not pool contention**, and
  "custom rules pass" means **31 run-steps, of which 20 are `scripts/*.js`** — not the 35/4 either
  session reported. Carries the Railway telemetry recipe, the environment traps, and what is still
  waiting on the owner.


- **[`docs/handoffs/handoff-2026-08-13-platform-queue-drain-owner-decisions.md`](../../handoffs/handoff-2026-08-13-platform-queue-drain-owner-decisions.md)**
  — a queue drain that ran out of implementer-takeable items, put five decisions to the owner, and
  built four of them (Q-202, Q-185, Q-189, Q-72-partial) plus Q-155's ownership coverage. Read it
  for two standing traps: **"custom rules pass" locally means 4 of 35 checks** (Q-206), and **a Q
  number in an unmerged PR is provisional**. Also records that Q-72's filed premise was wrong on
  two counts, and that its correlation target is unusable as an acceptance measure.

- **[`docs/handoffs/handoff-2026-08-13-platform-production-event-loop-starvation.md`](../../handoffs/handoff-2026-08-13-platform-production-event-loop-starvation.md)**
  — 🔴 **live, diagnosed, unfixed.** The follow-up that confirmed the outage below. It is **event-loop
  starvation, and the pool exhaustion is a symptom**: `aggregateOuraRawSamples` decodes a 35-day
  window of `oura_raw_samples` (984,862 rows against ~37 days of history) in main-thread JS on every
  BLE sync, so runs go back-to-back and the single Node main thread stays pegged for 15–30 minutes.
  `pg`'s connect timeout is a JS timer and fires late on a blocked loop, which is why healthy
  connections die while the DB answers in milliseconds. The control that proves it: `/api/version`,
  DB-free and bounded to 5 s, measured **122 seconds**. Chronic for at least a week, so the morning's
  deploys were not the cause, and **the workout-data fan-out hypothesis is refuted**. Carries the
  Railway telemetry recipe — the token is a **project** token (`Project-Access-Token`, not
  `Authorization: Bearer`), and `httpLogs` pages via `anchorDate`/`beforeLimit`. **Resolved and verified
  on a real sync (15–30 min → 2 min); Stage 2 remains and now has measured justification.** Two
  regressions were introduced and fixed inside the session, both caught by watching production rather
  than reading code — see the journal entry for why that distinction matters. Plan:
  [`plans/2026-08-13-oura-ble-rollup-incremental-and-off-loop.md`](../../superpowers/plans/2026-08-13-oura-ble-rollup-incremental-and-off-loop.md).
  **Stage 2 shipped 2026-08-13** — the rollup now runs in a `worker_threads` realm; see
  [`docs/overview/history-2026-08-12.md`](../../overview/history-2026-08-12.md)
  for the worker-bundle constraint (`onnxruntime-node` cannot be webpack-bundled, so it needs its own
  esbuild output) and the in-process fallback that keeps a broken bundle harmless.

- **[`docs/handoffs/handoff-2026-08-13-platform-production-connection-starvation.md`](../../handoffs/handoff-2026-08-13-platform-production-connection-starvation.md)**
  — the session that found the outage and scoped it. Superseded on cause by the handoff above, but
  its measurements stand and two carry-forwards outlive the incident: **`claude_ro.error_events`
  cannot see an outage of this shape**, because the app must reach the DB to write an error row (13
  rows across 90 minutes of it) — so a quiet `error_events` is not a quiet production; and
  `getLocalStore()` hands out a **live store while the DB is still opening**, which silently
  swallowed a check-in behind a success toast until #1292. Queued as Q-213…Q-217.

- **[`docs/handoffs/handoff-2026-08-11-platform-queue-drain-deload-coverage-coach-charts.md`](../../handoffs/handoff-2026-08-11-platform-queue-drain-deload-coverage-coach-charts.md)**
  — 🆕 an eight-PR queue drain that **closed the soft-delete burn-down** the mutation-testing session
  below opened (all 35 remaining filters, each verified individually). Three carry-forwards worth
  more than the tests: a mutation's substitute predicate must name a table the query already joins,
  or the "failure" is a SQL error rather than detection; **counting tests calls a two-query function
  covered when it is not** (`getWeeklySetsByMuscleGroup` left two filters alive); and Q-182's own
  deferral of `oura.ts` as "needs a seeded rollup window" was **wrong** — the estimate came from the
  slice's name, and the deferral cost more than the work. Also: two queue entries were stale when
  re-verified (one targeting a route no UI links to, one already shipped and resurrected by a
  stale-base merge), so **re-verify before implementing** is now load-bearing, not advice.

- **[`docs/handoffs/handoff-2026-08-09-platform-mutation-testing-invariants.md`](../../handoffs/handoff-2026-08-09-platform-mutation-testing-invariants.md)**
  — 🆕 a review-only session that changed almost no application code and merged 10 PRs of tests, CI
  checks and audits. Its method is the carry-forward: **mutation testing** — break an invariant on
  purpose and count what notices. Ownership scoping: 246 predicates neutralised left **286 of 317
  tests passing**. Soft-delete filtering: 113 filters neutralised left **371 of 372 passing**, with
  every slice but one at zero. Both are *correct* today; nothing held them in place. Four new CI
  checks (numeric bounds, sparkline primitive, local-column upgrade path, WCAG contrast), Q-174 found
  and fixed, and Q-178/Q-179/Q-181 filed. **The lesson worth carrying: seven assertions the session
  wrote could not fail**, each caught only by running the new test under mutation as well as clean —
  and three scanners reported wrong counts, one of them zero. Verify a test by watching it fail, and
  cross-check every scanner against a cruder grep.

- **[`docs/handoffs/handoff-2026-08-09-platform-single-agent-queue-drain.md`](../../handoffs/handoff-2026-08-09-platform-single-agent-queue-drain.md)**
  — 🆕 first session with no territory split. Q-150, Q-152, Q-143 and Q-145 fixed; **Q-151 refuted**
  and downgraded to a dated re-check; Q-159 filed. Its theme is worth carrying: **three entries had
  premises that were factually wrong** — Q-151 did not reproduce and its production count belonged
  to other routes entirely, Q-145 was filed "not implementable" from a misread of the repo's own
  local type rather than Next's, and Q-143's title blamed the rollup when the hot caller was the
  ingest path. Verify an entry against `main` before implementing it. Also records why Q-42 needs a
  shape decision before anyone starts it, and that Q-7b/Q-104/Q-114 are device-gated despite an
  earlier handoff listing them as ready.

- **[`docs/overview/history-2026-08-12.md`](../../overview/history-2026-08-12.md)**
  — 🆕 much sharper burst evidence for the standing Q-107 DB-pool-contention fault (two ~20-minute
  bursts hitting 15-20+ unrelated routes at once, a cleaner signature than the 2026-08-08
  measurement), found while diagnosing an unrelated `[sleep]` bug (Q-225) via a full local
  reproduction of `aggregateOuraRawSamples`. Candidate but unconfirmed link between the two.

- **[`docs/handoffs/handoff-2026-08-08-platform-review-backlog-drain-and-production-audit.md`](../../handoffs/handoff-2026-08-08-platform-review-backlog-drain-and-production-audit.md)**
  — 🆕 the Agent-1 half of the 2026-08-07 review dispatch, cleared (Q-122, Q-123a, Q-124, Q-128,
  Q-129, Q-130, Q-131, Q-134), plus Q-139 and Q-149, plus a **production data audit** that found two
  bugs the queue did not know about. Its three carry-forward lessons: a stored sentinel is not a null
  (`IS NOT NULL` let a deliberate `0` render as a lift dropping to zero); a constant is worse than an
  absence (`rest_adequate` was true for all 278 verdicts); and check a derived column's distribution
  before trusting it. Also records why Q-107 has no evidence yet and exactly what to look for.

- **[`docs/handoffs/handoff-2026-08-07-cross-full-app-review-backlog-dispatch.md`](../../handoffs/handoff-2026-08-07-cross-full-app-review-backlog-dispatch.md)**
  — 🆕 wrap-up for the 2026-08-07 full-app-review backlog drain (9 PRs merged: Q-108, Q-106, Q-105,
  Q-103, Q-73, Q-117, Q-118, Q-140, plus the review itself). Splits the remaining ~18 ready items
  (Q-119–Q-136) into two parallel-agent pickup prompts by file territory — Agent 1 (platform/sync/
  security: `lib/data/postgres/adapter.ts`, `app/api/workout-data/route.ts`) and Agent 2 (app-shell/
  UI/cache: `lib/cache-groups.ts`, `components/*`) — to minimise cross-agent merge conflicts. Filed
  under `cross` because it spans both pillars; linked here and from `app-shell`.

- **[`docs/handoffs/handoff-2026-08-04-platform-observability-and-measure-first-drain.md`](../../handoffs/handoff-2026-08-04-platform-observability-and-measure-first-drain.md)**
  — 🆕 PRs #1062–#1071. **Q-58 complete** (`onRequestError` + the 21 self-handled 500s: 30 of 31
  routes that can return a 500 now report it), **Q-56** (step rollup can no longer date frames into
  the future), **Q-59** (update banner tracks the APK; `package.json` removed from the Android path
  gate, which had been republishing the APK on *every* merge), **Q-54** (prescription + status in
  one write), and a **navigation-timing instrument** in the admin data-capture console. Four queue
  items turned out to be different from how they were filed — read its "Deliberately NOT done" and
  "Gotchas" sections before picking any of Q-27, Q-42, Q-51, Q-71 or Q-72. ⚠️ **Live:** a React
  hydration mismatch on the home screen, 283 occurrences and ongoing (**Q-73**), with two leads
  already disproven. ⚠️ **`GITHUB_RELEASES_TOKEN` is unset in Railway** — the update card cannot
  work and More → Download APK has been failing.


- **[`docs/handoffs/handoff-2026-08-02-platform-model-assets-to-bucket-and-home-perf.md`](../../handoffs/handoff-2026-08-02-platform-model-assets-to-bucket-and-home-perf.md)**
  — 🆕 Q-49 A0/A1 and Q-51 Tasks 1–2. The models now live in the app's **existing Railway bucket**
  (`oura-model-onnx/`), read bucket-first with the repo tree as a fallback. ⚠️ **Its "A1 finishes on
  the first deploy's `[oura-models]` logs" step is superseded** — the loaders are lazy, so those
  lines prove nothing by their absence. The gate is now Admin → Tools → Additional tools → **Model
  asset delivery** (`GET /api/admin/model-assets`, v1.252.3), which asks the bucket directly;
  see [`2026-08-03-model-asset-bucket-report.md`](../../overview/history-2026-07-30.md).
  Also records that `constants/` (12 MB) *cannot* move
  because it is statically imported — so the repo cannot go fully public on the `.onnx` move
  alone — and that ~14 kB is close to the home screen's bundle ceiling.

- **[`docs/handoffs/handoff-2026-08-02-platform-native-roadmap-review-and-public-repo-plan.md`](../../handoffs/handoff-2026-08-02-platform-native-roadmap-review-and-public-repo-plan.md)**
  — 🆕 why the public-repo cut jumped the queue (the private repo's daily cost), why its real
  blocker is server-side **model delivery** rather than Phase 3, and where the review + plan live.
  Read before taking **Q-49**. Does not change the queue-drain run-list or the device checklist.
- [`docs/handoffs/handoff-2026-08-02-platform-batch-queue-drain-run-1.md`](../../handoffs/handoff-2026-08-02-platform-batch-queue-drain-run-1.md)
  — run 1 of the batch queue drain (items 1–7): Q-43/Q-38/Q-39/Q-40 shipped, Q-35 and Q-28 retired
  after measuring them against production, Q-31 re-scoped. Read it before taking run-list items 8+.
- **[`docs/handoffs/handoff-2026-08-02-platform-batch-queue-drain.md`](../../handoffs/handoff-2026-08-02-platform-batch-queue-drain.md)**
  — the owner's four unblocking decisions of 2026-08-02 (Phase 3 deferred not cancelled; device
  access available on one consolidated checklist; production read-only SQL verified reachable from
  a session; the `body_hex` bytea migration declined in favour of Q-35) plus the ordered run-list
  they produced. Read this before taking anything off the queue.
- Handoffs: `ls docs/handoffs/handoff-*-platform-*.md` — plus
  [`docs/handoffs/handoff-2026-08-02-cross-owner-bug-batch-investigation.md`](../../handoffs/handoff-2026-08-02-cross-owner-bug-batch-investigation.md)
  (Q-37 — the local SQLite open path failing on every launch), filed under `cross` because it spans five pillars and so is not matched by the glob above.
  Also [`docs/handoffs/handoff-2026-08-03-cross-owner-bug-batch-triage.md`](../../handoffs/handoff-2026-08-03-cross-owner-bug-batch-triage.md)
  (Q-67 — the scale's persistent "listening" notification is unwanted noise), same reason.
- Journal: `grep -rl 'sync\|migration\|cache\|auth' docs/overview/entries/`

## Gotchas specific to this domain — the repeat offenders

- **Cache invalidation is the single most repeated bug class in the project** (12+ incidents).
  Writes invalidate through a named group in `lib/cache-groups.ts` — never an ad-hoc key list at the
  call site.
- **One bad mutation must never wedge the outbox** (3 production incidents). A 4xx is a poison
  pill: quarantine it, never `break` the push loop.
- **The web route and the `pushMutations` branch must call the same shared function** — CI enforces
  it (`scripts/check-push-mutations.js`).
- **Local SQLite migrations can partially apply** — `ADD COLUMN` is not idempotent, no PRAGMAs
  inside the upgrade transaction, and every new table/column must join
  `RECONCILE_TABLES`/`RECONCILE_COLUMNS` in the same commit.
- **Seeds don't fix drifted prod rows** — `ON CONFLICT DO NOTHING` only governs fresh databases.
- **Claim migration numbers against both the directory and open PRs** — the tree already carries two
  collided pairs.
- **Never weaken the `pg` Pool config** (error handler + statement timeouts) — both took production
  down in session 165.
- **Security fails closed** — a missing signature header or signing key is a rejection, never a skip.
- **A response can be worth painting and not worth keeping** — `cachedFetch`'s `shouldCache`. It
  came in with RV-69's degraded AI answers; the last prose route with a model, the workout recap,
  is written by code since #3748, so no route sends `degraded` now and `degradedFromFacts` is gone.
- **Every AI call is bounded at the chokepoint, not the call site** (`lib/ai/deadline.ts`, RV-70).
  The budget is TOTAL across the shared retry; a per-attempt ceiling is the doubling it exists to
  stop. The thunk takes an `AbortSignal` — but the bound holds by racing, so a call site that
  ignores it is still bounded.

## Handoffs

- [`handoff-2026-08-24-platform-implementation-lane-a-engine-run.md`](../../handoffs/handoff-2026-08-24-platform-implementation-lane-a-engine-run.md)
  — **Implementation Lane A, 2026-08-24** (fifteen PRs): the raw-frame packer made automatic and its
  phase-3 delete moved from the bucket's ds range to **row ids** (automating it is what made the race
  reachable), `claude_ro` scoped on a boot-set setting rather than a baked user id, the fixture MET
  floor that had been making **every** MET strength estimate `0` in CI, and LA-21's implausible
  session durations culled after production measurement (**11 of 81, 13.6%, at 534–845 min**). Its
  transferable half is four wrong turns: a diagnosis reached from a config file (LB-7 — the service
  worker re-issues `/api/` requests, so `page.route` is bypassed), a severity claim taken from the
  local seed, a cap sized by a comment rather than a measurement, and three journal-compaction traps
  including **a concurrent PR linking an entry you already folded**. The database reclaim is now
  three-quarters done — only `VACUUM FULL error_events` (Q-315, ~49 MB) is still owed.

- [`handoff-2026-08-24-platform-orchestrator-first-run.md`](../../handoffs/handoff-2026-08-24-platform-orchestrator-first-run.md)
  — the Orchestrator role's first session: cleared the 17-entry completed-work baseline (only 7 were
  actually finished), assigned the first real `Batch:`, split a 269-line nutrition rework into a
  phased chain, and walked the owner through seven `Gate: owner` entries one question at a time.
  Reverses a shared premise in two other entries — heart rate has not made session RPE redundant
  for workout energy, measured at `corr(avgBpm, mean set RPE) = +0.083` across 44 real sessions.
  Carries three mechanical gotchas: a shallow-clone merge trap, a squash-merge diff that shows a
  whole file as new, and a backlog conflict that looked like an ID collision and wasn't.
- [`handoff-2026-08-20-platform-review-sweeps-29-39.md`](../../handoffs/handoff-2026-08-20-platform-review-sweeps-29-39.md) — **Review sweeps 29–39, 2026-08-20** (11 PRs, Q-492…Q-499 + Q-552…Q-556; three CI checks added for documentation facts nothing was checking). **10 of 13 findings have since shipped**, verified in source. Its most transferable output is the method section: **five measurements were wrong, each producing a plausible result in the expected direction** — and the keeper, *corroboration between two weak signals is not evidence when they can fail for the same reason*.
- [`handoff-2026-08-18-platform-decision-brief-rule.md`](../../handoffs/handoff-2026-08-18-platform-decision-brief-rule.md)
  — the `CLAUDE.md` rule governing how a decision is brought to the owner (#69), and the merge
  friction that shipping it exposed: **three of four CI rounds were base collisions on the doc-index
  BASELINE object**, none on the content being changed. Filed as **Q-543**, with the resolution
  method that avoids silently reverting another lane's raise.
- [`handoff-2026-08-17-platform-prod-snapshot-endpoint-plan.md`](../../handoffs/handoff-2026-08-17-platform-prod-snapshot-endpoint-plan.md)
  — Q-530, the designed half of Q-251: a prod-shaped DB snapshot built by paginating the **existing**
  `claude_ro` views rather than writing a second scoping map. Carries the measurement that inverts
  the intuition Q-251 was written on (**the owner owns 99.98% of `oura_raw_samples`, so scoping to
  one user removes 0.02% of the volume — a consent fix, never a size fix**), why the drift gate must
  read `pg_catalog` rather than `information_schema` from the read-only role, and the two traps in
  `/api/export` that make Q-288's coverage fix unsafe on its own.

- [`handoff-2026-08-17-platform-agent-model-and-device-session-findings.md`](../../handoffs/handoff-2026-08-17-platform-agent-model-and-device-session-findings.md) — the standing-agent model (roles, lane contract, Q bands, batons, prompts), the documentation reorganisation and its two CI guards, and six findings from a live APK reinstall + Oura re-sync: the ring key an uninstall destroys, the emulator job that could not pass, `disk_full` in production, and the clock-epoch collision behind 43 wrong sleep windows (Q-536).
- [`handoff-2026-08-17-platform-context-warning-window.md`](../../handoffs/handoff-2026-08-17-platform-context-warning-window.md)
  — the wrap-up warning fired at ~111% while the window was 22% full. It was a `Stop` hook
  (`.claude/hooks/context-usage-warn.mjs`), not a CLAUDE.md rule. Its window constant was 200k
  against a real 1M. **The hook was removed in #1427** (OR-131) because it told sessions to wrap up
  when the rule says keep working; `.claude/hooks/` now holds only `session-start.sh`. History only.
- [`handoff-2026-08-16-platform-public-repo-cut-a4b.md`](../../handoffs/handoff-2026-08-16-platform-public-repo-cut-a4b.md)
- [`docs/handoffs/handoff-2026-08-25-platform-lane-b-nineteen-prs.md`](../../handoffs/handoff-2026-08-25-platform-lane-b-nineteen-prs.md) — **Lane B, nineteen PRs, 2026-08-25.** Q-406, LB-10, Q-499, Q-467, Q-315, Q-538, Q-305, Q-281, Q-282, Q-138, Q-477 complete, E2E restored to green, and five queue-tooling fixes (LB-11, LB-12, PS-6). **The lesson worth carrying: five entries were wrong about their own premise** — Q-282 ("no a11y check in CI"; there is one), Q-305 ("never shown"; shown against a made-up band), Q-315 ("just needs a press"; nothing could press it), Q-138 (two rows already done), Q-555 (does not reproduce). A grep count is not a violator list. Nothing device-verified.
- [`docs/handoffs/handoff-2026-08-24-platform-lane-b-nine-prs.md`](../../handoffs/handoff-2026-08-24-platform-lane-b-nine-prs.md) — **Lane B, nine PRs, 2026-08-24.** Q-486, Q-321, Q-357, Q-328, LB-3, LB-6, LB-7 and Q-359's demotion. Carries the two lessons that cost the most: read the CI *server* log before fixing a CI-only failure, and a spec stubbing an `/api/` route needs `serviceWorkers: 'block'`. **Q-555's fix is written, unmerged and unverified** on `fix/offline-tab-tap-native-fallback`.
- [`docs/handoffs/handoff-2026-10-05-platform-review-sweeps-54-64.md`](../../handoffs/handoff-2026-10-05-platform-review-sweeps-54-64.md) — **Review sweeps 54–64, closed 2026-10-05:** security (RV-190 to RV-199), AI to logic (RV-200 to RV-204), the DV design loop (RV-205 to RV-221). Notes what shipped, what is still queued, and the screenshot channel.
  — Q-49 public-repo cut. **Updated at the Phase B boundary:** A4b has shipped, Oura's material is
  out of the tree, and the handoff now carries what A4b cost beyond the plan — the constants were
  still a build-time dependency and `publish-dry-run` has no build gate to see it (Q-313), the
  measured blast radius was 17 files not 16, and the guards had to go finer than per-`describe`.
  Runbook: [`public-repo-cut-runbook.md`](../../archive/public-repo-cut-runbook.md), steps 8–14 remain.
- [`overview/entries/2026-08-16-public-repo-cut-a4b.md`](../../overview/history-2026-08-15.md)
- [`2026-08-24-recipe-spec-structural-attribution`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-recipe-spec-structural-attribution) — **LB-7, the recipe spec's attribution guard, 2026-08-24** (`getByText('example.com').last()` matched the row's NAME, which is the host while the scrape resolves — measured passing with the attribution deleted and the mock delayed 8 s. It asserts on a `data-testid` row now.)
- [`2026-08-24-metric-bounds-at-keyboard`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-metric-bounds-at-keyboard) — **Q-321, bounds asked at the keyboard, 2026-08-24** (`validation/body-metrics.ts` held every threshold and nothing under `components/`/`app/` imported it, so a 5,000 kg weight was queued and dropped server-side. Three sheets now share `components/health/metric-bounds.ts`; `log-value-sheet.tsx` had no check at all across seven fields.) **Device path not exercised.**
- [`2026-08-24-activity-log-delete-outbox`](../../overview/history-2026-09-10-folded-2.md#2026-08-24-activity-log-delete-outbox) — **Q-328, the activity delete goes through the outbox, 2026-08-24** (the one activity-log write with no outbox domain; `softDeleteActivityLogPending` not `deleteActivityLog`, because a queued delete must stay `pending` until its push is confirmed). **Offline path not exercised** — `Gate: device`.
  — the A4b journal entry.

- **[`2026-09-28-error-boundary-retries-chunk-load`](../../overview/history-2026-09-29-folded-1.md#2026-09-28-error-boundary-retries-chunk-load)**
  — **LB-184: the root boundary retries a failed chunk load once.** Found as `LB-178`'s third E2E
  cause — a `next/dynamic` chunk failing under `next dev` crashed Home to the boundary and the
  running spec reported *"element(s) not found"*, reading as a broken feature. The fix is
  user-facing too: online, a transient chunk fetch used to dead-end until the owner tapped.
  **The retry guard is module-level and must stay so** — `reset()` remounts the boundary, so a
  state or ref guard reloads forever. Classifier in `lib/chunk-load-error.ts`, matched narrowly
  because a false positive silently reloads a genuinely broken screen.
