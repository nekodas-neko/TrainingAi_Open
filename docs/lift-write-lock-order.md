# The lift-write lock order

Why this exists: a weekly check-in save and a Coach apply used to deadlock (`40P01`, a 500) because
each took a lift's lock, then a stored-plan row, in a different order (#4082, #4093). One per-user
lock now comes **first** for every writer that holds more than one of a person's plan, preference or
program rows. This page is the list of every such writer and why none of them can be one side of a
cycle. Add a new writer of these tables here in the same PR.

Code: `lib/coach/lock-wait.ts` (`lockLiftWrites`, `tryLiftWrites`, `withDomainLock`, `lockWait`,
`readLockWait`) and `lib/data/postgres/slices/periodization.ts` (`withProgramWriteLock`,
`reconcileSessionsInPhase`).

## The locks

- **Lift lock**: `lockLiftWrites`, a transaction-scoped advisory lock per user, waits at most
  `lockWait` (4 s) and then answers busy. The statements that take it are two, so the worst wait is
  about 8 s.
- **Domain lock**: `withDomainLock`, per user and Coach domain, same bound.
- **Program lock**: `withProgramWriteLock`: lift lock, then the person's `users` row `FOR KEY SHARE` (#5124, so every
  row below that says "program lock" holds it too), then `lock_timeout` of 4 s for the row waits.
  `{ read: true }` (#4098) is for a repair made on a READ path: the lift lock is only *tried*, the row
  waits (the account row's included) are `readLockWait` (300 ms), and a miss is a `BusyError` the caller skips; the next read
  repairs. Never used by a write.

## The table

| Writer (every statement that writes more than one row of the plan-row, preference or program tables) | Locks, in order | Why it cannot be one side of a cycle |
|---|---|---|
| Coach apply and undo, lift preference | lift lock → **the person's `users` row, `FOR KEY SHARE` (`lockAccountRow`, #4435)** → name/lift locks → preference row → plan rows → history. The restated plans' figures (#4007) are costed from reads `prepare` made before the transaction opened; none is made inside it | takes the lift lock first; the history row names the user, so the user row is taken before any row is held. An account already gone is `not_found` |
| Weekly check-in save, offer, undo | lift lock (whole transaction) → **the person's `users` row, `FOR KEY SHARE`, bounded by `lockWait` (#4435)** → check-in row → each nested apply/undo (both again, free). Dismiss takes the `users` row and then the check-in row | takes the lift lock first. The `users` row before the check-in row means an account deletion (`users` `FOR UPDATE`, then the cascade) and a check-in wait for each other instead of holding one row each and wanting the other's: before it, the deletion was stopped with 40P01 in the first few of 40 rounds, against accept and against undo (`account-deletion-checkin-race-4435.test.ts`). An account already gone answers `not_found` |
| `setProgramPhase`, `realignProgramPhase`, `setProgramPendingTransition` | program lock → program's plan rows, id order (`setProgramPhase` with `unlessFinishedAfter`, #4137, then reads `workout_sessions` once, a plain select with no row lock, on the transaction's connection) | same |
| `clearProgramPrescriptions` | program lock → one update | same |
| `setBaselineComplete`, `recordBaselineAnchors` (complete) | program lock → program's plan rows, id order → own row | same |
| `recordBaselineAnchors` (partial), `revertAutoAdoptedBaseline` | none | one row, one statement |
| `saveProgram` of an existing program (editor save, with the plan void) | program lock → programs row → sessions, exercises, cascade-deleted plan rows → restore → void | same. A new program has no plan rows and takes no lift lock; it takes the account row first (#5198, the saves-that-replace paragraph below), and a wait past `lockWait` is `BusyError` too |
| `deleteProgram` (a tombstone since #4145) | program lock → one `UPDATE programs SET deleted_at` on the program's own row. No cascade: the sessions, plan rows and phase set are left in place, so it holds no plan row | takes the lift lock first, holds one row |
| `restoreProgram` (Undo of the delete, #4145) | none | one `UPDATE` of one `programs` row (clears `deleted_at`, and `is_active` when another program is active by then); it waits for a row, never while holding another |
| `reconcileSessionsInPhase` | one statement: try-lift-lock, then the update; skips if the lock is not free | never waits for the lock. The try-lock runs first on EVERY call and is held for that one statement, drift or not (#4098: the earlier comment said a read with nothing to repair never took it). While it holds it no other lift-lock taker holds a row, and the lock-free writers hold one row for one statement, so the update's row order cannot cycle |
| `listExercisePreferences` expired clear | `FOR UPDATE SKIP LOCKED` on preference rows | never waits |
| Exercise rename (#4021), both routes | lift lock of each person with a row under both names (user order, bounded) → **every program that holds the old name, whoever owns it, `FOR NO KEY UPDATE` in id order, the wait bounded by `lockWait` (#4096, #4157)** → session exercises → programs (`updated_at`, already locked) → logs → records → estimates → preference rows → the library row | the lock puts it behind a check-in before it holds anything; a person with one preference row is a single row; it touches no plan row. The programs come before the exercise rows, as in the editor's save (below): the save holds its program and wants its exercise rows, the rename used to hold exercise rows and want the program (a 40P01 after ~1.1 s, reproduced gated, #4096). Two renames over programs they share lock them in the same id order. Behind a long holder of a program (a save of a large program, an account deletion's cascade) the wait is bounded like the Coach's: past `lockWait` it is 55P03, which both routes answer as the 409 "busy" with nothing written, not a 57014 at the pool's 15 s limit (#4157; `rename-program-lock-order-4096.test.ts`, lock held from another connection) |
| A check-in's swap accept against a rename, same person (#4098) | accept: lift lock → check-in row → (the nested session-exercise apply) domain lock → **the person's `users` row, `FOR KEY SHARE` (#4162, the apply's first step: the row above)** → **the slot's program row, `FOR NO KEY UPDATE`, bounded by `lockWait` (#4096)** → the library row if the swap creates one → the slot's `session_exercises` row → the session's plan row → the check-in row; rename: as above | traced, no cycle: the accept takes the program before the exercise row, exactly as the rename does, so whichever holds the program first makes the other wait there holding no exercise row; the rename takes none of the check-in row, the plan rows or a preference row the accept holds. Neither side holds what the other wants: the program is the only row both take first, and every wait on it is bounded (a miss is `busy`, nothing written). Gated tests, both orders: `lock-followups-4098.test.ts` |
| Coach session-exercise apply and undo, against the program editor's save (#4096) | domain lock → **the person's `users` row, `FOR KEY SHARE` (#4162)** → **the exercise's program row, `FOR NO KEY UPDATE`, bounded by `lockWait`** → the library row if the swap creates one → the exercise row → (a removal and its undo) the program's `updated_at` → the session's plan row (the void) | the user row comes first, as in an account deletion (it holds the user row, then wants the person's programs): a swap that creates a library row inserts a row naming the user (`created_by`, a key-share lock on `users`), so holding the program and then wanting the user row was one side of a cycle with a deletion of that account (40P01; gated, `coach-swap-user-lock-order-4162.test.ts`). The key-share lock conflicts with nothing but a deletion or a key change on that row; an account already gone is `not_found`, nothing written. The program comes next, as in the editor's save. Before: a removal or its undo updated the exercise row and then the program (40P01 against the save, reproduced gated). A swap for another exercise and a style or position change never moved the program and did not cycle (the save's cascade reaches `session_exercises` before `session_periodization`, so it is queued on the exercise row holding nothing the swap wants; gated test, passes before and after); it takes the program lock anyway so no branch depends on the cascade's order. A wait past `lockWait` is the usual `busy`, nothing written |
| Account deletion and the admin wipe (`slices/account-deletion.ts`, `DELETE FROM users` in one transaction) | none of the lift locks. **After the `users` row lock and before the cascade, the person's programs, `FOR NO KEY UPDATE` in id order (#4157)**, bounded by `lockWait`. Waits, exactly as the code sets them: a plain **account deletion** sets `lock_timeout` to `lockWait` (4 s) before the row lock and keeps it to the end, so any lock wait (the `users` row, a program, a plan row the cascade meets) past that rolls the whole transaction back and answers **`BusyError`** (409 `busy: true`, "nothing was deleted"), #4162; both routes that run it, `DELETE /api/account` and the admin `DELETE /api/admin/users`, answer that 409, and the person's own route gives the hourly attempt back (`refundRateLimit`); for a **wipe** (`keepAccount`) only, `lock_timeout = '15s'` around the user-write advisory lock, then `lock_timeout = 0` (none) before the row lock and the cascade, unchanged. Both run `users ... FOR UPDATE` under the pool's 15 s `statement_timeout`, then the cascade under `SET LOCAL statement_timeout = '120s'` (`DELETION_STATEMENT_TIMEOUT`) | The cascade deletes the person's plan, preference and program rows in table order, not lift order. So a deletion racing a check-in save waits on plan rows at most `lockWait` and then answers busy with nothing deleted (it used to wait up to the cascade's 120 s statement timeout; #4162, `account-deletion-busy-4162.test.ts`: a held program, then every seeded row in every user table read back). The statement timeout still bounds a cascade that is running, not waiting, and ends as a 500; and the save can wait on the `users` row (a foreign-key insert takes `KEY SHARE`, which the deletion's `FOR UPDATE` blocks) until its own 4 s bound answers busy. **Against an exercise rename** (traced and reproduced, #4157): the rename touches no `users` row, inserts nothing and takes no lift lock of the person it renames for, so it can only meet the deletion on programs and the rows under them. The cascade reaches `programs` second (after `progression_styles`, which the rename never touches) and the other tables the rename updates after that, so the only crossing was between two programs of one person that both hold the name: the rename took them in id order, the cascade in heap order, and the pair ended in 40P01 (gated test, reproduced). The deletion now takes its programs in id order first, so both climb the same ladder. **The weekly check-in and the Coach's apply and Undo take the `users` row `FOR KEY SHARE` before their first row (#4435)**, so against them it waits, or they do. **Every other multi-statement account writer** was traced against this order in #5124: the ones that could cycle take the `users` row `FOR KEY SHARE` before their first row ([the table below](#account-writes-against-account-deletion-5124)). Not given the lift lock (#4105); the bounded wait above changes how long it waits and what it answers on giving up, not what it deletes (#4162) |
| Admin exercise delete (`adapter.ts` `deleteExercise`, the foreign keys' `ON DELETE SET NULL`) | none; one statement | The `SET NULL` updates preference rows, session exercises and check-in rows that reference the exercise, across users, in one statement. A cycle needs a check-in or a Coach write on the same exercise at that moment; the outcome is the same as above (one side rolled back whole, repeatable). An admin catalogue write, rare; not given the lift lock for the same reason (#4105) |
| A generation's store on the AI plan, `storePrescriptionForCurrentPreferences` (#4007) | program lock (lift lock, then `lock_timeout` 4 s) → the lifts' preference rows (a plain select, no row lock) → the caller's restate (a pure function: no read, no model call) → the session's one plan row (one UPDATE, which also reads `workout_sessions` for a finish after the generation began, #4113) | takes the lift lock first, and holds one plan row for one statement. The finish read is a `NOT EXISTS` inside that UPDATE: it takes no lock and no second row. It is taken AFTER the model call and held for the re-read, the restate (CPU only) and one UPDATE, all on the transaction's own connection (measured below), so no lock spans a model call and no statement runs on another pooled connection while it is held. A writer queued behind the lift lock holds nothing |
| Other Coach domains: apply and undo (goals, targets, program phase, early deload, injury, session exercise) | apply (#4411, one transaction with its `coach_changes` record): **the person's `users` row, `FOR KEY SHARE`, bounded by `lockWait`** → domain lock → that domain's rows → the history row. Undo: **the person's `users` row, `FOR KEY SHARE` (#4435)** → domain lock → that domain's rows → the history row | they touch none of the lift writers' rows; a session-exercise apply voids one plan row per statement and holds no second plan row while it waits. The history row names the user (a key-share lock), and an apply now writes it while it holds the domain's rows, so the user row is taken first, as in an account deletion (it holds the user row, then wants the person's programs); without it, a program-phase apply holding the program and wanting the user row was one side of a cycle with a deletion (40P01; gated, `coach-history-with-write-4411.test.ts`). An account already gone is `not_found`, nothing written. **Program phase and early deload (#5141):** the apply locks its live program row (`lockLiveProgramRow`, `FOR NO KEY UPDATE`, bounded) after the domain lock and before its writes, the lock their UPDATE of that row already took, only earlier; a program deleted meanwhile is `not_found`. **Injury (#4420):** a create or update takes only the per-user, per-area advisory lock; a resolve takes the injury's domain lock first and then that same area lock (and reads its row under it), so a resolve and an update of one injury serialise. Nothing takes the area lock and then the injury's domain lock, so the two cannot cycle. **An injury's Undo (#4425)** takes the injury's domain lock (`injury_resolve:<id>`), then the same area lock (`lockInjuryArea`, the helper the resolve uses), then checks drift and writes, so an update and the Undo of the change before it serialise; domain lock then area lock is the resolve's order, so there is no new cycle. The weekly check-in's undo reaches it inside its own transaction after the lift lock and its check-in row, so nothing takes the area lock before `injury_resolve` |
| `POST /api/injuries`, `logActiveInjury` (#4426) | the per-user, per-area injury lock, through `lockInjuryAreaKey` (the one helper the Coach's create, resolve and Undo use too), bounded by `lockWait` → one select → one insert or update of the injury's own row | takes one lock and holds one row, and nothing else: no lift lock, domain lock, plan, preference or program row, no `users`-row lock. Nothing that holds the area lock waits for a lock this takes after it, so it cannot be one side of a cycle; a wait past `lockWait` is 55P03, answered 503 `busy` with nothing written (`injury-post-lock-4426.test.ts`, the lock held through the helper from a second connection) |
| A workout log that uses up a lift's one-off, `consumeLiftOneShot` (#4007; `adapter.consumeLiftOneShot`, called from `logExerciseFromPayload`, so both the `workout_log` upload routes) | lift lock (bounded by `lockWait`, a transaction of its own that holds nothing else) → the one conditional `UPDATE` of the lift's preference row → commit, **lock released** → then `restateSpentOneShot` (below) on its own connections | takes the lift lock first and holds one row for one statement; the restate runs after the release, so no lock spans a pooled read (the rule under the store). Ordering against the generation's store: the store holds the lift lock from its re-read of the preferences to its commit, so the consume cannot clear the one-off between that re-read and the store's commit; it runs wholly before the re-read (the store then sees no one-off) or wholly after the commit (the restate's scan then finds the stored plan and strips the step). Before, the consume took no lock and its scan could run before the store committed, leaving the spent step in that plan. A wait past `lockWait` is 55P03 with nothing written; the log is already saved. Its caller logs it and tries the clear once more 500 ms after the log has answered, not in-line (an in-line retry would meet the same lock holder; #4188). A second miss leaves the one-off for the next log. Gated two-connection test: `consume-one-shot-lock-4007.test.ts` |
| `restateSpentOneShot`, `voidSessionPrescription`, `storePrescription` (the plain store, whose UPDATE carries the same `NOT EXISTS` read of `workout_sessions`, #4113: a plan that carries no preference, a program that is not the AI plan, the check-in fit on a read, the duration re-fit and the Workout Review apply, which pass the marker since #4147, and the fallback below), `exitDeload`, `advancePhase`, `storePendingTransition`, `incrementSessionsInPhase`, the decrement, `setLastSessionRanPrescription`, `updatePrescriptionStatus`, the cache and replace writers | none | one statement on one row each, released with the statement: they wait on a row, never while holding another (#4097, #4119: `setLastSessionRanPrescription` gained a `NOT EXISTS` read of `workout_sessions`. `incrementSessionsInPhase` is now one `UPDATE ... FROM workout_sessions` that reads the finished workout's own row (`completed_at`, `plan_phase`) and writes only the one `session_periodization` row; `completeWorkoutSession` stamps `plan_phase` in the statement that already stamped `completed_at`. A plain read takes no lock, and none of the three holds a second row or takes a lift lock. Measured: with the lift lock held from another connection, a `workout_log` + `complete_workout` upload took 118-135 ms.) |
| `logExerciseAndSets` (the `workout_log` upload, both routes: `POST /api/log-exercise` and the sync push) and, since #4159, the per-set `effort_vs_plan` / `effort_source` it writes | the person's `users` row, `FOR KEY SHARE` (#5124) → the workout row, `FOR KEY SHARE` (#5206, below) → the workout's rows | the two columns ride in the set's own `INSERT ... ON CONFLICT`, in the transaction that already wrote the exercise log and its sets. It takes no lift lock and holds no plan, preference or program row, so it cannot cycle with a lift writer. Measured with the lift lock held 6 s from another connection: a `workout_log` carrying per-set answers + `complete_workout` took 93 ms (`set-log-effort-vs-plan-upload-4159.test.ts`) |
| `replaceVolumeTargets`, phase-set and phase edits (`program_phases`), `updateProgramPhaseSettings`, `autoRecalibrateCycleAnchor`, `confirmEarlyDeload` | no lift lock (`replaceVolumeTargets` and phase-set saves take the person's `users` row first, `FOR NO KEY UPDATE`, #5124, #5172) | no lift writer touches `program_volume_targets` or `program_phases`; the others write one `programs` row |
| On-device SQLite writers | none | not Postgres |

A cycle needs each of two transactions to hold something the other wants. A lock taker waits at the
lift lock before holding any row, so lock takers cannot cycle with each other; the writers that take
no lock hold one row for one statement and wait for nothing while holding it; the only multi-row
writers without the lift lock never wait on a row (`reconcile`, the one-shot clear) or are listed
above as outside the order (rename against the editor, account deletion, the admin delete).

## Account writes against account deletion (#5124)

A deletion holds the person's `users` row `FOR UPDATE` (waiting at most `lockWait` for anything), takes their
programs, and cascades: `progression_styles`, `programs`, `workout_sessions` and what hangs off them, sleep,
moods, records, meals and food, friendships, activities, the derived ring days, estimates, Coach rows, meal
plans, and the rest. A writer can cycle with it when it holds one of those rows and then needs either the
`users` row (any insert of a foreign key to it) or a row the cascade has already passed.

**The rule: a multi-statement account write takes `lockAccountRow` (or `lockAccountRowOn` on a raw client)
before its first row.** `FOR KEY SHARE` conflicts only with a deletion, a key change and `FOR UPDATE` on that
row (the preference save), so two writers never wait for each other on it. The answer it returns is ignored: a
write that loses to a deletion goes on and ends as it did before. It waits at most `lockWait`; a miss is
55P03, which the sync push retries. No model call or other network call is made while it is held.

"Cycle" below means reproduced on two real connections: the writer paused before each of its statements while
a real `deleteAccount` ran, and once with the deletion holding the `users` row first
(`account-deletion-writers-lock-order-5124.test.ts`).

**The account in that test holds what a used one does** (a program with linked workouts, plan rows, a record, a
preference, meals, a night). Against a bare account `saveProgram`, the phase moves and the record step showed no
cycle: they had no row the cascade could meet. Test a new writer against a filled account.

| Writer | Order now | Result |
|---|---|---|
| `logExerciseAndSets` | account → workout, exercise log, sets | cycle (new log) |
| `saveActivityLog`, overwrite | account → tombstone → activity row | cycle (a move onto a deleted row's minute) |
| `renameExercise`, `adminUpdateExercise` | lift locks → every account involved (creator and each holder of either name), id order → programs → the rest (`lockRenameAccounts`) | cycle, including with the deletion of someone other than the caller |
| `applyLbsToKgFix` | account → sets, logs, records | cycle (a new record). A preference save waits behind the whole fix, which for a very large history is long; left, it is a one-off |
| `createMealPlan`, `setMealPlanActive` (activate), `replaceMealPlanStructure`, `replaceUserDietaryRestrictions` | account → the plan's rows | cycle |
| `reassignAndDeleteMealType`, `reorderMealTypes`, `createSavedMeal`, `updateSavedMeal` | account → meal types, saved meal | cycle (`createSavedMeal` alone inserts first and did not) |
| `createPhaseSet`, `createOwnedPhaseSetClone`, `updatePhaseSet` | account → phase set, phases | cycle |
| `replaceVolumeTargets` | account → program's targets | cycle |
| `assignProgramToTrainee` | the trainee's account → relationship row → program | cycle with the trainee's deletion; none with the trainer's |
| `saveThreadState` (existing thread), `saveThreadDelta` | account → thread → messages | cycle |
| `applyHealthConnectBatch`, `applyAppleHealthBatch`, `rebuildHealthConnect`, `rebuildAppleHealth` (the rebuilds under the Oura sleep-write user lock, taken first, as the Oura ingest takes it, #5235) | projection lock → account → records | cycle |
| `createNativeRefreshToken`, rotate, regrant | token family lock → account → token rows | cycle. The family lock stays first, as in `setAccountActive` |
| `upsertOuraCloudSleepPeriods`, `writeSetHrr1`, `replaceOuraDailySummary`, `replaceDaytimeStressBuckets` | account → ring rows | cycle |
| `upsertBodyMetrics` with steps (#5238) | account → day rows, written twice | cycle. It stops when the account is gone |
| `deleteExerciseLogWithRepo` | account → log, sets, records | cycle |
| `applyOneRmRewrite` (styleless 1RM rewrite) | account → logs, sets | cycle |
| `mergeLookAlikeFoods` (`applyGroup`) | account → foods, logs, saved meals | cycle |
| `setPartialNight` | one locking statement | no cycle: nothing is held while it waits |
| `deleteManualSleepNight` | sleep row → derived day | no cycle: the cascade's own order |
| `incrementWaterLogOnce` | its first insert locks the account | no cycle |
| `updateUserPreferences` | `users` `FOR UPDATE` first, and nothing else | no cycle |
| `saveBloodPanel` | account (#5173, so a deleted account answers not found) → the panel → its own values | no cycle |
| `saveDexaScan` | the scan → its own values | no cycle: the cascade's own order |
| `deleteSavedMeal` | saved meal → meal plans | no cycle: the cascade's own order |
| `ensureMealLoggingDay`, `setMealLoggingStatus` | day's status rows | no cycle reproduced |
| `pruneHeartrate` | the account rows of the workouts it freezes, id order → their verdict rows → the old heart rate | cycle: it held a verdict row and then deleted heart rate the cascade had already reached |
| `saveProgram` of an existing program | lift lock → account → program → sessions, exercises, plan rows | cycle, once the program has one linked workout or plan row |
| `saveProgram` of a new program | account (`FOR NO KEY UPDATE`, #5198) → its own new rows | no cycle: it takes the account before any row |
| `setProgramPhase`, `realignProgramPhase` (and `advanceProgramPhase`, which calls the first) | lift lock → account → plan rows, some written twice | cycle |
| the other program-lock writers (`setProgramPendingTransition`, `clearProgramPrescriptions`, the baseline writes, `deleteProgram`, the generation's store) | lift lock → account → their rows | no cycle reproduced before; take the account through `withProgramWriteLock` |
| `upsertPersonalRecordIfBetter` | account → exercise log `FOR SHARE` → record | cycle |
| `confirmEarlyDeload` | program row first | no cycle |
| `sendFriendRequest`, `declineFriendRequest`, `removeFriend` | both people's `users` rows, id order (`lockUserRows`) → pair lock → rows | no cycle |
| `createFriendChallenge`, `acceptFriendChallenge` | new rows only, or one row | no cycle (friend deletion is #4957) |
| `requestTrainee` | one insert naming both users, or one row | no cycle |
| `skipSupersededExerciseLogPush`, `editExerciseLog`, `deleteWorkoutSession`, `saveProgressionStyle` | workout or style rows | no cycle reproduced |
| `linkIdentity`, `linkOAuthAccount`, `upsertUser`, `updateUserPassword`, `endSignInsBefore`, `createAssistantKey`, `setAccountActive`, `switchOff`, `setUserAdmin` | the `users` row or a token family lock first | no cycle |
| `insertOuraCloudBatteryReadings`, `recomputeHrr1Best`, `addMissingDaytimeStressBuckets` | one table, or inserts only | no cycle |
| Coach apply, Undo, weekly check-in, injuries | as in the table above | already take the account first (#4435) |
| `scripts` one-off history clean (#3802) | workouts first | not run: a fixed list of ids on one account, and the cascade queues behind it at `workout_sessions` |

Not traced: single statements outside a transaction.

**Saves that replace a row there is one of (#5172).** `createMealPlan`, `setMealPlanActive` (activate),
`createPhaseSet`, `createOwnedPhaseSetClone`, `updatePhaseSet`, `replaceVolumeTargets`, `replaceOuraDailySummary` and
`saveProgram` (which renames its phase set, #5198; after its lift lock, before any row) take the
account row `FOR NO KEY UPDATE` (`lockAccountRowForReplace`), not `FOR KEY SHARE`. That mode conflicts with
itself, so two of these for one person run one after the other; it does not conflict with `FOR KEY SHARE`,
so writers holding `FOR KEY SHARE` neither wait on them nor make them wait (`overlapping-saves-5172.test.ts`).
A writer that asks for `FOR NO KEY UPDATE` or `FOR UPDATE`, or changes the account row, does both.

**Writer against writer.** The same writers were run in pairs for one account, one paused before each
statement. The one deadlock that lock order explains was two `reorderMealTypes` with different arrangements;
it now locks the meal type rows in id order before writing. The preference save, the only common write that
waits on `FOR KEY SHARE`, succeeds against every writer above at every pause point.

### A row written twice in one transaction

The second update of a row takes its foreign key checks again, `users` included, so such a writer needs the account
row first. Found by logging, over the whole test suite, every update of a row its own transaction had already
written. The app writers among them, all of which take the account row first:

- program writes under the program lock (`saveProgram`, the phase moves, the generated plan's store)
- the weekly check-in's save, offer answer, undo and dismiss
- coach threads, and coach apply and undo of a program's lifts
- `logExerciseAndSets`, the exercise rename, refresh-token rotation, the Oura Cloud sleep periods

The rest were single statements on their own (a second write only inside a test's transaction), migrations, or the
deletion's own cascade. A path no test runs is not in that log.

## The workout row: finish, exercise delete and set upload (#5206)

A workout whose exercises were all deleted is kept until a finish removes it, so these writers decide
what a workout is from its exercises and must not cross. **The order is account row, workout row,
exercise log, set logs.** `lockAccountRow` does not serialise them: it is `FOR KEY SHARE`, which does
not conflict with itself. The workout row does.

| Writer | Workout row |
|---|---|
| The finish (`finishWorkoutSessionRow`), which stamps the workout or removes an emptied one | `FOR UPDATE`, then every read in a later statement |
| The delete of one exercise (`deleteExerciseLogWithRepo`) | `FOR UPDATE`, before the log is touched |
| The delete of a whole workout (`tombstoneWorkoutSessionInTx`) | `FOR UPDATE`, its first statement |
| The set upload (`logExerciseAndSets`) | `FOR KEY SHARE` with owner and `deleted_at IS NULL`, so it is refused once the workout is deleted |

`FOR NO KEY UPDATE` would not do for the first three: it does not conflict with the `FOR KEY SHARE` an
upload holds. Uploads do not wait for each other on it (two new logs of one workout still queue for the
session count, #4659). The first two and the upload bound the wait by `lockWait`, and a wait that runs
out is 55P03: a 503 on the routes, held and retried by the sync push, never "not found".

No writer locks or updates an exercise log or set and **then** updates `workout_sessions`, which is what
would deadlock against these. The ones that write both take the workout first: the four above and the
#3802 history clean. The exercise edit (`editExerciseLogWithRepo`), the exercise renames, the
lbs-to-kg fix, the style-less 1RM rederive and the record write (`upsertPersonalRecordIfBetter`) hold
log or set rows and never ask for the workout row. A new writer that does both takes the workout first.

## What a busy answer is, and who may wait

- A write that gives up on a lock rolls back whole and answers **`BusyError`**: a 409 with
  `busy: true` (Coach apply and undo, the transition route, the baseline route, and, since #4098, every
  route that maps a refusal through `refusalResponse`: the program save and delete). Preview's outboxes
  retry a busy 409 with their normal backoff and never count it toward setting a change aside
  (`isRefusedByServer`).
- A **read never waits for a writer** (#4098): the program-phase sync (`syncProgramPhase(..., { read: true })`,
  from `program-overview`) and the session read's baseline self-heal (`setBaselineComplete(..., { read: true })`)
  try-lock and skip, and every other write a read reaches is bounded by `readLockWait` (next section). Of
  what `/api/workout-data` runs, only the plan generation behind `onRegenerate` is in the background and not
  awaited; the pending-plan adoption, the check-in fit and hold, the preferences restate and the phase
  reconcile are awaited, which is why each is bounded. A write (the transition route, a generation, a
  save) keeps the 4 s wait.

## The generation's store and a lift change made meanwhile (#4007)

A generation reads the session's lift preferences (rep range, rest, a one-off step or ±1 set, the weekly
check-in's hold) at its start, calls the model (seconds), and stores a plan built from them. A change made in
between (the Coach, the rep-range editor, a check-in save or undo) restates the STORED plan at once, and the
store then replaced that with a plan built from the old preferences. The lock cannot be held across the model
call: that would queue the person's own taps and check-in behind a generation, and every rule above stands.

So the lock is taken only at the store, after the model, in ONE transaction
(`storePrescriptionForCurrentPreferences`, through `withProgramWriteLock`), and what is stored is decided inside it:

1. the lifts' preferences are read again with the same select the start used (`readExercisePreferenceRows`) and compared with
   the stamp of what the plan was built from (`liftPreferencesStamp`: rep range, rest, one-off, whether the check-in holds the
   lift; not the hold's bar);
2. equal: the plan is stored by the same statement as before. Not equal: the generator's `restate` gives the plan IT MADE
   for the preferences now in force (`restateForMovedPreferences`: the Coach's `restatePlan` for a lift whose range, rest or
   one-off moved, the stored-plan hold `holdStoredPrescription` for a lift whose hold moved; its inputs, the held lifts' last bars,
   the personal records and the working bases, were read BEFORE the lock, see the rule below) and THAT plan is stored, before the
   lock is released.

No writer can move a preference while the lift lock is held, and a writer that holds it commits its preference row and its
restated plan together, so the store sees both or neither and what it stores always matches the preferences in force when it
commits, however many changes were made while the model answered. There is no loop and no attempt count. (The first version of
this PR looped three times and then stored with no check; a fourth change in that window was lost. Every attempt can be done
inside one locked transaction, so the loop was deleted rather than patched: one path instead of two.)

- **The rule: no read outside the transaction while the lift lock is held.** The store's transaction holds one pooled
  connection and the lift lock. If anything inside it waited for ANOTHER pooled connection, then as many stores at once as the
  pool has connections (up to 10) would each hold one and wait for one that never frees: the reads fail after the pool's 5 s
  `connectionTimeoutMillis`, the plan is stored as generated, the person's change is lost, and their lift lock was held about 5 s
  (the second independent review measured 3 people on a pool of 3: all 3 changes lost, 5.3 s each; 10 on 10 all lost; 6 on 5
  lost; 5 on 10 all kept). So everything the restate can need (the last bars of the session's lifts, the personal records, the last
  real 1RMs, the typed estimates: `loadRestateReads`, four reads) is read after the model call and BEFORE the lock, for EVERY lift of
  the session, whether or not a preference has moved yet (which lifts moved is only known under the lock). Inside the lock the
  store does only: re-read the preferences on the transaction's connection, compare, run `restate` (a pure function of the generated
  plan, those reads and the preferences just read) and the one UPDATE. Nothing there takes a pooled connection or awaits anything
  but the transaction. No read had to be passed the transaction handle instead: none depends on the preferences read under the lock
  (the held lifts' bars are read for all lifts and picked by name). A new statement added to that function goes on the
  transaction or before the lock, never on the pool.
  - **What this accepts.** The hold's last bar is read before the lock, so a workout log landing between the prefetch and the
    lock is not in the bar the restate uses. That is the same accepted behaviour as the stamp leaving the bar out (a log is not a
    preference and takes no lift lock): the stored plan is healed the next time it is served (`holdStoredPlanUnderCheckin`).
  - **A failed prefetch** stores the plan as generated, without the restate path, and logs one line (as a failed re-read does).
    Tested.
  - **Tests** (`generation-pool-pressure-4007.test.ts`, real Postgres, real Coach writer, model mocked, the restate's reads made
    100 ms slow so the stores overlap): N stores at once for N different people with the pool N wide (N = 3 and 10), preferences
    moved for every person during the model call: every change kept, the slowest request 123 ms (N = 3) and 143 ms (N = 10), and no
    connection left idle in transaction; N + 1 stores on a pool of N: all kept (115 ms, 129 ms). All six tests fail on the previous
    head (`b3bfcb4b`: the reads time out, the plans are stored as generated). A per-backend statement count over the locked section
    sees one backend only.
- **What is held, and for how long.** The lift lock, from the moment the store gets it until commit: the re-read (one select),
  on a moved preference the restate (CPU only) and one UPDATE. Measured against local Postgres with the model mocked, 30 runs each
  (`generation-preference-race-4007.test.ts`, "measures how long the store keeps the lift lock"): **preferences moved: median 5.1
  ms, worst 10.7 ms; nothing moved: median 4.2 ms, worst 8.4 ms**. A writer of the same person that arrives meanwhile waits behind
  it, holding nothing, and then restates the stored plan itself (tested: a rest change queued on the lock while the store waits for
  it ends equal to "landed after the store").
- **Cost of the prefetch.** It is made on every generation that reaches this store (moved or not): four reads, all four started
  together before the lock. Statements per generation on a normal `ai_dynamic` plan, counted over 20 runs with the model mocked:
  `main` 83 (78 on some runs), the previous head of this PR 86 to 91, this head 91 to 96 (+5 against the previous head); median
  time of 20 generations 49 ms on `main` and on the previous head, 55 ms here (noise is about the size of the difference). Nothing is
  skipped for a session without a preference or hold row: a change can arrive after the start's read, and a second code path that
  decides whether to prefetch could be wrong in exactly that case.
- **A failed re-read is not "no preferences".** The re-read inside the transaction throws on a database error (nothing is
  written); the generator then stores the plan as it generated it, with no restate, and logs once. A failure of the restate itself
  (it is pure, so only a bug in it) stores the plan as generated, under the same lock, and logs once; a failure of the reads it needs
  happens before the lock and is covered below. The start's read
  (`loadLiftPreferences`) still answers "no preferences" when it fails, as before, because that is "plan as written" at the
  start; the store's re-read never does.
- **Busy.** The lift lock waits the usual 4 s (two statements, so at most about 8 s); a miss is a `BusyError` and nothing was
  written. The plan is already paid for, so the generator stores it as it always did (plain `storePrescription`) and goes on. The
  same rule as a busy phase move after the model (#4106, next section): no retry, no second model call. What is left in that
  case is the old window: a change made meanwhile is not in that plan until it is next remade. The plain store takes no lock, so
  a writer that holds the lock past 4 s can find the row changed under it and fail as "stale"; `main` stores with no lock at all
  and has the same hazard on every in-flight change, and this PR narrows it to the over-4-second case. Kept.
- **What the busy path costs.** A generation already waits for this lock earlier (the program-phase sync's writes, up to 4 s),
  and the store waits another 4 s: with the lock held 10 s by another connection, from before the request, a generation took
  **8.1 s** here (the reviewer's run: 8.6 s) against 4.6 s on `main`, with the route's limit at 30 s. The two waits do not share a
  budget: the first is a repair inside `syncProgramPhase` that swallows its own `BusyError`, and the store has no way to know how
  much of the 4 s it used without a per-request budget threaded through every repository write; not done. One `error_events` row
  is written for the request: the store's busy row is skipped (`reportOncePerMs`, 30 s, the route's limit) when this person
  already has one from the earlier wait. Tested: 2 rows without it, 1 with it.
- **Cost.** A generation with no change meanwhile adds one transaction after the model: the lock, one select, the same
  UPDATE. Counted with a mocked model: 1 model call with or without a change, 0 wasted.
- **A log's one-off use (#4007).** A workout log that uses up a one-off now takes the lift lock for its one conditional
  UPDATE (table above), so it cannot clear the one-off between this store's re-read and its commit. A wait past `lockWait`
  leaves the one-off for the next log. The log's own restate and the preferences read's retry still clean a stamp left in a
  stored plan by a consume that failed.
- **The cost of this store, and why no statement was cut (#4007).** After the model call a generation on the AI plan runs the
  four reads of `loadRestateReads` (five statements: the last logs and their sets, the records, the last real 1RMs, the typed
  estimates) and a thirteen-statement transaction (begin, five statements to take the lift lock under its bound, four to take
  the account row under the same bound (#5124), the re-read, the UPDATE, commit), against the plain store's one UPDATE:
  17 more. Counted before #5124 added those four with the model mocked, 20 runs: 92 to 97 statements per
  generation (median 97), 45 ms median. Nothing was cut. The reads must be fresh and made before the lock for every lift (which
  lifts moved is only known under it), so skipping them when "nothing moved" needs a second path that retries when a change lands
  between the check and the lock, the thing this design removed. The lock's statements are `lockLiftWrites`, shared by every
  writer in the table above, so a change there is a second review of all of them to save a few milliseconds.
- **A restated plan is re-costed (#4007).** Every restate of a stored plan for a lift's preference (this store's, the Coach's apply, and
  `restateSpentOneShot` after a one-off is used up or expires) moves the plan's `estimatedSessionDurationMin`, its
  `weeklyVolumeContribution` and its `fullSession` figures by the cost of the rows it changed (`recostRestated`, through
  `prescriptionFigures`' own inputs): a pure function, shifted by the changed rows' cost after and before, so a budget-shortened rest or
  a dropped row that the stored minutes include is not re-priced. It adds no lock and no statement inside a lock: the store costs the
  rows with the `signals` the generation already built (no read); the Coach's apply reads the lift's two figure inputs
  (`loadLiftFigureSignals`: its measured time profile and its muscle credit) in `prepare`, before its transaction opens, with the basis
  reads (a pool read never runs inside it); `restateSpentOneShot`
  reads them once on the pool before it writes any plan. The transition between exercises is not read: it is the same before and
  after, so it cancels in the shift. A first version read all four of `loadFigureSignals`' inputs for every apply and the #4082 stress
  test (50 rounds of 20 parallel writers) failed with pool connect timeouts; two reads passes it. A failed figure read stores the restate
  as before (its minutes as stored) and logs one line.
- **Not taken.** Plans for `automatic` and `manual` programs, a plan the model wrote as a whole deload (`deload: true`, its rows
  carry `modelDeload`), a deload phase, a baseline, and a session with no lifts store as before, with the plain store: they carry no
  preference the Coach restates (counted: 0 of them reach the check). A plan with some rows deloaded for soreness
  (`deload: false`) does reach it; both are raced against a change in the test.

## A generation across a workout's finish (#4113)

A Preview workout uploads only at its finish, so the server cannot know it is under way. A generation for the same session
type that read its signals before the finish and is waiting on the model would then store a plan made without that workout,
`auto_applied`, on top of the plan the finish had just spent. The store now refuses it, in the same statement that already
refuses a moved phase and a changed structure (`storePrescriptionRow`, so both the locked store and the plain one):

- **When the generation "read its signals".** `getActiveProgramWithStructureStamp` (the first read of a generation, one
  repeatable-read snapshot with the program and the structure stamp) also returns the session type's latest finish:
  `max(updated_at)` over its completed, not-deleted workouts, as the database's own text (`finishMarker`, microseconds kept). It travels in
  `generatedFor`. No clock of the phone or of the app server is compared: only two readings of the database's own `updated_at`.
  The signals the model reads are read **afterwards, on other connections**, not in this snapshot. The order is safe: a finish
  landing between the marker and the signals is already in the plan, and the store still refuses the plan (one wasted model
  call); it can never pass a plan that lacks a finish.
- **What the store checks.** `NOT EXISTS` a completed, not-deleted workout of this type whose `updated_at`
  is greater than the marker. `completed_at` is the phone's clock and is not compared: an older workout dated ahead of the
  server would otherwise make the marker a future time and hide a real finish. `updated_at` is stamped by the table's `set_updated_at` trigger in the statement that stamps
  `completed_at`, so a finish uploaded late with an old `completed_at` counts. A later edit of a finished workout (its RPE) also
  moves `updated_at`, so it also counts: conservative (the plan is remade at the next open, never kept stale). A finish of another
  session type, a deleted workout, and a finish before the read do not count.
- **Locks.** None added. The finish takes no lift lock (it is one statement and then `updatePrescriptionStatus`, one row, one
  statement), the new read is inside the store's UPDATE, and the model call is unchanged: no second call, no lock across it.
  Measured with the lift lock held 6 s from another connection: a `workout_log` + `complete_workout` upload took 36 ms
  (`generation-across-finish-4113.test.ts`).
- **Order of the finish's two statements.** The finish stamps `completed_at` first and spends the plan second. A store that
  lands between them sees the finish and is refused (the plan it would have replaced is then spent); a store that lands before
  the stamp is spent by the finish as today.
- **Who carries the marker (#4147).** Generation, the re-fit (`refitPrescriptionToBudget`: the duration preset change and the
  check-in budget fit on a read) and the Workout Review apply (`app/api/workout-review/session/[sessionId]/apply/route.ts`).
  Each reads the marker from `getActiveProgramWithStructureStamp` BEFORE it reads the plan it starts from, and passes it in
  `generatedFor` to the store. There is no model call in front of the re-fit or the apply, so the window is milliseconds; a finish
  inside it stores nothing (the re-fit answers `session_changed` and the caller generates; the apply answers its 409). No lock is
  added: the check is the same `NOT EXISTS` inside the store's one UPDATE. Before #4147 the re-fit and the review apply stored a
  plan with no marker, and "both the locked store and the plain one" meant generation's two stores, not every store.
- **What the marker can miss.** It compares `updated_at`, which the trigger sets to the transaction's start time, not its commit
  time. A finish that waited on a row lock can be missed by the marker. Reproduced with a gated two-connection probe: two
  overlapping finishes F and G of the same session type, G's `updated_at` later and committed before the marker was read. F is
  missed; if the store then lands after F's spend, the store replaces the spent plan and the slot ends `pending`, not
  `consumed`. So a finish the marker misses ends the slot `consumed` only when the store lands before the finish's spend. Two
  overlapping finishes of one session type are very unlikely (a person finishes one workout at a time); the cost is a plan
  offered again for a workout already done, until the next finish or regeneration.
- **Dev snapshot restore.** The dev snapshot restore (`scripts/local-db/snapshot.js`) runs with the trigger off; nothing in
  production does.
- **The phase move (#4137).** The auto-applied move that runs just before the store (`advanceProgramPhase`, from a window cap, an
  earned transition or a forced one) carries the same marker: `generatedFor.finishMarker` becomes
  `opts.unlessFinishedAfter` of `setProgramPhase`, which counts a finish of this session type after the marker INSIDE the move's
  own transaction, after the program lock and the row locks it already takes, on that transaction's connection, and writes
  nothing when there is one. No lock is added and no statement runs on another pooled connection. The plan is then refused as it
  already was when the program moved meanwhile (the store's phase check fails: the generation answers its 409 and the next open
  plans afresh). Before, the program moved on signals read before the finish and only the plan was refused. A caller that passes
  no marker (the deload exits, the switch-over, the Coach's early deload) is unchanged.
  - **The window that stays.** The move commits in `setProgramPhase`'s own transaction, and the plan is stored by a later
    statement. A finish that lands BETWEEN that commit and the store is not seen by the move (it had already committed) and is
    seen by the store (the same marker, in its UPDATE): the phase has moved and the plan is refused, which is the "phase moved,
    plan refused" outcome this guard removes for a finish during the model call. The window is the milliseconds between two
    statements, not a model call. Closing it would put the store inside the move's transaction, which is not done.
  - **A refused move is said.** `advanceProgramPhase` used to ignore `setProgramPhase`'s answer. A move refused (the program had
    moved since it was planned, or a finish after the marker) now logs one line through `safeErrorText` and answers with the row
    marked `phaseMoveRefused`; the generation, when the store then refuses its plan, answers its 409 with "the phase move was not
    made" instead of the generic "the program or this session changed". Nothing else about the flow changed: a refused move
    still goes on to the store, which decides as before.

## What a read may write

A read can reach a write: a repair, a stored copy of something it derived, a row it creates on first look.
Each runs in a transaction with `lock_timeout` set LOCAL to `readLockWait` (300 ms), through
`boundedReadWrite` (`slices/periodization.ts`); on a miss it writes nothing, the read answers with what is
stored (exactly as if the write had not been due), and the next read makes the write. Before this, a plain
row UPDATE waited for a check-in's row lock up to the pool's 15 s `statement_timeout`: `/api/workout-data`
measured 15,017 ms with the lift lock and `FOR UPDATE` on the person's plan rows held and a pending plan
present. Found by listing every statement that writes (UPDATE, INSERT, DELETE, `FOR UPDATE`) reachable from
each of: `GET /api/workout-data`, the session-state `GET /api/ai-periodization/session/[id]`, the program
overview `GET`, `GET /api/next-session` and `/prescription`, `GET /api/weekly-checkin`, and the preferences
read they share (`listExercisePreferences`). The Home warm (`POST .../warm`) is not a read: it generates,
which is a write path with the 4 s wait.

| Read path | Write it reaches | Bound | A skipped write means |
|---|---|---|---|
| workout-data, session-state, next-session, next-session/prescription | `adoptPendingPrescription` (a pending plan brought under the AI plan's rule) | `readLockWait`, always | the plan is served as stored, still pending; the next read adopts it |
| the same four, in the applies-to week of a check-in | the fit's `storePrescription` (`{ read: true }`) and the hold's `replacePrescriptionIfUnchanged` | `readLockWait` | the plan is served as stored (fit) or held but unstored (hold: derived from the stored plan and the week's answer, so the same on every read) |
| workout-data | `updatePrescriptionExercisesCache` (not awaited, but it holds a pooled connection while it waits) | `readLockWait` | the cache is not stored; the next read derives it again |
| workout-data, session-state | `reconcileSessionsInPhase` (a count repair; try-locks the lift lock) | `readLockWait` for its row waits, in the same statement | the count is repaired by the next read |
| session-state | `revertAutoAdoptedBaseline` (UPDATE) | `readLockWait` | the stored state is served; the next read reverts |
| session-state | `setBaselineComplete(..., { read: true })` | try-lock + `readLockWait` (since the first commit of #4098) | the baseline is completed by the next read |
| session-state | `ensureSessionPeriodization(..., { read: true })` (INSERT ... ON CONFLICT DO NOTHING) | `readLockWait`, in read mode only | it answers the stored row. It can wait only for an uncommitted insert of the same row; while that is uncommitted there is no row and the GET answers 404, and the next read finds it. A WRITE (a generation, the baseline-complete route) calls it without the mode and waits for that insert to commit, because it goes on to use the row (tested both ways) |
| program-overview | `syncProgramPhase(..., { read: true })`: `setProgramPendingTransition`, `realignProgramPhase`, `setProgramPhase` | try-lock + `readLockWait` (since the first commit of #4098) | the view is built from the rows as they are; the next read repairs |
| program-overview | `voidSessionPrescription` in the `waiting` branch (`{ read: true }`) | `readLockWait` | the stale move offer stays until the next read voids it |
| workout-data, the preferences read, the weekly check-in state | `restateSpentOneShot` (a spent one-shot taken off stored plans, `{ read: true }`); the expired-one-shot clear is `FOR UPDATE SKIP LOCKED`, which never waits | `readLockWait` per plan; the first miss ends this read's restating | the plan still carries the spent step; the next read finds it again (the `stale` select) and restates it |
| weekly check-in state | the `weekly_checkins` row created when a card is due (INSERT ... ON CONFLICT DO NOTHING) | `readLockWait` | no row, so the state says no card yet; the next read creates it and shows the card |

One write on these reads is NOT bounded: the rate limiter's `rate_limits` upsert (INSERT ... ON CONFLICT DO
UPDATE), on `GET /api/next-session/prescription` and `GET /api/weekly-checkin`. It is one short statement on
the person's own counter row, takes no lift lock and no plan row, and only that person's own concurrent
requests can contend on it, each for the length of one statement. It is listed here so the list is complete.

Tests: `lib/data/postgres/__tests__/read-writes-bounded-4098.test.ts` holds the lift lock AND `FOR UPDATE` on
the person's plan rows (or an uncommitted insert of the check-in row) from another connection, for 6 s in
the two route-level cases, and asserts each read returns in well under a second with the stored state, writes
nothing, and that the next read performs the write. All 11 cases take 15 s each against the previous code.
- A baseline workout finished while the lock is busy keeps its measured anchors: the completing write
  rolls back, the partial write (no lock) stores them, and the self-heal completes the phase from them,
  keeping a measured anchor over a personal record.
  Measured by the independent review: after a busy workout end the anchors land about 4 s later (the
  completing write waits its 4 s before giving up, then the partial write stores them), and the phase stays
  `baseline` until the next session-state read completes it.

## The true cost of a phase move refused as busy after the model answered (#4098)

On the AI plan the move after the model call can be busy. The paid plan is stored as an **offer**
(pending, the phase untouched). Since #4088 the next open of the workout screen adopts a pending move
by planning it again (`adoptPendingAiPlan`: once per stored plan per local day, and a plan made in the
last 30 s is returned as it is). Counted with a mocked model (`deload-exit-3876.test.ts`):

| Step | Model calls |
|---|---|
| The busy request | 1 (the plan is stored as an offer) |
| The next open of the workout screen | +1 (the offer is planned again; the move lands if the lock is free) |
| **One busy move, then free** | **2: the first offer is thrown away** (an earlier note said 0 wasted; true only until the offer is applied or adopted) |
| Still busy at each later open | +1 per open, each a new offer, so each a new plan for the per-plan cap. Bounded by the 20-an-hour prescribe limit and the one-flight-per-day guard, not by the move |
| Re-reading the same offer in the same day | 0 |

Measured by the review: one busy phase move after a paid model call costs 1 call on that request and 1 more
on the next open of the workout screen.

The busy window is a check-in save or a Coach apply in flight for the same person, a few hundred
milliseconds, so the second call is the usual worst case and a third is a person tapping through
several saves.
