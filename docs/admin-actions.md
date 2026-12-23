# Admin, maintenance and debug actions: catalogue

Read-only research against `main` in `/home/user/TrainingAi_Open`, 2026-10-06. This extends
`docs/admin-control-inventory.md` (OR-115 / #2250) and does not contradict it. That doc sorts each
**card** by nature (diagnostic / remedy / one-off) and recommends keep, hide or delete. This one goes
down to each **button**: what it calls, its scope, whether it is safe to repeat, and how dangerous
it is. The inventory's findings still hold. There are two admin surfaces, `/admin` (with
`/admin/oura-ble` and `/admin/data-capture` under it) and
`/more/settings/developer`. Nothing is unreachable. The "one-off" header on the set-HR backfill was
wrong, and #2379 fixed it.

**Retired in #2862 (owner's calls of 26 Oct 2026).** Removing code deletes no data. The nine probes
and their consoles are gone, and so is the null-decoded backfill and the exercise screen's "AI all"
button. Routes removed: `GET /api/admin/device-comparison`, `GET /api/admin/app-load-report`,
`GET /api/oura-ble/comparison-harness`, `daytime-coverage`, `workout-sensors`, `battery-analytics`,
`step-counter-export`, `GET /api/oura-ble/samples/step-backfill-preview` and
`POST /api/oura-ble/samples/backfill-null-decoded`, plus the `allowStepsDecrease` option of
`samples/redecode`, the `/admin/cadence` page and the Live HR test and SleepNet dump consoles.
Rows below that describe them are removed; the dated findings and duplicates keep a pointer to
this note where they mention them. The ring archive (`oura_raw_samples`, `oura_raw_packed`) and
**Pack** are untouched.

**Auth legend.** *admin session* means the route calls `requireAdmin` on the NextAuth session, and
the page itself is `isAdminUser`-gated. *native* means a Capacitor `OuraBle` plugin method, which
runs only in the APK and has no server auth. *user session* means any signed-in user. *local* means
browser or device storage only. **No admin write route accepts a bearer token.** The admin
bearer routes are reads: `db-query` and `replay` (`CLAUDE_DB_QUERY_SECRET`), `day-review`
(`ADMIN_EXPORT_SECRET`) and `db-snapshot` (`ADMIN_SNAPSHOT_SECRET`). The one write path for a
bearer is the **agent key** (`/api/agent-actions`, `AGENT_ACTIONS_SECRET`, section 12), which runs
only the jobs listed there, through the same code as the buttons.

**Danger legend.** none · slow (long server job or radio time) · ring-state (changes the ring's
on-device config) · **destructive** (data or credentials are lost or rewritten, and cannot be undone
in the app).

Line numbers point at the `<Button>` or `onClick` line.

---

## 1. `/admin/oura-ble`: step 1 "Before you start" (server only, works on desktop)

| Screen > section > button | File:line | Calls | What it does | Scope | Safe to repeat? | Auth | Danger | When to run |
|---|---|---|---|---|---|---|---|---|
| … > **Reclaim disk — VACUUM FULL (Lever 1c)** + table picker | `db-footprint-card.tsx:238` (confirm) | `POST /api/admin/vacuum {table}` (allowlist `VACUUM_FULL_TABLES`: `oura_raw_samples`, `error_events`, …) | Rewrites one table to give dead-tuple space back to the OS. No rows are lost. | one table | Yes, idempotent. Rate limit 4/min. | admin session | slow. Takes an ACCESS EXCLUSIVE lock, so **the APK's ingest blocks while it runs**. | After Lever 1b, after a Pack, or when `error_events` has bloated. |
| … > **Pack sealed frames (Lever 5)** | `db-footprint-card.tsx:245` (confirm) | `POST /api/oura-ble/samples/pack` | Moves sealed buckets older than 7 days from `oura_raw_samples` into compact blobs in `oura_raw_packed`. Each bucket is proved equal by re-reading it, and only then are the originals **deleted**. | full history (sealed only) | Yes, idempotent. A bucket that cannot be proved equal is refused and left alone. Rate limit 10/min. | admin session | **destructive**. It is the only control that deletes archival rows. ⚠ CLAUDE.md says "Never prune or mutate the server raw archive", and the dialog says "moved, not discarded". The owner should treat it as confirm-first. | When disk pressure calls for it, then VACUUM `oura_raw_samples`. |
| … > Refresh icon / **Device metrics panel** | `db-footprint-card.tsx:193`, `device-metrics-panel.tsx:14` | `GET db-stats`, `GET samples/pack`, `GET admin/vacuum`, `GET device-metrics` | Reads only. | n/a | yes | admin session | none | Before any Lever. |

## 2. `/admin/oura-ble`: step 2 "Drain & re-sync" (`OuraBleDebug`, APK only)

### 2a. Ring key

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Ring key > **Save** (shown only when no key is stored) | `components/oura-ble/oura-ble-debug.tsx:448` | native `setKey({hex})` | Stores the 32-hex ring key in the phone's keystore. | device | Yes, it overwrites. | native | **destructive if the hex is wrong**: the old key is replaced, although the field only appears when no key exists. | First setup, or recovering from a key backup. |
| Ring key > **Show key for backup** / **Copy** / **Hide** | `:459`, `:464`, `:465` | native `revealKey()`, clipboard | Shows the key so it can be backed up. Nothing changes. | device | yes | native | none (but it puts a credential on screen and on the clipboard) | Before any uninstall, device change or APK re-sign. |
| Data · Ingestion · Retention > Danger zone > **Clear key** | `:614` | native `clearKey()` | **Deletes the ring's BLE key from the phone.** | device | n/a | native | **DESTRUCTIVE AND IRREVERSIBLE** unless the key was backed up. It has **no confirm dialog**: one tap on a ghost button. Without the key the ring cannot be reached, and per CLAUDE.md recovering it means re-onboarding through the official Oura app, which is forbidden. | Practically never. ⚠ It needs a confirm, or should be removed (see finding F1). |

### 2b. Primary actions

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| **Sync & Redecode** | `:486` → `syncAndRedecode` `:387` | native `ensurePermissions` + `startService` (if stopped), native `drainHistory()`, then a wait for the upload to settle (`lib/oura-ble/upload-settle.ts`), then `runRedecodeJob('')`, which does `POST /api/oura-ble/samples/redecode?async=1` and polls `GET ?jobId=` | Drains new ring events, then re-runs every server decoder and the **full-history** rollup. | ring: since cursor. Server: **full history**. | Yes, idempotent. The server allows one job at a time, and a second press follows the running job (a plain redecode). Rate limit 4/min. | native + admin session | slow (a full-history re-aggregate, minutes; the cause of a 2026-08-13 outage before it moved off the request loop) | After a release that changes a decoder, the sleep stager or a rollup step. The wait polls the service status until no drain is running and the acknowledged-frame count (`ingestPosted`) has held still for 4 s, up to a 90 s ceiling, so the pass sees the frames the drain just uploaded (issue 2383, item 5; it used to be a fixed 4 s). Past the ceiling it redecodes what has landed and the console says so. On an APK that reports no `ingestPosted` it falls back to the old fixed 4 s. |
| **Sync now** | `:489` → `syncNow` `:255` | native `startService` (if stopped) + `drainHistory()` | Pulls new ring history from the resume cursor. Native ingest POSTs `/api/oura-ble/samples` and triggers the incremental rollup. | since cursor | Yes, idempotent. The server dedups. | native | none | Any time data looks stale. |
| **Start** / **Stop** | `:493` / `:498` | native `ensurePermissions` + `startService` / `stopService` | Starts or stops the background BLE service. | device | yes | native | Stop halts all background sync until the next Start. | Troubleshooting. |
| **Allow** (battery exemption banner) | `:514` | native `requestBatteryExemption()` | Opens the Android dialog for battery-optimisation exemption. | device | yes | native | none | One-time setup. |
| Recorded to server > refresh icon | `:528` | `GET /api/oura-ble/samples/summary` | Reads only. | n/a | yes | admin session | none | |

### 2c. Domain sections

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Data · Ingestion · Retention > History & sync > **Drain history** | `:608` | native `drainHistory()` | Same as **Sync now**, but it does **not** start the service if it is stopped. | since cursor | yes | native | none | Duplicate of Sync now. |
| … > **Full re-sync** | `:609` → `fullResync` `:272` | native `drainHistory({fromZero:true})` | Re-pulls the ring's **entire** buffer from cursor 0. | full ring buffer | Yes, idempotent. The server dedups. No confirm. | native | slow (long radio time and battery, heavy ingest) | After a recovery, re-key, decoder or protocol change, or dropped data (runbook §4). |
| … > **Redecode** | `:610` → `redecode` `:282` | `runRedecodeJob('')` (same as above) | Server-only full-history redecode and re-aggregate, with no drain. | **full history** | yes (single-flight) | admin session | slow | After a decoder or rollup release, when the ring data is already on the server. **Duplicate:** Sync & Redecode = Sync now + this. |
| Sleep > Frames > **Dump sleep frames** | `:625` | `GET /api/oura-ble/samples/raw?tags=49,4c,…&limit=200` | Writes sleep-family frames to the log. | newest 200 | yes | admin session | none | Decoder investigation. |
| Sleep > Sleep epochs (debug) > **Compute** | `:638` → `sleepEpochs` `:398` | `POST /api/oura-ble/samples/redecode?date=D&dump=1` | Per-epoch staging diagnostic for one night. **A pure read** since issue 2383 (it used to re-run the recent-window rollup). The `dumpOnly` path in `lib/oura-ble/rollup/run.ts` computes the night and returns before any write step. It reads the full 35-day window from the newest clock anchor, so a night older than the rollup watermark still resolves (older than 35 days returns no night). | one date. Writes nothing. | Yes, deterministic. Uses the redecode rate limit (4/min). | admin session | none in practice | Tuning the stager. |
| Steps · Activity · Energy > Accelerometer > **Accel** / **Stop accel** | `:648` / `:649` | native `startAccel` / `stopAccel` | Streams raw 0x33 accelerometer data. | live | yes | native | ring-state (battery) | Step investigation. |
| … > Measurements > **Enable measure** | `:659` | native `enableMeasurement()` | Turns the ring's measurement features back on. | ring config | yes | native | ring-state | Restores state after Measure OFF or Steps OFF. |
| … > **Enable steps** | `:660` | native `setFeatureMode({0x0b, 0x01})` | Sets REAL_STEPS to automatic. | ring config | yes | native | ring-state | |
| … > **Feature status** | `:661` | native `featureStatus()` | Reads only (to the log). | n/a | yes | native | none | |
| … > **Steps OFF** | `:662` | native `setFeatureMode({0x0b, 0x00})` | Turns ring step recording off. | ring config | yes | native | **ring-state**: no step data until it is turned back on | Probe only. |
| … > **Measure OFF** | `:663` | native `setFeatureMode` ×3 (DAYTIME_HR, SPO2, REAL_STEPS set to 0) | Turns **daytime HR, SpO₂ and steps** off on the ring. The code comment says they come back on at reconnect via Enable measure. | ring config | yes | native | **ring-state**: daytime data is lost until it is restored | Probe only. The label does not say it turns off HR and SpO₂. |
| … > Frames > **Dump step frames** | `:671` | `GET samples/raw?tags=7e,7f,50,51,52&limit=120` | Writes frames to the log. | newest 120 | yes | admin session | none | |
| … > Step calibration > **Mark start** | `step-calibration.tsx:241` | calls `onSync` = **Sync now** (drain) then reads | Drains the ring and records a ds marker. | since cursor | yes | native | none | Step calibration. |
| … > Step calibration > **Sync + compute** / **Compute only** / **Clear** | `:244` / `:247` / `:287` | drain + `GET samples/raw?tags=7e,7f` / read / local state | Gate estimate over the marked span. Clear empties the capture list in the page. | marked span | yes | native + admin session | none (Clear drops the unsaved captures on screen) | |
| … > Live step test > **Auto capture: ON/OFF** | `live-step-test.tsx:277` | localStorage flag | When ON, detected walks briefly turn measurements off, capture accel and post steps. | device setting | yes | local | ring-state while active | Off by default. |
| … > Live step test > **Start live test** / **Stop** | `:313` / `:312` | radio lock + native `startAccel` / `stopAccel` | Counts steps live from accel. | live | yes | native | ring-state (radio is exclusive) | |
| … > Live step test > **Save result** | `:333` | `POST /api/oura-ble/live-steps` (upsert; a failure is queued in localStorage) | **Product write.** Stores a counted step window that the rollup merges into that day's steps. | one window (today) | Yes, an upsert per window. | user session (not admin-gated) | none, but it changes a real day's steps | After a counted walk. |
| … > Continuous step capture > **Continuous capture: ON/OFF** | `continuous-capture-card.tsx:65` | `getContinuousCapture().setEnabled()` | When ON: REAL_STEPS is off 07:00–22:00-ish, accel streams, and chunks post for gait counting. | ongoing | yes | native + user session | **ring-state**, battery, and step data depends on the app staying alive | Production experiment toggle. |
| … > **Diagnostics JSON** / **Copy** | `:80` / `:81` | local | Exports diagnostics. | n/a | yes | local | none | |
| Cardio · Body-comp > Connection > **Battery** / **Info** / **SyncTime** | `:702` / `:703` / `:704` | native `readBattery` / `readInfo` / `syncTime` | Reads, except SyncTime, which sets the ring clock. | ring | yes | native | SyncTime: low ring-state (clock anchor) | |
| … > Heart rate > **Live HR** / **Stop HR** / **Fast-HR on** / **Fast-HR off** / **Exercise-HR live** / **Daytime-HR live** / **HR burst** | `:710`–`:716` | native `startLiveHr`, `stopLiveHr`, `fastHr`, `setFeatureMode({0x03,0x03})`, `setFeatureMode({0x02,0x03})`, `triggerHrBurst` | HR investigation levers. | live, ring config | yes | native | ring-state (feature modes persist until changed), battery | Investigation only. |
| … > Diagnostics > **HR coverage** | `:720` | `GET samples/raw?tags=80,60,86&limit=1000` | Lists HR gaps longer than 3 min. | newest 1000 | yes | admin session | none | |
| … > Battery soak > **Start soak** / **Stop soak** / **Copy soak JSON** | `battery-soak-test.tsx:66` / `:65` / `:82` | `getBatterySoak()` (REAL_STEPS off, continuous accel) | Measures how fast the battery drains while streaming. Stop restores steps. | multi-hour | yes | native | **ring-state** until Stop (steps not recorded) | Battery study. |
| Log & frames > **Copy** / **Clear** | `log-console.tsx:28` / `:38` | local | Copies or clears the on-screen log. | n/a | yes | local | none | |

## 3. `/admin/oura-ble`: step 3 "Verify what landed"

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Raw store > **Read stats** | `raw-store-status-console.tsx:60` | native `rawStats()` | On-device raw-store row counts, disk use and low-disk flag. | device | yes | native | none | Runbook step 3b, after every drain you care about. |

## 4–5. `/admin/oura-ble`: steps 4 "Validate" and 5 "Feasibility probes" (retired in #2862)

Both sections are gone: the comparison harness (ring HR and daytime HRV against the H10), Live HR
test, the step-counter export, the SleepNet dump, and the workout-sensor, daytime-coverage and ring
battery probes. The page now runs 1 (before you start), 2 (drain), 3 (verify) and 4 (maintenance, the
old step 6). The one-night dump is still reachable through Sleep > Sleep epochs > **Compute**.

## 6. `/admin/oura-ble`: step 4 "Maintenance & corrections" (was step 6)

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Ring re-key > **Declare a re-key** (+ note) | `rekey-declaration-card.tsx:130` (confirm) | `POST /api/oura-ble/rekey` | Records a pending declaration. The **next drain** consumes it and opens a new clock epoch. | next drain onward | **No.** A second declaration after the first is consumed opens a second epoch. Rate limit 5/min. | admin session | **destructive / irreversible once consumed**: every timestamp in the epoch depends on it. A wrong declaration re-times history. | Only right after re-keying with `open_oura`. |
| Ring re-key > **Cancel declaration** | `:118` | `DELETE /api/oura-ble/rekey` | Withdraws a pending declaration that has not been consumed. | pending row | yes | admin session | none | Only if the declaration was a mistake and no drain has happened yet. |
| Daytime-stress bucket backfill > **Dry run** | `stress-backfill-console.tsx` | `runRedecodeJob('stressBackfill=1')`, i.e. `POST /api/oura-ble/samples/redecode?async=1&stressBackfill=1` (dry run is the default) | Computes, from stored data, which past days would gain `oura_daytime_stress_buckets` rows, and reports it. **Writes nothing.** Uses the rollup's own series builder (`lib/oura-ble/rollup/stress-series.ts`) over the raw frames (both tiers, read-only), the nightly summary baselines, the fitted daytime-HRV model and the recorded sleep windows. | full history | yes | admin session, `rateLimit` 4/min, strict query | slow (a full-history raw read, in the rollup worker, in the one job slot) | Before the write, always. Compare its numbers to the write's (see the entry below). |
| … > **Add N buckets** | `stress-backfill-console.tsx` (confirm; offered only after a dry run found something to add) | `runRedecodeJob('stressBackfill=1&dryRun=false')` | **Adds** the missing buckets. **Add-only (issue 2236):** it never deletes a bucket and never changes one. A day that already has any bucket is skipped whole, and each insert is `ON CONFLICT DO NOTHING` on `(user_id, bucket_mid)`. Today is left to the forward writer. A day it cannot score (no raw data, no model, no HRV or resting-HR baseline, no temperature, no scorable bucket) is reported with the reason and gets nothing. One transaction that **rolls back** unless the rows written equal the rows planned. It is a separate job kind (`stress-backfill`), so a plain redecode, a step backfill or another full-history pass cannot join it or be joined by it: a request while another kind runs gets **409**, nothing started. The console says *Done … added* only when the finished job's `kind` is `stress-backfill` and its report says it was not a dry run. | full history | yes: a second run finds every day populated and adds 0 | admin session | additive only; no deletes, no overwrites. slow. **Production run: snapshot first** (policy below). | One-off, by the owner or the Orchestrator, after a verified snapshot and a dry run whose numbers were read. **Agent path:** job `stress-backfill` (section 12; added to the key by the owner's 2026-10-08 decision on issue 2381). |

### 6a. Running the stress-bucket backfill in production (issue 2236)

Policy (docs/rules/git-safety-and-packages.md): it only adds rows, but it is a production write, so
the order is fixed. The owner or the Orchestrator runs it, after the snapshot; the Orchestrator does
so with the agent key's `stress-backfill` job (section 12), the same steps with `dryRun` in the body.

1. **Snapshot first**: take a database snapshot and verify it restores (as for any production write).
2. **Dry run** (the default): `POST /api/oura-ble/samples/redecode?async=1&stressBackfill=1`, then poll
   `GET ?jobId=…`. The finished job carries `stressBackfill`, the report, and `kind:
   "stress-backfill-dry-run"`. Nothing is written.
3. **Read the report and compare**:
   - `range` and `daysConsidered`: completed days that have a nightly summary row.
   - `daysSkippedPopulated`: days that already have buckets. Expect the days the forward writer
     covered (production history begins 2026-08-24, about 26 buckets a day).
   - `daysToGain` and `bucketsToAdd`: expect roughly 20 to 26 buckets for each gaining day.
   - `daysCannotCompute`, `cannotComputeByReason` and `cannotCompute`: each such day gets nothing, with
     its reason (`no-raw-data`, `no-daytime-hrv-model`, `no-night-hrv-baseline`,
     `no-resting-heart-rate`, `no-temperature-in-day`, `no-scorable-buckets`). Depth is bounded by the
     packed raw tier (`oura_raw_packed`), so very old days will report `no-raw-data`.
   - `depth`: first and last day that would gain buckets. This is the achieved back-fill depth.
4. **Write**: the same request with `&dryRun=false`. The job's `kind` is `stress-backfill`, and its
   report has `dryRun: false` and `bucketsWritten`, which must equal the dry run's `bucketsToAdd`
   (the transaction rolls back and the job reports an error if they differ).
5. **Confirm**: run the dry run again. Expect `daysToGain: 0`, `bucketsToAdd: 0`.

If the job slot is held by a redecode or a run of the other stress kind, the request
gets 409 and starts nothing; wait for the running job, then ask again. A second press of the same kind
follows the running job.

## 7. `/admin` (tabs)

| Screen > section > button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Admin > users > **activate / deactivate icon** (UserCheck / UserX, no visible text; `aria-label` Activate / Deactivate) | `app/admin/admin-content.tsx` (`UserRow`) | `PATCH /api/admin/users {userId, action}` | Turns a user's `isActive` on or off. Deactivate opens a confirm naming the user; activate is one tap. | one user | yes | admin session | Fixed (#2383 item 3): the route refuses to deactivate the signed-in admin (`400 Cannot deactivate yourself`, the same shared check DELETE uses, before any write), and the admin's own row shows no deactivate icon. A deactivated user is sent to `/pending` (`auth.ts`) until an admin activates them. **Switching an account off ends its sign-ins for good** (#4990): every native token family and web session, in the same transaction. The person signs in again once it is back on; nothing on their phone is wiped and unsent changes are kept. Switching on ends any sign-in that is left as well (accounts switched off before this, or a sign-in still completing at the switch-off). If ending them fails the account is still switched off and the route answers 424 saying so; if it fails at switch-on the account stays off. Their Oura connection is kept, but nothing is pulled while off: webhook events are dropped and the daily reconcile skips them (#4991). After reactivation the reconcile reads 3 days, and its weekly pass (Wednesday, their local time) 14, so **after more than 7 days off some older days, and older deletions, may be missing** until someone runs the `oura-cloud-backfill` job over that range by hand. | Approving invitees. |
| … > **delete icon** (Trash, Pending section only) | `app/admin/admin-content.tsx` (`UserRow`) | `DELETE /api/admin/users` | **Hard-deletes** a signup that never got in. Refused with **409** for any account that has data under it (issue 2695). | one user | no | admin session | **destructive**; fixed (issue 2651): opens a confirm naming the user ("permanently deletes their account and everything under it"); hidden on the signed-in admin's own row; the route still refuses self (400). **issue 2695: the server decides, not the screen.** `repo.deleteAccount(id, {onlyIfNoData: true})` checks inside its transaction after the row lock, over every table whose FK to `users` is `ON DELETE CASCADE` (read from the live schema, so a new table is covered), ignoring only what `upsertUser` seeds every signup with (progression styles, built-in phase sets). The Users tab splits inactive users: **Pending** (`hasData` false: Activate and Delete) and **Deactivated** (has data, or unknown: Activate only, no trash). A person's own Delete Account is unchanged | Rejecting a signup. |
| … > **Make admin / Remove admin** (ShieldCheck / ShieldOff, active users; `aria-label` Make admin / Remove admin) | `app/admin/admin-content.tsx` (`UserRow`); Preview: More → Admin Console → Users | `PATCH /api/admin/users {userId, action: 'grant-admin' \| 'revoke-admin'}` → `setUserAdmin` (`lib/data/postgres/slices/admin-grants.ts`) | Sets `users.is_admin` on an active user. Both ask first. A grant that changes nothing (already admin, or yourself) answers ok and writes no audit row. | one user | yes | admin session | **auth change.** One transaction: both user rows locked in id order, the acting admin re-checked on the locked row, an active target required for a grant (400 otherwise), the row count checked, and an `agent_action_log` row (`admin-grant-admin` / `admin-revoke-admin`, actor `admin:<id>`, target, no email) written in the same transaction. **Only the owner removes admin** (`lib/admin-owner.ts`: the first of `CLAUDE_RO_OWNER_USER_ID`, `ADMIN_EXPORT_USER_ID`, `WEBHOOK_USER_ID` that is set, and it must name an existing, active admin, else the owner is unresolved and every removal is refused). Nobody removes their own admin (400, ids compared case-insensitively), so one admin always remains. Only the owner deactivates the owner or another admin. A refusal because the owner setting is unset, malformed or names no active admin says so ("The owner account is not configured…") and logs one `console.warn`, instead of the plain "Only the owner can…" a non-owner gets. 30 a minute per admin. **Refusals are not audited:** the log records changes, and a refused call changes nothing; an unaudited refusal is a 403 or 400 and a `console.warn` line without an email, so a non-owner admin cannot fill the append-only log by retrying. | Giving a trusted person the console, or taking it back. |
| … > **Reset data** (Eraser icon, `aria-label` Reset data) | `app/admin/admin-content.tsx` (`UserRow`, `confirmReset`) | `POST /api/admin/users/reset-data {userId, confirmEmail}` | Erases everything the account holds and keeps the account: id, email, sign-in identities, password hash, `is_admin`, `is_active`, `created_at`, timezone. Profile, goals, preferences and friend code start over (the built-in progression styles and phase sets are put back). Friendships are removed too. The Oura grant is read first and revoked at Oura only after the reset commits. | one user | no | admin session; yourself or a non-admin only, and the owner's account only by the owner | **destructive; requested by the owner on 26 Oct 2026 (#3369), and awaiting the owner's review of the PR.** It runs the account-deletion cascade (`erase` in `lib/data/postgres/slices/account-deletion.ts`) and puts the users row and identities back under the same id in the same transaction, so it removes exactly what a deletion removes, and `account-reset.test.ts` reads the export map back as the oracle (every `EXPORTED` scope zero, soft-deleted rows included, the account still resolves by Google subject, Apple subject, email and password hash). Rows outside the cascade are treated as a deletion treats them. **Another admin's account is refused (403) in the transaction, after the row lock, and the owner's account is refused to everyone but the owner by id** (`resolveOwnerUserId()` in `lib/admin-owner.ts`: `CLAUDE_RO_OWNER_USER_ID`, else `ADMIN_EXPORT_USER_ID`, else `WEBHOOK_USER_ID`). Only the owner can remove admin from anyone (`PATCH /api/admin/users`), so no admin can demote the owner and then wipe him. If the owner cannot be resolved, every admin account is refused. The acting admin is re-checked on the row locked inside the transaction. The target's email is typed in the dialog and checked on the server; a wrong one is a 400 and nothing is revoked or removed. Rate limit 10 an hour per admin. **Devices:** `users.sessions_valid_from` is set to the commit time and every web session or native token signed in before it is refused (`lib/auth/session-cutoff.ts`, read where `auth()` and `bearerSession` already re-read the user row); the cascade deletes the native refresh tokens. A phone that signs in again with the old rows still on it compares `/api/account/data-epoch` with its own record and wipes before its first push or pull (`lib/local-store/data-epoch.ts`), and every write it makes carries the epoch it has wiped for: the server answers 409 to a write that does not (`middleware.ts`), which wipes and reloads the app. Preview wipes the account's own scope, queued writes included, before its stores open when the server's epoch is newer; a phone with no record that holds other accounts' scopes loses those scopes only (`mobile/src/features/account/device-record.ts`). See `docs/rules/offline-first-and-storage.md`. **What it cannot do (the dialog says so too, `packages/shared/src/admin-wipe-copy.ts`):** stop data coming back from outside sources. Health Connect's history window is imported again on the phone's next sync, events still undrained on the ring arrive when it next connects, and Oura Cloud returns its data if the person reconnects. Each is a fresh import into the empty account, not a restore. **Audit:** one `agent_action_log` row (`admin-reset-user-data`, actor `admin:<id>`, target, per-table counts) written in the same transaction, so a reset that cannot be recorded does not happen. **Refusals are not audited:** a refused reset changes nothing and answers 400 or 403, with no audit row. | Giving a tester a fresh start without a new signup. |
| … > **Delete account and data** (Trash icon, `aria-label` Delete account and data) | `app/admin/admin-content.tsx` (`UserRow`, `confirmErase`) | `DELETE /api/admin/users {userId, confirmEmail}` | Deletes an account that holds data. With `confirmEmail` the 2695 no-data rule is lifted; without it the route behaves exactly as before. | one user | no | admin session; a non-admin who is not you | **destructive; requested by the owner on 26 Oct 2026 (#3369), and awaiting the owner's review of the PR.** Same transaction, same refusals (another admin 403, wrong email 400, yourself 400), Oura revoked after the commit, same audit row (`admin-delete-account`; the log's target link is SET NULL with the account, so the id is also in `parameters.targetUserId`, and the email is never recorded). Every device is signed out because the account no longer exists. **What it cannot do (the dialog says so too):** stop data coming back from outside sources. Health Connect's history window, events undrained on the ring and Oura Cloud can all refill an account the person signs up for again; see Reset data above. **Refusals are not audited**, same as a refused revoke: a refused delete changes nothing and answers 400 or 403, so a non-owner admin cannot fill the append-only log by retrying. | Removing a tester, or someone who wants to sign up again from scratch. |
| Admin > invites > **+** / **trash icon** | `:214` / `:222` | `POST` / `DELETE /api/admin/invites` | Adds or removes an invite email. | one email | yes | admin session | low; the trash opens a confirm naming the email (issue 2651) | |
| Admin > feedback > **Delete** → **Confirm delete** | `:340` → `:326` | `DELETE /api/admin/feedback/[id]` | Deletes a feedback report. The response is not checked: the row is removed from the UI even if the call failed. | one row | n/a | admin session | **destructive**: BugFix reads this inbox | After the report is triaged into an issue. |
| Admin > devices > 2 rows | `:247–248` | navigation | Opens `/admin/oura-ble` or `/admin/data-capture`. | | | | none | |
| Admin > exercises > Exercise GIFs > **Mirror all** | `components/admin/exercise-manager.tsx:530` | `POST /api/admin/mirror-dataset-gifs {exerciseName}` per exercise, 300 ms apart | Mirrors dataset GIFs for exercises that have none (or only an external mirror). | whole library | yes (skips covered ones) | admin session | slow | After adding exercises. |
| … > **Stop** (progress banner) | `:597` | local abort flag | Stops a bulk loop. | | | | none | |
| … > **Review GIFs** → **Wrong** / **Looks right** | `:548` → `gif-review-sweep.tsx:147/156` | `PATCH /api/admin/exercise-media-review` | Records a review verdict. No AI call. | one GIF | yes | admin session | none | |
| … > AI style reference > **Upload / Replace** | `:570` | `POST /api/admin/reference-figure` (multipart) | Replaces the style-anchor image that every AI generation uses. | global | yes | admin session | low (the old image is overwritten) | |
| … > per-row **Download icon** (mirror / re-mirror) | `:688` | `mirror-dataset-gifs` (confirm only if it would overwrite) | Mirrors or re-mirrors one GIF. | one exercise | yes | admin session | overwrites the existing GIF | |
| … > per-row **Sparkles / RefreshCw icon** (generate / regenerate) | `:698` | `generate-exercise-media` with `force` when one exists (confirm on overwrite) | One AI generation. | one exercise | Costs money each time. | admin session | money, overwrites | |
| … > per-row **Trash icon** | `:716` (confirm) | `DELETE /api/admin/exercises?name=` | **Hard-deletes** a library row and its GIF cache. There is no `deleted_at` tombstone, which conflicts with the offline-first rule. | one exercise | no | admin session | **destructive** | Rarely. |
| … > **Add** / form **Sparkles** / **Save** | `:609` / `:168` / `:211` | `POST /api/exercises/generate` (AI fills details) · `POST` or `PATCH /api/admin/exercises` | Creates or edits an exercise. A rename shows a warning (`:172`), because references are by name. | one | yes | admin session (generate: user session plus rate limit) | rename can orphan references by name | |
| Admin > activities > **Add** / **Save** / **pencil** / **trash icon** | `components/admin/activity-type-manager.tsx:164` / `:86` / `:204` / `:212` | `POST`, `PATCH` or `DELETE /api/admin/activity-types` | Manages activity types. Delete opens a confirm naming the type (since #2693); it hard-deletes the global row and is refused while any activity log uses the type (409) and for `other`. | one | yes | admin session | delete: low (guarded), confirm and `aria-label` since #2693 | |

### 7a. After a Reset data: what to check (#3435)

The reset commits in one transaction, but two things outside it can still touch the account for a
short while. Run through this after every reset, before telling the tester it is done.

1. **Look for new Oura rows a few minutes after the reset.** A webhook, a catch-up or the backfill
   that starts on connect may already hold an access token when the reset commits, and can land rows
   seconds later. The reset revokes the Oura grant, so no new work starts, but work already in flight
   is not stopped. A few minutes after, read the newest `updated_at` of the account's rows in the four
   tables the Oura Cloud read writes: `oura_cloud_daily`, `oura_cloud_sleep_periods`, `oura_sessions`
   and `oura_heartrate`. The `claude_ro` views are scoped to the owner's rows only, so for the owner's
   own account use them, and for a tester's account ask the owner to run the one-off query. Anything
   dated after the reset's `agent_action_log` row (`admin-reset-user-data`) is work that outran it:

   ```sql
   SELECT 'oura_cloud_daily' AS tbl, max(updated_at) AS newest FROM claude_ro.oura_cloud_daily
   UNION ALL SELECT 'oura_cloud_sleep_periods', max(updated_at) FROM claude_ro.oura_cloud_sleep_periods
   UNION ALL SELECT 'oura_sessions', max(updated_at) FROM claude_ro.oura_sessions
   UNION ALL SELECT 'oura_heartrate', max(updated_at) FROM claude_ro.oura_heartrate;
   ```

   (For a tester, run the same against `public.<table>` with `WHERE user_id = '<their id>'`.) Run **Reset data** again
   and re-check; the grant is already revoked, so nothing new starts.
2. **The tester must be on a build that sends `X-Data-Epoch`.** Preview builds from before the
   data-epoch change (#3369) never send it. For an account that has been reset, the middleware answers
   **every write from such a build with 409**, and an old build has no handler for the 409: nothing
   saves, and it does not wipe. Nothing is lost server-side, but the tester sees saves silently fail.
   Ask them to update the app first, then sign in again; the new build wipes the old rows and re-reads.
3. **Data from outside sources comes back by design** (Health Connect's window, ring events not yet
   drained, Oura on reconnect). That is a fresh import, not a restore; see the Reset data row above.

## 8. `/more/settings/developer` (the six bare cards and the diagnostics rows)

**Since #2379 (#2250) the six cards sit in three groups:** *Checks* (model assets, time audit,
program export), *Heart-rate backfills* (both), and *One-off repairs*, where **Fix lbs logged as kg
is folded behind a disclosure** and loads nothing until it is opened. The buttons below are
unchanged.

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger | When |
|---|---|---|---|---|---|---|---|---|
| Workout time audit > **Set to today** / **Clear** | `components/admin/time-audit-card.tsx:120` / `:124` | `POST /api/admin/timing-baseline {date}` | Sets or clears the monitoring baseline date that the audit counts from. | setting | yes | admin session | low | After a timing-model change, to measure from then. |
| … > header toggle / **30 / 90 / … day chips** / **Retry** | `:103` / `:131` / `:142` | `GET /api/admin/time-audit?days=` | Reads only. | N days | yes | admin session | none | |
| Program export > header / **Copy** / **Refresh** | `program-export-card.tsx:50` / `:78` / `:85` | `GET /api/admin/program-export` | Reads only. | active program | yes | admin session | none | |
| Fix lbs logged as kg > **Preview** | `exercise-unit-fix.tsx:150` | `POST /api/admin/fix-exercise-units {apply:false}` | Dry run. | chosen exercises before a date | yes | admin session | none | |
| … > **Apply — converts N session(s)** | `:189` (confirm) | `POST /api/admin/fix-exercise-units {apply:true}`, which calls `applyLbsToKgFix` | Multiplies stored set weights, 1RM, target80, volume and PR by the lbs→kg factor. | chosen exercises before a date | **Yes since issue 2383.** Each log is claimed in the statement that rewrites it (`UPDATE exercise_logs … SET unit_fix_applied_at = now() WHERE id = $1 AND unit_fix_applied_at IS NULL`, checked by rows returned), and a log with the marker is skipped, so a second or a simultaneous Apply converts nothing and the preview says how many sessions were left alone. A log converted before the column existed (migration `202610081455`) has no marker and would convert again, so it is on the owner to know whether the fix was ever run. It is a server write on a device-first table, so it travels the sync road (issue 2716): Apply sets `updated_at` on every converted log and each of its sets (the `trg_set_updated_at` trigger from migration 069 does the same), so the delta pull returns them, but **the push path has no merge rule**: a log push upserts last-write-wins by arrival (`logExerciseAndSets`), with no `updated_at` comparison and no client timestamp, so a phone still holding an unsynced edit to one of these workouts would put the old weights back. That is why the Apply confirm tells the owner to sync the phone first. Whether a real device applies the pulled values was not checked. | admin session | **destructive** | Once per confirmed unit mistake. |
| Backfill per-set HR stats > **Run backfill** | `hr-backfill-card.tsx:59` via `set-hr-backfill-card.tsx` | `POST /api/workout/backfill-set-hr-stats {maxRows:500}`, looped up to 100 passes | Writes `set_hr_stats` for workouts whose recap was never opened. | last 180 d | Yes, an additive, fuller-wins upsert. Rate limit **6/min**. The client loop (`lib/admin/hr-backfill-driver.ts`) keeps to 5 calls a minute and, if a 429 still arrives, waits 30 s and resumes the same pass (it gives up after 6 in a row). It used to fire passes back to back and stop at the first 429 (issue 2383). | admin session | none | **Recurring remedy** (per the inventory): whenever a workout ended without its recap being opened. |
| Backfill per-workout HR summary > **Run backfill** | same component `:59` via `workout-hr-backfill-card.tsx` | `POST /api/oura-ble/backfill-hr-stats` | Writes `workout_hr_stats`. | last 180 d | yes (same as above) | admin session | none | Once after v1.257.2. Afterwards the recap keeps it current. |
| Model asset delivery > **Check model assets** | `model-assets-card.tsx:54` | `GET /api/admin/model-assets` | Reads only: are the ONNX models in object storage? **There is no in-app model upload.** | n/a | yes | admin session | none | After changing model storage, and yearly. |
| Diagnostics > **Error log / AI usage / Day review** | `developer-content.tsx` rows | `GET admin/errors`, `admin/ai-usage`, `admin/day-review` (+ calibration cards `GET admin/sleep-feel-calibration`, `battery-recovery-calibration`) | Reads only. | | yes | admin session (day-review also bearer) | none | |

## 9. `/admin/data-capture` (`/admin/cadence` was retired in #2862)

| Button | File:line | Calls | What it does | Repeat? | Danger |
|---|---|---|---|---|---|
| Data capture > **Run all** / per-probe **Run** / **Copy** | `components/admin/data-capture-console.tsx:142` / `:169` / `:181` | a list of GETs plus native `getStatus` / `hasKey` / `getLog` | Reads only. | yes | none |
| Data capture > **Reset nav timings** | `:139` | local | Clears the navigation-timing samples on this device. | yes | none |

## 10. Owner maintenance outside the admin screens (any user)

| Button | File:line | Calls | What it does | Scope | Repeat? | Auth | Danger |
|---|---|---|---|---|---|---|---|
| More > Data & Sync > **Sync now** | `components/more/data-sync-panel.tsx:73` | clears `LAST_SYNC_KEY`, then `pullDelta(userId, true)`. On web, `clearAllCache()`. | Forced delta pull into the local store. | delta | yes | user session | none |
| … > **Restore from cloud** | `:92` | `restoreFromCloud()` (`?mode=restore`, no 90-day floor) | Rebuilds the local store with full history. | full history | yes (resumable) | user session | slow |
| … > **Export my data** | `:110` | `GET /api/export` (link) | Downloads everything as NDJSON: a `_manifest` line, one `{domain,row}` line per record, then a trailer — `{"_complete":true}` when whole, `{"_error":…}` when the server failed part-way; no trailer means the download was cut off (#2427). | full | yes | user session (rate-limited) | none (but the file contains PII) |

Device pairing **Forget** buttons (`components/settings/{chest-strap,scale,colmi}-pairing.tsx`) are product settings and are out of scope. Only Colmi has a confirm.

## 11. Admin routes with NO button (scripts or curl only)

`POST /api/admin/backfill-shadow-readiness` (issue 2636) replays the shadow readiness model over past days and writes **only** `shadow_readiness` (`computed_by = 'replay'`). Admin session (no bearer token), rate limit 4/min, `from` and `to` required and strict-validated, 31 days per call, never today (a range reaching today is cut to yesterday and says so), dry run unless `dryRun=false`. Nothing a user sees and no score is changed, so it is not tuning. A replay replaces a same-version row for the same day and never another version's; the dry run's `summary.wouldReplace` counts those. **Production run, by the owner, in this order:** (1) a verified snapshot (`scripts/local-db/snapshot.js`); (2) the dry run, `POST /api/admin/backfill-shadow-readiness?from=YYYY-MM-DD&to=YYYY-MM-DD`, reading `summary` (`scored`, `unscored`, `wouldReplace`); (3) the same request with `&dryRun=false`, once per 31-day page; (4) a read-only count over `claude_ro.shadow_readiness` to confirm. Repeating it is safe.

`POST /api/admin/session-read-replay` (#3893) runs the session read (`packages/shared/src/ai-periodization/session-read.ts`, in shadow) over the admin's own workouts started in `from`–`to` and counts, per exercise name, how many next sessions would have had a different bar at that session's own first-set pct, and which way (`sameNextWeight`, `heavierNextWeight`, `lighterNextWeight`, with `notComparable` for bodyweight or no planned bar and `notReadable` for deloads, baselines and unfinished sessions). **Read only: it has no write**, and `dryRun=false` is a 400. Admin session, rate limit 4/min, `from` and `to` required and strict-validated, 31 days per call. Counts only: no weights, reps or heart-rate values in the answer. It is listed in Preview's admin console as dry-run only (`dryRunOnly`). No snapshot is needed, since nothing is written. The owner runs it, one 31-day page at a time, before deciding #3889 step 4.

**Issue 2194 re-score (the 7-day ACWR acute window, owner-signed 2026-10-05).** No new route. Every live ACWR reading (Health card, chat tool, early-deload card, emergency deload, Activity taper, running gate) is computed on read for today, so it changes on release with nothing to run. The persisted history that reads ACWR is the shadow model, which this change moves to version 3. The persisted readiness score (`backfill-derived-scores`) does not read ACWR (the composite has no load term), so re-running it is not needed for this change. The stored `oura_daily_derived.acwr` and `activity_score` of a past day are the record of what the gate and the taper saw that day and are not rewritten. Run after the release that carries it, by the owner, in this order: (1) a verified snapshot (`scripts/local-db/snapshot.js`); (2) `POST /api/admin/backfill-shadow-readiness?from=YYYY-MM-DD&to=YYYY-MM-DD` (dry run), one 31-day page at a time, reading `summary`; (3) the same request with `&dryRun=false` per page. It writes version 3 rows beside the version 2 ones, never over them, and a second run replaces same-version rows with identical values.

**Issue 2093 re-score (heart-health activity: any activity, by its minutes at moderate effort or above; owner decisions 2026-10-05 and, for the 40% floor, 2026-10-09 in issue 2746).** `POST /api/admin/backfill-heart-health` applies `heartHealthRescore` (`packages/shared/src/running/heart-health.ts`) to the admin's own `prescribed_runs` rows: a `pending` day whose activities reached the prescribed minutes at moderate effort or above (40% of heart-rate reserve, `MODERATE_INTENSITY_FRAC`) becomes `completed`, linked to the credited activity, with `completed_as` `'run'` for a run and `'walk'` for anything else. A completed row is never taken back and a skipped row is never touched (the dry run reports `skippedThatMet`). It writes only `status`, `activity_log_id` and `completed_as`, every value derived server-side. Admin session (DB check), rate limit 4/min, strict `from`/`to`/`dryRun`, 31 days per call, never today (the device records today as its minutes arrive), dry run unless `dryRun=false`. The minutes are measured from the heart-rate series under each activity's start–end window, so days older than the raw HR retention (`HR_RETENTION_DAYS`) have no heart rate and cannot move. **Production run, by the owner, after the release that carries it, in this order:** (1) a verified snapshot (`scripts/local-db/snapshot.js`); (2) the dry run, `POST /api/admin/backfill-heart-health?from=YYYY-MM-DD&to=YYYY-MM-DD`, one 31-day page at a time from the plan's first prescription, reading `summary.wouldComplete` (the days that move) and the `changes` list; (3) the same request with `&dryRun=false` per page, checking `summary.written` equals `wouldComplete`; (4) verify read-only: `SELECT status, completed_as, count(*) FROM claude_ro.prescribed_runs WHERE deleted_at IS NULL GROUP BY 1, 2` — completed rows rise by the written total. Repeating it is safe: a completed row is never selected again.

**Issue 2746 re-run (floor lowered from zone 2, 60% of reserve, to moderate effort, 40%).** Same route, same steps, no new code path: run it again over the whole history once the release carrying 2746 is live. (1) A verified snapshot first (`scripts/local-db/snapshot.js`). (2) Dry run, one 31-day page at a time from the plan's first prescription to yesterday: `POST /api/admin/backfill-heart-health?from=YYYY-MM-DD&to=YYYY-MM-DD`; `summary.wouldComplete` is the days that move under 40%. (3) The same page with `&dryRun=false`; `summary.written` must equal `wouldComplete`. (4) Read-only check: `SELECT status, completed_as, count(*) FROM claude_ro.prescribed_runs WHERE deleted_at IS NULL GROUP BY 1, 2` — completed rows rise by the total written. **Rows already completed under the 60% floor stay completed**: a lower floor only adds counted minutes, so every day that met 60% still meets 40%, and the re-score never takes a completion back by design. Only `pending` rows can move; `skipped` rows stay skipped (the dry run's `skippedThatMet` names them). On a synthetic history of the 2093 shape (26 days) the moved count goes from 9 to 13.

**Issue 2357 re-derive (styleless working sets lose the AMRAP discount; owner-signed 2026-10-06, "yes, re-derive").** `POST /api/admin/rederive-styleless-one-rm` runs `rederiveStylelessOneRm` (`lib/workout/rederive-styleless-one-rm.ts`; planner `packages/shared/src/workout/styleless-one-rm-rederive.ts`), and so does the agent-key job `rederive-styleless-one-rm` (section 12). It selects the admin's own live, non-deloaded logs with a positive 1RM, of a non-bodyweight exercise, outside a baseline session, with no style id, no style name and no set carrying `planned_pct`, and recomputes each through `estimateOneRm` with no style, exactly what the log path stores today. **Upward only**: a log that would go down is listed under `wouldLowerLogs` and never written; one already at its value is `unchanged`. It writes `exercise_logs.estimated_1rm`, `target_80` and each set's `intensity_pct`, all derived server-side, conditional on the stored value it read, in one transaction that rolls back if the rows written differ from the rows planned; `updated_at` moves so the delta pull carries the rows to the device. **`personal_records` is not written** (bests are not rewritten); `bestsBehindLogs` lists any best a re-derived log would pass, for the owner to decide. Admin session, rate limit 4/min, `dryRun` (`true`/`false` only) and nothing else, dry run unless `dryRun=false`, at most 5,000 logs read and 500 written per call (`summary.remaining` says what is left; run again). Idempotent: a second run writes 0. **Production run, by the owner or by the agent key with the owner's approval link, after the release that carries it, in this order:** (1) a verified snapshot (`scripts/local-db/snapshot.js`); (2) the dry run, `POST /api/admin/rederive-styleless-one-rm`, reading `summary.wouldWrite` against the issue's prediction of **118** logs (about +3 % each), `medianMovePct`, `daysMoved`, `wouldLower` and `bestsBehindLogs`; (3) the same request with `?dryRun=false`, checking `summary.written` equals `wouldWrite` and `remaining` is 0; (4) verify read-only: `SELECT count(*) FROM claude_ro.exercise_logs WHERE updated_at > '<time of step 3>' AND style_name IS NULL AND style_id IS NULL` equals `written`, and a second dry run reports `wouldWrite: 0`.

**#2760 re-encode (stored bodyweight 1RMs onto the smooth AMRAP discount; owner decided 2026-10-09, "yes, re-encode once").** `POST /api/admin/reencode-bodyweight-one-rm` runs `reencodeBodyweightOneRm` (`lib/workout/reencode-bodyweight-one-rm.ts`; planner `packages/shared/src/workout/bodyweight-one-rm-reencode.ts`), and so does the agent-key job `reencode-bodyweight-one-rm` (section 12). It selects the admin's own live, non-deloaded logs with a positive 1RM of an exercise `getExerciseType` calls bodyweight (baseline sessions included), and recomputes each through `estimateOneRm` from its logged reps, added load and `set_logs.use_for_1rm`, keeping the target's stored percentage: exactly what the log path stores today, so nothing is guessed. **Upward only**: a stored value the stepped map put one 0.25 step above the smooth one (one rep count per load) or that came from another formula is listed under `wouldLowerLogs` and never written; it already reads back right. It writes through the same guarded writer as the issue 2357 re-derive (`applyOneRmRewrite`: conditional per log, rolled back unless every planned log was written, `updated_at` moved for the delta pull, each set's `intensity_pct` at `BW_REF` plus its load). **`personal_records` is not written**; `bestsBehindLogs` lists any best a re-encoded log would pass. Same door rules and bounds: admin session, rate limit 4/min, `dryRun` only, dry run unless `dryRun=false`, 5,000 read and 500 written per call, idempotent. **Production run, by the owner or by the agent key with the owner's approval link, after the release that carries it (beside the issue 2357 re-derive):** (1) a verified snapshot (`scripts/local-db/snapshot.js`); (2) the dry run, reading `summary.wouldWrite` against the 2200 replay's count (25 of 32 stored bodyweight values), `wouldLower` and `bestsBehindLogs`; (3) the same request with `?dryRun=false`, checking `summary.written` equals `wouldWrite` and `remaining` is 0; (4) a second dry run reports `wouldWrite: 0`.

**Re-deriving Body Battery onto v7 (issue 2235, resting HR + 9 bpm), production run by the owner, in this order:** (1) a verified snapshot (`scripts/local-db/snapshot.js`, and check it restores): the re-derive overwrites each `body_battery_daily` row in place, so the snapshot is the only copy of the v6 values; (2) find the range with a read-only `SELECT min(date), max(date), count(*) FROM claude_ro.body_battery_daily`; (3) the dry run from the admin session, `POST /api/admin/rederive-body-battery?from=YYYY-MM-DD&to=YYYY-MM-DD` (or job `rederive-body-battery` through the agent key, section 12, which runs the same `rederiveBodyBattery` and needs `approval` for the write) (31 days per call, today always skipped), reading `summary` (`written`, `kept`, `unchanged`, `failed`, `endValueDelta`, `recomputedEnd.atZero` and `atHundred`); expect every day with a row to be `written` and `endValueDelta.mean` positive (the proposal measured median +12, max +34); (4) the same request with `&dryRun=false`, once per 31-day page, oldest first; (5) verify with a read-only `SELECT split_part(model_version, ':', 1) AS gen, count(*) FROM claude_ro.body_battery_daily GROUP BY 1`: every finished day reads `v7`, except a day the write guard `kept` (those are listed in the run's `days`). Repeating a page is safe: a second real run reports every day `unchanged` and writes nothing. Rate limit 4 per minute.

`POST /api/admin/rederive-baselines` (re-folds the stored personal baselines), `POST /api/admin/rederive-body-battery` (recomputes past `body_battery_daily` under the current model; a day the TN-20 write guard refuses, because the recompute recorded no movement over a day that did, is reported `kept` and stays out of `written` and the deltas, in a dry run too; the work is `rederiveBodyBattery` in `lib/health/rederive-body-battery.ts`, and its agent path is job `rederive-body-battery`, section 12), `POST /api/admin/backfill-derived-scores` (persists Sleep and Readiness scores across history). `POST /api/admin/backfill-set-hrr1` (#2457) re-measures every stored `set_hr_stats` row's `hrr1_bpm` from dense HR, anchored on the set log's timed `set_end_ms` where it has one and `logged_at` otherwise (`setRestAnchorMs`, the same anchor the live writer uses, #3238) and **rewrites `rest_adequate` from it, null included**; dry run unless `dryRun=false`, one transaction that rolls back if the rows written differ from the rows planned, and it needs a verified snapshot first because it overwrites stored verdicts. Since #2601 and #2299 step 2 (owner-approved 2026-10-07 and 2026-10-06) it also gates the stored drop curve (`drop_30s`…`drop_120s`) with the same dense rule at each offset, and decides the verdict against the person's bar (`personalHrr60Bar`, fitted on the 30 days before each session); its work is `backfillSetHrr1` in `lib/workout/backfill-set-hrr1.ts`, agent job `backfill-set-hrr1`. **`POST /api/admin/recompute-hrr1-best` (#2601) runs after it**: it rewrites `workout_hr_stats.hrr1_best` as the max of each session's `hrr1_bpm`, null where none (about 25 ring-only sessions), as a direct SET in one transaction that rolls back on a count mismatch (`recomputeHrr1Best`, agent job `recompute-hrr1-best`). **Production run, in this order:** (1) a verified snapshot; (2) `backfill-set-hrr1` dry run, reading `summary.drop60sCleared` against the 63 ring sets and `verdictTransitions`; (3) its write; (4) `recompute-hrr1-best` dry run, reading `summary.toNull` against about 25; (5) its write; (6) a second dry run of each writes 0. All four are admin session only, rate-limited, and full history. They are idempotent re-derives, **but each one moves past scores**, which is `type: tuning` territory. Read-only routes: `GET device-comparison`, `GET app-load-report`, and the bearer routes `db-query`, `replay`, `day-review`, `db-snapshot` (`scripts/local-db/snapshot.js`).

## 12. The agent key (issue 2381)

`POST /api/agent-actions` with `Authorization: Bearer <AGENT_ACTIONS_SECRET>` runs **one job from an
allow-list** (`lib/agent-actions/jobs.ts`) on the **owner's account** and writes one row to
`agent_action_log` (`claude_ro.agent_action_log`). The owner sets the secret on Railway; agents never
do ([owner manual](owner-manual.md#the-agent-key-turning-it-on-rotating-it-turning-it-off-issue-2381)).
Every job reuses the code its admin route runs. Production policy is unchanged: **a verified snapshot
before any write**, a dry run first, and the numbers posted on the issue.

```
POST /api/agent-actions
Authorization: Bearer $AGENT_ACTIONS_SECRET
{ "job": "rederive-body-battery", "actor": "orchestrator",
  "targetUserId": "<owner uuid, from claude_ro.users>",
  "approval": "https://github.com/nekodas-neko/TrainingAi_Open/issues/2409#issuecomment-…",
  "params": { "from": "2026-08-01", "to": "2026-08-31", "dryRun": false } }
```

| Job | Issue | Code it runs (shared with) | Params (strict) | Needs `approval` | Idempotent |
|---|---|---|---|---|---|
| `rederive-body-battery` | #2409 | `rederiveBodyBattery` (`POST /api/admin/rederive-body-battery`) | `from?`, `to?` (≤ 31 days, `-` or `/`), `dryRun` | when `dryRun` is false: it overwrites stored days | yes: a second run is all `unchanged` |
| `backfill-baseline-phase-tag` | #2460 | `tagBaselineSessions` in `lib/admin/baseline-phase-tag.mjs` (`scripts/backfill-baseline-phase-tag.mjs`), scoped to the owner | `dryRun` | no: sets only NULL tags | yes: a second run tags 0 |
| `stress-backfill` | #2236 / PR #2680 | `startStressBackfillJob` (`POST /api/oura-ble/samples/redecode?stressBackfill=1`) | `dryRun` | no: add-only | yes: a second run adds 0 |
| `rederive-styleless-one-rm` | #2357 | `rederiveStylelessOneRm` (`POST /api/admin/rederive-styleless-one-rm`) | `dryRun` | when `dryRun` is false: it overwrites stored 1RMs | yes: a second run writes 0 |
| `reencode-bodyweight-one-rm` | #2760 | `reencodeBodyweightOneRm` (`POST /api/admin/reencode-bodyweight-one-rm`) | `dryRun` | when `dryRun` is false: it overwrites stored 1RMs | yes: a second run writes 0 |
| `backfill-set-hrr1` | #2457, #2601, #2299 step 2 | `backfillSetHrr1` (`POST /api/admin/backfill-set-hrr1`) | `dryRun` | when `dryRun` is false: it rewrites stored `hrr1_bpm`, `rest_adequate` and the drop curve, null included (ring-only drops and verdicts clear) | yes: a second run writes 0 |
| `recompute-hrr1-best` | #2601 | `recomputeHrr1Best` (`POST /api/admin/recompute-hrr1-best`) | `dryRun` | when `dryRun` is false: it overwrites `workout_hr_stats.hrr1_best` with the max of the session's HRR60; about 25 ring-only sessions go to null | yes: a second run writes 0 |
| `oura-cloud-backfill` | #2859 | `backfillOuraCloud` in `lib/oura/cloud/backfill.ts` (the read a new Oura connection starts; no admin route) | `from?`, `to?` (default the last 90 days; at most 366), `heartRate?` (default true), `dryRun` | when `dryRun` is false: writes `oura_cloud` values, which replace stored values only where their source ranks at or below `oura_cloud` (Health Connect, legacy rows with no source); ring BLE and manual values never move. A write also tombstones stored Oura workouts and sessions that Oura no longer lists for the range (soft: sets `deleted_at`, and a later run that gets them back reverses it); the dry run reports how many as `workoutsTombstoned` / `sessionsTombstoned` | yes: the upserts are idempotent |
| `oura-webhook-subscriptions` | #2859 | `runOuraWebhookRenewal` in `lib/oura/cloud/renewal.ts` (what the server runs every 12 hours) | `dryRun` | no: it changes only Oura's app-level subscriptions, no user data | yes: a second run renews and creates 0 |
| `oura-force-refresh` | #3795 | `forceOuraTokenRefresh` in `lib/oura/cloud/tokens.ts`, which runs the refresh a near-expiry read runs (`refreshNow`: three save attempts, the `invalid_grant` handling, one refresh per user at a time; no admin route) | `dryRun` | when `dryRun` is false: **a refusal or a failed save ends the grant** until the owner connects again, so run it only while the owner can reconnect. The answer and the log never carry a token | no: each run spends a refresh token and stores a new one |
| `merge-look-alike-foods` | #2417 | `mergeLookAlikeFoods` in `lib/nutrition/merge-look-alike-foods.ts`, planned by `planLookAlikeMerge` (no admin route) | `dryRun`, `keepers?` (`{groupKey: foodItemId}`, keys from the dry run), `only?` (`'exact'`: merge only the `automatic` groups) | when `dryRun` is false: **it rewrites food logs and saved-meal ingredients.** Every log of a look-alike food (same name and brand) is re-pointed to the keeper with its quantity rescaled so the grams eaten do not change, and the extras are tombstoned (`food_items.deleted_at`, never deleted). The grams never change. All eight nutrition fields are exactly unchanged only for the **automatic** groups: the identical ones, and the same-per-100 g ones where the dry run's `worstChange` (the largest change to any moved log, per field: kcal whole; macros, fibre, sugar, sodium and saturated fat to 0.1 g; a missing value counts as 0) is zero for every extra. A same-per-100 g group with any non-zero change, and a group that genuinely differs, are **owner review**; there the grams hold and the numbers become the keeper's. `only: 'exact'` merges just the automatic groups, so they can be approved without deciding the rest. The job also fills a keeper's **missing barcode and picture** from its extras (add-only: a value the keeper has is never replaced or nulled). **A verified snapshot comes first** (`scripts/local-db/snapshot.js`) because the old `food_logs.food_item_id` and `quantity_multiplier` are overwritten in place | yes: a second run finds 0 groups. A log an unsynced device pushes against a retired food later is swept to the keeper by the next run |
| `reconcile-personal-records` | #3801 | `reconcilePersonalRecords` in `lib/workout/reconcile-personal-records.ts`, which compares each record with `repo.bestQualifyingPersonalRecord`, the query `reconcilePersonalRecord` itself runs (after a log edit or delete) | `dryRun`, `exercises?` (1 to 200 names; default every exercise the owner has logged or holds a record for) | no: a write only **adds** a missing record or **raises** one to its best qualifying log, through the only-higher upsert. A record the rule would lower (`wouldLower`) or remove (`wouldRemove`) is reported and left alone | yes: a second run writes 0 |
| `rescore-heart-health` | #3801, #2093 | `heartHealthRescoreReport` in `lib/health/heart-health-rescore-report.ts` (`POST /api/admin/backfill-heart-health`), around `rescoreHeartHealth` | `from`, `to` (≤ 31 days, `-` or `/`; the range ends yesterday at the latest), `dryRun` | when `dryRun` is false: it sets `prescribed_runs.status` to `completed` and links the credited activity, only on a `pending` day the existing rule says is met. A completed day is never taken back and a skipped one never touched | yes: a second run completes 0 |
| `clean-owner-history-3802` | #3802 | `cleanOwnerHistory3802` in `lib/workout/clean-owner-history-3802.ts`; sessions go through `tombstoneWorkoutSessionInTx` (`lib/workout/delete-session.ts`), the app's own session delete (no admin route) | `dryRun`, `digests?` (the dry run's `report.digests`; required when `dryRun` is false). `approval` must be the comment on issue #3802 that records the owner's yes (6885652396) | when `dryRun` is false: **it tombstones workouts (with their exercise and set logs) and seven activities, re-times 11 workouts, and deletes the all-zero `daily_zone_minutes` rows.** A verified snapshot comes first | no second write: once the rows are gone the plan no longer matches the spec's counts, so a second write is refused with `counts_unexpected`. A second dry run reports 0 in every group |

`oura-cloud-backfill` with `dryRun: false` answers **202** and runs after the answer: read the
outcome (`affected_rows`, `error`) from its `agent_action_log` row, which is finished when the run
ends. A dry run answers 200 with the full report.

`oura-force-refresh` (#3795): the rehearsal of the first real token refresh. A **dry run** answers
`{ report: { dryRun: true, stored, reauthRequired, expiresAt, wouldRefresh } }` and asks Oura nothing.
A real run answers `{ report: { dryRun: false, outcome, previousExpiresAt, expiresAt, detail } }`, where
`outcome` is `refreshed` (200, logged `succeeded`, `expiresAt` is the new expiry), `refused` (Oura
answered `invalid_grant`: the grant is marked as needing a reconnect), `save_failed` (Oura refreshed
and the new pair could not be stored after three tries; reported as `refresh:save-failed`, and the
grant is lost), `unavailable` (Oura could not be reached: the refresh token may or may not be spent;
the next read tells) or `rejected` (another OAuth error, named in `detail`), each 200 and logged
`failed`; `not_connected` and `reauth_required` answer 409, logged `refused`, without asking Oura.
Post the outcome and the expiry dates on the issue.

`merge-look-alike-foods` (#2417), in the order the owner runs it: (1) a verified snapshot; (2) a **dry
run**, which writes nothing and lists every group with its `groupKey`, `kind` (`identical`,
`same-per-100g` or `differs`), `automatic`, `worstChange`, keeper, extras and how many logs move per extra, with totals broken into `identical`, `sameExact` (same per 100 g, no change) and `needsReview`; (3) the
owner approves the automatic groups (`only: 'exact'`) and names a different keeper for any of the `differs` groups on #2417, and the write passes those
as `keepers` (a key that names no group, or a food that is not in it, refuses the whole run, dry or
not); (4) the write, with the owner's approval link, and not while the owner's app is mid-sync (a pull that reads during the write's transaction can miss the tombstones; see #3484). A group the dry run flags `quantityOutOfRange` is one
where a moved log or ingredient would be rescaled outside 0.01 to 100 (`QUANTITY_MULTIPLIER_MIN/MAX` in
`packages/shared/src/nutrition/quantity-bounds.ts`): the write never touches it (its `result` is
`skipped`; under `only: 'exact'` it is listed in `skipped` with that reason). Naming a different keeper
for it can bring the rescale back inside the range, so check the extras' `quantityOutOfRange` flags on the
next dry run. The most-logged row keeps by default, the newest
on a tie. One transaction per group, so a failure rolls that group back and the rest run. **The report
holds the owner's food history: post the counts on the issue, not the report.**
The run record (`agent_action_log`) has no column for skipped groups: `finish` in `lib/agent-actions/jobs.ts`
records `succeeded` with `affected_rows` and `days_moved` only, and a run that skipped groups still reads
`succeeded`. Read `report.groups[].result.skipped` (and `report.skipped` under `only: 'exact'`) when
posting a run's counts (#3486).

**Rolling a merge back by hand (#3489).** Clearing `food_items.deleted_at` in SQL puts the food back on
the server only. A device that already pulled the tombstone keeps the food hidden, and a stale day list
can retire it again, until the food is re-sent live (a pull that carries it with `deletedAt: null`).
Nothing in the app clears `deleted_at`, so this only arises from a manual rollback.

`reconcile-personal-records` (#3801 item 3): the dry run's `summary` counts `add`, `raise`, `unchanged`,
`wouldLower`, `wouldRemove` and `none`; `changes` names each exercise that is not unchanged, and
`achievedOn` lists the local dates of the logs a write would take a record from. Post the counts on
the issue. A `wouldLower` or `wouldRemove` is not a job for this key: it would lose a stored value.

`rescore-heart-health` (#3801 item 4): the dry run's `days` gives, per prescribed day, `status`,
`targetMin`, `countedMin`, `met` and `wouldComplete`, with each activity's `effortMin` (null when no
heart rate covered it); `summary.wouldComplete` is the headline. A longer history is read in 31-day
calls. Activity titles are in the report: post counts and dates on the issue, not the report.

`clean-owner-history-3802` (#3802; the owner's yes is
[comment 6885652396](https://github.com/nekodas-neko/TrainingAi_Open/issues/3802#issuecomment-6885652396),
the row rules are [comment 6885759021](https://github.com/nekodas-neko/TrainingAi_Open/issues/3802#issuecomment-6885759021)).
Every group is matched by its rule **and** the owner's id; nothing is written by id alone. Local
times and dates are **Australia/Brisbane**, the spec's zone, whatever the account's stored zone is:

| Group | Rule (all `deleted_at IS NULL`, the owner's) | Write | Production count, 15 Nov |
|---|---|---|---|
| `1` | `workout_sessions`, `completed_at IS NULL`, started more than a day ago, on a local date from 26 May to 3 Jul 2026 | tombstone (the app's session delete) | 14 |
| `2` | `workout_sessions`, completed, no live `exercise_logs`, finished more than a day ago | tombstone | 3 |
| `3a` | `workout_sessions`, `completed_at = started_at`, started at local midnight | tombstone | 4 |
| `3b` | started at local midnight, longer than 6 h, at least one live log before `completed_at` | `started_at` := the first live `exercise_logs.logged_at` | 7 |
| `3c` | longer than 10 h, not started at local midnight, at least one live log and every one at or before `completed_at - 10 h` | `completed_at` := `completed_at - 10 h` | 4 |
| `4` | `activity_logs` with one of the seven ids in `ACTIVITY_IDS_3802` | tombstone, `deleted_reason = 'app'` (as `deleteActivityLog`) | 7 |
| `5` | `daily_zone_minutes`, all five zones 0, days 3 to 21 Jun 2026 | delete (a server-derived cache, never synced) | 19 |

The windows on 1 and 5 are the spec's. Group 2's day is not in the spec: a workout finished minutes
ago can still have its logs in the phone's outbox, and tombstoning it would make the server refuse
them. The production counts are in the code (`SPEC_COUNTS_3802`): **a write refuses any other plan.**
The 3b and 3c updates run before the tombstones. A tombstoned session's exercise and set logs go
with it, and one that was already tombstoned keeps its own `deleted_at`.
Every write bumps `updated_at`, so the next delta pull carries the change and the tombstones to the
phones; there, the `workouts` and `activity` pull flags run `invalidateWorkoutSummaries` and
`invalidateActivityWrites` (`lib/cache-groups.ts`). On the server, the personal record of every
exercise in a tombstoned session is reconciled after commit, as the app's delete does; a record left
with no qualifying log is **removed**, and one whose best log was in a tombstoned session is
**lowered**. `workout_hr_stats` and `set_hr_stats` are left as the app's delete leaves them, and a
re-timed session's HR summary is not recomputed (its raw heart rate is past the 180-day prune). A
`prescribed_runs` row that credits a tombstoned activity stays linked; the dry run lists any as
`groups["4"].linkedPrescribedRunIds`.

The **dry run** writes nothing (it runs in a read-only transaction) and answers
`{ report: { dryRun: true, counts, digests, matchesSpec, groups, overlaps, childLogs, personalRecords, caches } }`:
`counts` per group; `digests`, a sha256 per group of its sorted row ids (`"5"`: days; 3b and 3c: each
id with its before and after time); `matchesSpec`, whether every count is the production column
above; `groups` with the row ids (`"5"` lists days), and for 3b and 3c each row's time before and
after; `childLogs`, the live exercise and set logs that go with the tombstoned sessions;
`personalRecords`, how many of those sessions' exercises would have their record lowered, removed,
left, added or raised. Ids, times and counts only, no titles, exercise names or values, so the report
can be posted on the issue. **Ask for the write only when `matchesSpec` is true.**

```
POST /api/agent-actions
Authorization: Bearer $AGENT_ACTIONS_SECRET
{ "job": "clean-owner-history-3802", "actor": "orchestrator", "targetUserId": "<owner uuid>",
  "params": { "dryRun": true } }
```

The **write** takes an approval link to a comment on issue #3802 (any other link is a 400) and the
dry run's `digests`, verbatim:

```
{ "job": "clean-owner-history-3802", "actor": "orchestrator", "targetUserId": "<owner uuid>",
  "approval": "https://github.com/nekodas-neko/TrainingAi_Open/issues/3802#issuecomment-6885652396",
  "params": { "dryRun": false,
              "digests": { "1": "<64 hex>", "2": "…", "3a": "…", "3b": "…", "3c": "…", "4": "…", "5": "…" } } }
```

It runs in one transaction: it locks the owner's live sessions, the seven activities and the zone
rows and plans again. It answers **409**, logged `refused`, and writes nothing if any count is not
the spec's (`counts_unexpected`, with `expected` and `found`) or any group's rows differ from the dry
run's (`ids_changed`, with the `groups` that moved), even at the same count; dry-run again. Each
statement must then touch exactly the planned rows, or the whole transaction rolls back (500, logged
`failed`). A write answers 200 with the same report plus `written`, counted from what each statement
touched: sessions re-timed and tombstoned, exercise and set logs tombstoned, phase counters
decremented, activities, zone days, and `personalRecords` (`reconciled`, `lowered`, `removed`,
`failed`). `affected_rows` is sessions + activities + zone days. A second run's dry run is all zeros,
and its write is refused. Take a verified snapshot first, and not while the owner's app is mid-sync.

**A record reconcile that throws after commit** does not undo the write and does not lose the report:
the answer is still 200, each failure is listed in `written.personalRecords.failed` (an error code,
no name), and the log row is `succeeded` with the error `N personal record reconcile(s) failed after
commit`. To find the records it left, dry-run `reconcile-personal-records` with no `exercises`: each
shows in `changes` as `lower` or `remove` (`summary.wouldLower`, `wouldRemove`). **That job's write
only adds or raises, so it does not lower or remove them.** Until one is fixed, the stale record can
still cite a tombstoned log; the next delete or edit of that exercise in the app reconciles it.

`stress-backfill` answers **202** with a job id; poll `GET /api/agent-actions?job=stress-backfill&jobId=N`
(same key). Its log row is finished when the job ends. The job slot rules hold: another kind
running is a **409**, logged as `refused`.

**Refused, and how:**
- No key, a wrong key, the secret unset or shorter than 32 characters, no owner id configured, or a
  session cookie without the key: **401**, decided before any database read, and nothing is logged.
  Key attempts are rate-limited per IP (10 a minute) before the compare.
- An unknown job, an unknown field, a mistyped parameter, a bad actor name or an approval that is not
  a link to one comment on this repository: **400**, nothing runs, nothing is logged.
- `targetUserId` that is not the owner's: **403**, logged as `refused`. The key never acts on another
  account, because every job here is owner-scoped as its admin route is.
- More than 4 runs of one job a minute: **429**, logged as `refused`.
- A run that overwrites data with no `approval`: **403**, logged as `refused`. The server checks the
  link's shape, not who wrote the comment: the owner audits `approval_ref` in the log.

**Not on the allow-list, deliberately:** every ring and key operation (they are native and go only
through the Implementer's device harness), re-key, Pack, Fix lbs as kg, VACUUM, users, invites, feedback, exercise and activity deletes (the one exception is the fixed, owner-approved row set of
`clean-owner-history-3802`), and AI generation. A job is added by adding it to `AGENT_JOBS` with a test; the source-scan test
(`lib/agent-actions/__tests__/agent-key-source-scan.test.ts`) holds that the schema accepts exactly
that list and that only the guard reads the secret.

**Queued fixes not covered yet:** #2601 (recompute `hrr1_best`) has no job to expose until its batch
builds one; it should register it here. #2357's re-derive is `rederive-styleless-one-rm` above, and #2760's re-encode is `reencode-bodyweight-one-rm`. #2399 (four
`exercise_logs` marked deload) is a one-off correction with no job, decided as a guarded migration.

---

## Duplicates

1. **Full-history redecode has two buttons now:** *Sync & Redecode* (drains first, then waits for the upload to settle) and *History & sync > Redecode*. (A third, *D0 step backfill > Run backfill now*, the same job with `allowStepsDecrease=1`, was retired in #2862; what follows is why it needed a rule.) They share one single-flight job slot. Until issue 2383, `startRedecodeJob` did not compare the opts, so a backfill pressed during a plain Redecode followed that run, the decrease never happened, and the console printed "Done. Backfill applied" (finding F9). **Fixed:** a request may follow a running job only if that job writes everything the request asked for (`canFollowRunningRedecode` in `lib/oura-ble/redecode-job-kind.ts`). A backfill during a plain run is refused with 409; a plain run during a backfill follows it; the poll reports each job's `kind`.
2. **Drain from cursor has three buttons:** *Sync now*, *Drain history* (does not start the service) and *Step calibration > Mark start*. (*Cadence > Sync ring* and *Cadence > Stop* went with `/admin/cadence`.)
3. **One-night dump has one button now:** *Sleep > Sleep epochs > Compute* (`redecode?date=&dump=1`). The *SleepNet dump > Run dump* duplicate was retired in #2862.
4. **Two buttons both labelled "Run backfill"** on the Developer screen (set-HR and workout-HR). Same component, different routes.
5. **Two buttons labelled "Sync now"** do different things: *More > Data & Sync* is a server-to-local-store pull, and *Oura BLE* is a ring-to-server drain.

## Findings worth an issue

- **F1. Clear key has no confirm** (`oura-ble-debug.tsx:614`). It is the one action that can permanently cut the owner off from the ring, and it is a single tap on a ghost button. Every other destructive control on the page has a `ConfirmDialog`.
- **F2. Users > deactivate has no self-guard and no confirm** (`admin-content.tsx:407`, `api/admin/users` PATCH). DELETE guards against "yourself" and PATCH does not. **Fixed in #2383 item 3:** PATCH deactivate refuses self, the own row has no deactivate icon, and deactivating anyone else asks first.
- **F3. Fix lbs logged as kg > Apply was not idempotent.** A second apply over the same exercises and date converted twice. **Fixed for issue 2383 (item 2):** `exercise_logs.unit_fix_applied_at` marks a converted log; Apply claims each log with a conditional update and skips marked ones, and the personal record is left alone when nothing converted. Apply now reads the same rows the preview showed (it used to include tombstoned logs and sessions). Issue 2716: converted rows reach devices through the delta pull; the push path has no merge rule (see the Apply row), so the confirm says to sync the phone first. Open: logs converted before the marker existed are unmarked, and no data identifies them (the fix is driven by the exercises and date the owner picks, so there is no lbs-as-kg detector to count them with).
- **F4. The `dumpOnly` path was described as "writes nothing" and was not.** It ran the windowed rollup steps including writes. **Fixed for issue 2383 (item 4):** `runOuraRollup` returns right after the night is computed, before the first write step, so Sleep > Compute and SleepNet > Run dump write nothing. The same pass no longer takes the persisted watermark or the caller's span, so its read floor is the promised 35 days before the newest anchor rather than a few days (a dump for an older night used to answer "no BLE night"). Test: `oura-ble-sleep-staging-rollup.test.ts` (a night 20 days older than the watermark is found, and no `sleep_sessions`, `body_metrics` or watermark write happens).
- **F5. Feedback "Confirm delete" ignores the response.** The row disappears from the UI even when the DELETE failed.
- **F6. HR backfill client loop against the 6/min rate limit.** It fired passes back to back and ended in "HTTP 429" partway. **Fixed for issue 2383 (item 6):** `driveHrBackfill` paces at 5 calls a minute and resumes after a 429.
- **F7. Pack sealed frames versus the rule "never prune or mutate the server raw archive".** It is proof-gated and confirm-gated, but it is still a delete. The owner should consciously sign off that Lever 5 is an exception to the rule.
- **F9. A step backfill can silently no-op.** (Moot since #2862: the step backfill no longer exists.) *Run backfill now* reported success after attaching to an already-running plain redecode, because the job slot ignored `allowStepsDecrease`. **Fixed for issue 2383:** the backfill is refused with 409 while a plain redecode runs (never queued), and the console claims "Backfill applied" only for a finished job whose kind is `step-backfill`.
- **F8. Hard deletes without a tombstone:** exercise library delete, pending-user delete (narrowed by issue 2695: only a signup with no data under it can be deleted, so no device has anything to sync; deactivated users with data are Activate-only), feedback delete. The offline-first rule asks for `deleted_at`. The exercise library is the case that matters for unsynced devices.

---

## (a) What an agent could safely run with a narrowly scoped token, and what stays owner-only

**Candidates for an agent token (idempotent, additive or re-derive, no ring, no deletes).** None of
these accepts a bearer today, so every one would need a new, narrowly scoped token: today's bearers
are read-only by design.

- `POST /api/workout/backfill-set-hr-stats` and `POST /api/oura-ble/backfill-hr-stats`. They are additive fuller-wins upserts and mutate no source data. They are the best first candidates, because the set-HR one is a recurring remedy.
- `POST /api/oura-ble/samples/redecode?async=1` (plain full-history redecode) plus its `GET ?jobId=` poll. It is idempotent and single-flight, but slow, and it was once an outage. Limit it to one run per release with the rate limit as is. The agent should run it after a release that changes a decoder, the stager or a rollup step.
- `POST /api/admin/vacuum` on the allowlist. It is idempotent and loses no data, but it locks ingest briefly, so run it off-peak. It is borderline: allow it only on `error_events`, or after a Pack the owner already approved.
- Every read: summary, raw, db-stats, model-assets, time-audit, fix-exercise-units preview, and the existing bearer read routes. (The comparison and probe GETs and step-backfill-preview were retired in #2862.)
- **With owner sign-off per run (they move past scores, so they count as tuning):** `rederive-baselines`, `rederive-body-battery`, `backfill-derived-scores`. They are technically idempotent re-derives, but CLAUDE.md puts scoring changes behind the owner.

**Must stay owner-only:**

- Everything **native or ring-touching**: Save key, Show/Copy key, **Clear key**, Full re-sync, every feature-mode lever (Measure OFF, Steps OFF, the HR modes), SyncTime, Accel and Live HR, battery soak, continuous capture. An agent has no APK anyway, and the key operations are irreversible.
- **Declare a re-key**. Not idempotent, and it re-times history once consumed.
- **Fix lbs logged as kg > Apply**: a one-way rewrite (Apply now runs once per log). (The D0 step backfill and Null historical decoded were retired in #2862.)
- **Pack sealed frames**: deletes archival rows.
- Users activate, deactivate and delete; invites; feedback delete; exercise and activity delete. These touch auth or delete data, which CLAUDE.md makes confirm-first.
- Per-row regenerate: it spends money. (**AI all** was removed in #2862.)
- Reference-figure upload: a global content change.

## (b) Labels that do not say what the button does

| Label | What it actually does |
|---|---|
| **Redecode** | A full-history re-decode **and re-aggregate of every derived table**, which takes minutes. Nothing in the label says "all history". |
| **Sync & Redecode** | Drain, wait for the upload to settle (up to 90 s; the console speaks only if it times out), then a full-history redecode. |
| **Drain history** versus **Sync now** | The same drain. The only difference is that Sync now starts the service first. |
| **Clear key** | Deletes the ring's only credential. It reads like "clear a form field". |
| **Measure OFF** | Turns off daytime HR, SpO₂ **and** steps on the ring. |
| **Compute** (Sleep epochs) | A pure read since issue 2383. (It used to re-run the recent-window rollup. The SleepNet **Run dump** twin was retired in #2862.) |
| **Run backfill** (×2) | Two different tables (per-set versus per-workout HR), with the same label. |
| **Battery** / **Info** / **SyncTime** under "Cardio · Body-comp" | These are ring connection reads and a clock set. They are filed under the wrong domain. |
| **Mark start** | Also drains the ring. |
| **Pack sealed frames (Lever 5)**, **VACUUM FULL (Lever 1c)** | They lean on internal "Lever N" names. The confirm dialogs explain; the buttons do not. |
| Icon-only controls: user activate/deactivate (UserCheck/UserX; `aria-label` since #2383), user delete, invite remove, exercise row icons, activity trash (`aria-label` since #2693) | No text label. |
| **Sync now** (More > Data & Sync) | A server-to-device pull. It shares its name with the Oura BLE ring drain. |
| **Export my data** | Fine, but it downloads PII without a warning. |

## Not exercised

Everything here is from reading code. Nothing was run on `pnpm dev` or on the device. Native plugin
behaviour (`clearKey`, `drainHistory`, feature modes), real device tokens and production data were
not touched. These are inferred from code and not reproduced: F4 (that `dumpOnly` writes, and how
narrow its window is), F2 (whether a deactivated admin is actually locked out), and the observed effect of F9 (it was
confirmed in code only).
