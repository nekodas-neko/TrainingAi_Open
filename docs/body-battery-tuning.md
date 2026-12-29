# Body Battery — tuning the model against physiology

Body Battery (`app/api/body-battery/route.ts`, `components/body-battery-card.tsx`)
is computed **on read** from the per-minute Oura heart-rate series. The *shape* of
the curve is physiologically grounded (it tracks real HR relative to resting HR),
but the **rate** constants were chosen by feel, not calibrated:

```
REST_THRESHOLD = 0.05   // HR reserve at/under which the tank charges
CHARGE_RATE    = 0.40   // battery points / min at full rest
DRAIN_RATE     = 0.60   // battery points / min per unit reserve over threshold
```

This doc records what we capture so the model can later be tuned from *feel-based*
to *body-based*, and how to run that analysis.

## What we already record (enough to tune retrospectively)

| Signal | Where | Use in tuning |
|---|---|---|
| Per-minute heart rate | `oura_heartrate` (timestamp, bpm, source) | **Raw input** — lets us *recompute* the battery for any past day with new constants (backtesting), no re-collection needed |
| Resting HR + HRV, daily | `body_metrics.resting_heart_rate`, `hrv_ms` | RHR feeds the HR-reserve calc; next-day HRV is a **validation target** |
| Readiness / sleep / activity scores + daily stress | `oura_daily` (`readiness_score`, `stress_high`, `recovery_high`, …) | Next-day readiness is the primary **validation target**; Oura stress is a cross-check |
| Sleep sessions | `sleep_sessions` | Wake time (anchor timing), overnight recovery context |
| Subjective energy / soreness | `mood_logs` (energy level, sore muscles) | **Subjective ground truth** to correlate against |
| **Daily Body Battery snapshot** | `body_battery_daily` (migration 100) | The model's *output* + the exact inputs/constants that produced it |

### The `body_battery_daily` snapshot (added for this purpose)

Written through on every `GET /api/body-battery` for today, and worked out once more from the whole
day after it ends (#3925, `lib/health/body-battery-settle.ts`). One row per `(user_id, date)`:

- `anchor`, `anchor_source` — opening value (morning readiness) and its source
- `end_value`, `day_min`, `day_max` — the day's trajectory
- `total_charged`, `total_drained` — energy in/out over the day
- `resting_hr`, `hr_max` — the inputs to the HR-reserve calc that were actually used
- `hr_max_observed` — the real peak HR seen that day (for HRmax personalisation, below)
- `hr_sample_count` — how much HR data backed the curve (data-quality flag; low = unreliable day)
- `computed_at` — when the row's inputs were read. Before the day's local midnight it is a part day;
  a write older than the stored one is refused
- `model_version` — constant signature (e.g. `v1:rest0.05:chg0.4:drn0.6`). **Partitions rows by constant set so pre/post-tuning data is never mixed.** Bump it whenever the constants change.

## How to tune (best → worst proxy)

### 1. Validate against next-morning readiness / HRV (the main lever)
Hypothesis: *a day that ends heavily drained should depress the next day's recovery.*

- Join `body_battery_daily.end_value` (and `day_min`) for day `D` against
  `oura_daily.readiness_score` and `body_metrics.hrv_ms` for day `D+1`.
- If days you end low still produce high next-day readiness → **drain is too aggressive** (lower `DRAIN_RATE`).
- If you bottom out at 60 every day while HRV quietly trends down → **drain is too gentle** (raise `DRAIN_RATE`).
- Because raw HR is retained, you can **re-run the whole history with candidate constants** and pick the set whose `end_value` best correlates with next-day readiness — a proper backtest, no waiting.

### 2. Personalise the HR inputs (cheap, high impact)
`hr_max` is currently `220 − age` (a population formula, often ±10–15 bpm off).
`hr_max_observed` captures the user's real peak. Once a credible personal max is
established (e.g. 95th percentile of observed HR over 90 days), feed it into the
reserve calc instead of the formula — this aligns the drain curve with the
actual heart, the single biggest accuracy win.

### 3. Subjective check
Correlate `end_value` / `day_min` with `mood_logs` energy. Catches gross
mis-calibration the data alone won't.

### 4. Oura stress cross-check
Does a day the battery flags as heavy-drain also show high `stress_high` minutes
in `oura_daily`? Persistent disagreement means the drain trigger is off.

## ✅ The analysis has now been run — 2026-08-04

Full evidence: [`docs/reviews/2026-08-04-body-battery-measured.md`](reviews/2026-08-04-body-battery-measured.md).
Queued as backlog **Q-57**. The short version, because it changes what this doc tells you to do:

- **Analysis #1 (the "main lever") FAILS.** `end_value(D)` vs next-day readiness came out at
  **r = −0.06** over 18 pairs. The hypothesis at the top of that section — that ending drained
  depresses next-day recovery — does not hold in this data. **So do not start by tuning the
  constants; there is nothing to fit against yet.**
- **Analysis #2 (personalise HRmax) is confirmed and quantified.** `220 − age` gives 187; the real
  peak across 36 days is 168 and the p95 of daily peaks is 158. Drain is systematically
  under-triggered. Take this one first.
- **Two problems this doc did not anticipate**, both wrong regardless of the tuning target:
  `CHARGE_RATE` is ~3× over (8h of rest = 192 points against a 100-point scale; one day charged
  165; 4 of 19 days pinned at the ceiling), and **drain currently tracks HR *sample count*, not
  effort** — 7 of 19 days have fewer than 200 samples and one has zero, and the card renders those
  with full confidence.
- The last caveat below (**"`hr_sample_count` low ⇒ exclude that day from tuning"**) turned out to
  be the finding, not a footnote: it is more than a third of days, and the *product* needs to
  exclude them too, not just the analysis.

## ✅ The three input fixes shipped — 2026-08-04, `MODEL_VERSION` v4 → v5

Q-57 implemented. **The 36 `v4` days are the baseline; do not pool them with v5 rows.**

**What shipped:**

| | v4 | v5 |
|---|---|---|
| HRmax feeding reserve | `220 − age` = 190 | max of daily corroborated peaks over 90 d = **168** |
| `CHARGE_RATE` | 0.40 /min | **0.20** /min |
| Sparse-day handling | none — rendered as a confident flat line | `confidence.sufficient`, card says "Limited data" |

**Backtested, not reasoned.** Every candidate was replayed over the real 41-day HR series pulled
from production (`oura_heartrate`, 2-minute buckets), walking the same charge/drain formula. Across
the 36 days that have a `body_battery_daily` row:

| | charge/day | drain/day | end µ | pinned at 100 | ended >80 | ended <20 |
|---|---|---|---|---|---|---|
| v4 (190, 0.40) | 41.2 | 28.5 | 71.9 | **14 / 36** | 18 | 2 |
| v5 (168, 0.20) | 18.3 | 36.4 | 49.9 | **0 / 36** | 7 | 6 |

**Two corrections to what the section above told you to do — both found by backtesting:**

1. **The three fixes interact, and applying them as written would have over-corrected.** Lowering
   HRmax *raises* drain (28.5 → 36.4 on its own) while cutting `CHARGE_RATE` lowers charge. Doing
   both at the strengths the review implied (p95 HRmax + `CHARGE_RATE` 0.13) put **11 of 36 days
   below 20 and floored 5 at zero** — the mirror image of the ceiling problem, not a fix for it.
   `CHARGE_RATE` landed at 0.20 (halved, not cut 3×) for that reason.
2. **p95 of daily peaks was the wrong statistic — the max is used instead.** p95 (157) floored the
   battery at zero on 4 days vs 2 for the max (168). Each daily peak is already corroboration-gated
   where it is written, so the max across days is not a single artefact; the 90-day rolling window
   is what stops it ratcheting permanently.

**And one threshold the review guessed wrong.** It proposed gating on 200 or 500 samples. Grouping
all 36 days by waking sample count, the distance the battery actually travelled in a day was:

| samples | days | mean day span |
|---|---|---|
| <100 | 7 | **8** |
| 100–199 | 7 | 25 |
| 200–499 | 8 | 35 |
| 500–999 | 8 | 27 |
| 1000+ | 6 | 40 |

The cliff is **below 100**, not at 200. The gate ships as a *rate* (6 waking samples/hour, ≈100 over
a 16-hour day) because the same absolute count means different things at 8am and 10pm.

**Note for anyone re-running the analysis:** `body_battery_daily.hr_max` now records the ceiling
the walk **actually used** (the resolved value), not the age estimate — on v4 rows it is the age
estimate, on v5 rows usually the observed peak. Split by `model_version` before comparing.

## ✅ v7 — waking-rest offset, 2026-10 (issue 2235)

The charge ceiling is **resting HR + 9 bpm** (`WAKING_REST_OFFSET_BPM`, `lib/health/body-battery-day.ts`),
passed to the walk as `restThresholdFromOffset(9, reserve)`. It was 0.05 of reserve (about 6 bpm
over a resting HR measured asleep), so ordinary seated waking HR drained, and the line moved every
time hrMax was re-estimated. The rates are unchanged; the stamp is `v7:rest+9bpm:chg0.12:…`.

- **The fit** (Orchestrator, on the owner's 56 finished days through the shipped walk): offsets 8, 9
  and 10 pass the mean, @0 and @100 tests; none reaches sd ≥ 28, because spread is set by the gain,
  not the threshold. 9 sits nearest the middle of the 55–65 band (mean end 59.4, 4 days at 100).
  Signed by the owner 2026-10-05. The table is on issue 2235.
- **Edge:** a reading exactly at resting HR + 9 still charges (`hrr <= restThreshold`), as in the fit.
- **Days moved:** every stored day is re-stamped by the re-derive. On the owner's history the
  proposal measured a median +12 end-of-day points, max +34. On the repo's synthetic 28-day fixture
  (`app/api/admin/rederive-body-battery/__tests__/waking-rest-2235.test.ts`) 22 of 28 days end
  higher (+1 to +53), none lower; the 6 that stay were already at 100.
- **History:** re-derived by the owner through `POST /api/admin/rederive-body-battery` after a
  verified snapshot. Steps: `docs/admin-actions.md` §11. The re-derive overwrites each day's row in
  place (one row per user and day), so the snapshot is the only copy of the v6 values.
- Not shared with the Activity score's move hours or the HR grade, which stay on 0.05 HRR (issue 2743).

## ✅ v8 — goal-based exercise drain, 2026-11 (issue 3495)

Owner sign-off 2026-11-03, with the condition that every source is interchangeable. The walk is
v7's; on top of it `packages/shared/src/health/body-battery-exercise.ts` adds:

- **Workouts:** each finished workout costs `WORKOUT_DRAIN_SHARE` (0.5) of the morning level per
  session-volume goal of volume, drawn across the workout's own span.
- **Steps:** the day's step count (`dayStepCount`) costs `STEP_DRAIN_SHARE` (0.45) of the morning
  level per step goal, spread over the waking span (a day's total has no times).
- Past the goal, up to `GOAL_RATIO_CAP` (1.5) times it.
- **The gate is capability, never source or date:** a workout drains only when a per-minute
  heart-rate series (readings ≤ 90 s apart) covers less than 80% of it; the steps only when one
  covers less than 80% of the waking day. Where the walk can see the training it keeps it.
- **Rest does not refill training** (the proposal's question 2): on a day with any exercise drain the
  walk's level is held at or under the morning mark before the drain comes off. A day with no
  exercise drain is v7 exactly.
- **History:** the re-derive leaves every stored day before `BODY_BATTERY_RESCORE_SIGNED_OFF_FROM`
  (2026-10-17) as it is, reported `before-sign-off`. Before the switch the ring's daytime heart rate
  was not per-minute either, so the capability gate alone would have moved those days.
- ⚠ The shares are set from the owner's 19 Aug checkpoints (everything hit ends near 0, a workout
  alone keeps a reserve), not fitted. The proposal's pass tests are run on a replay before release.
  Stamp: `v8:rest+9bpm:…:exw0.5:exs0.45:cap1.5:pm0.8`.

## The replay harness (#3925)

`scripts/tuning/body-battery-replay.cjs` replays the app's own finished-day recompute,
`finishedBodyBatteryDay` (`lib/health/body-battery-replay.ts`), which `rederiveBodyBattery` writes
through. It records the repository reads that function makes and replays the function on them, so
it is on whatever model ships (v9 today: the v8 exercise drain, version-keyed baselines, the
readiness anchor on the 75-centred scale) and holds no copy of a constant or a formula. Until
#3925 it bundled the v7 walk alone, with the route's constants mirrored by hand.

- `--capture FROM TO USER_ID` records from a database on this machine only (`LOCAL_DATABASE_URL`);
  it refuses any other host and every repository method that is not a Body Battery read.
- `--replay` and `--count` run the recompute on the recording. `--count` prints how many finished
  days would change end value if finalised from the full day, by band, and how many have no row.
- **Production, read-only:** the agent-key job `rederive-body-battery` with `dryRun: true` (no
  approval needed) runs the same recompute on production and writes nothing. Save each 31-day
  response and run `--count-report FILE...`: counts and bands only, safe for a public issue.
- `lib/health/__tests__/body-battery-replay-3925.test.ts` holds the harness to the app: a fixture
  day replays to exactly the row the re-derive writes.

## Open follow-up

- **[ ] Re-run analysis #1 against v5 once ~2 weeks of v5 days exist.** It failed on v4
  (`end_value(D)` vs next-day readiness, r = −0.06 over 18 pairs) — which is why the constants were
  set from distributional plausibility rather than fitted to an outcome. **v5 has not fixed that
  and does not claim to.** If the correlation is still absent on v5 days, the next question is
  whether end-of-day battery is the right predictor at all, not which constant to nudge.
- **[ ] The anchor ("start number") is still readiness, unexamined.** All 19 reviewed days anchored
  on readiness, which itself swings 29–87. Q-42 (extract the shared readiness composite) is the
  structural half of that.
- Useful real-world data points to collect meanwhile: "on [day] I did [hard session / nothing],
  battery read X at end of day, woke feeling Y / readiness Z."

### When a finished day is written (#3925)

Behind the readiness read and every route that brings health data in (sync push, the health
imports, heart-rate upload, the Oura webhook and daily reconcile), each finished day of the last 7
that is due is recomputed with `finishedBodyBatteryDay`, 3 a pass, through the same per-day step as
the re-derive job (`lib/health/body-battery-rescore-day.ts`). The day ends at midnight in the
person's stored timezone, whatever the caller's session says.

- **Never settled** (`computed_at` before the day's local midnight): due at once, taken first, newest
  first.
- **Settled:** due again when heart rate, a workout, a sleep, the day's body metrics, a logged
  activity or the source's daily row was written since (less a 2-minute commit margin), and
  `computed_at` is more than 60 minutes old. Least recently computed first. The hour matters because
  a routine health sync re-stamps rows it did not change.

The job's guards hold: no
row is created, a recompute that lost a read is not stored, a measured day is never replaced by one
with no movement, and no day before `BODY_BATTERY_RESCORE_SIGNED_OFF_FROM` is touched.

### Caveats
- A day the app never stored (no row) still has none, and a day older than the 7-day look-back is
  left to the re-derive job.
- `hr_sample_count` low ⇒ exclude that day from tuning (ring not worn / not synced).
