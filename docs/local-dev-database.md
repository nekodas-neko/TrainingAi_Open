# Local Development Database

## On your own machine (Windows, macOS, Linux)

`pnpm db:local` works only inside the cloud container it was written for: it needs root and a Debian
Postgres. Everywhere else:

1. Install Node 22.12 or newer, pnpm (`corepack enable`), Git, the GitHub CLI and Docker Desktop.
2. Clone the repository, then `pnpm install --frozen-lockfile`.
3. Start a database. Port 5434 is only an example:
   ```
   docker run -d --name trainingai-dev-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=trainingai_dev -p 127.0.0.1:5434:5432 postgres:16
   ```
4. Build it from the migrations and add made-up data. **This drops the database it is pointed at**; it
   refuses any address that is not on this machine.
   - bash: `LOCAL_DATABASE_URL=postgresql://postgres:postgres@localhost:5434/trainingai_dev pnpm db:rebuild`
   - PowerShell: `$env:LOCAL_DATABASE_URL="postgresql://postgres:postgres@localhost:5434/trainingai_dev"; pnpm db:rebuild`
5. Create `.env.local` in the repository root. Never put a production value in it:
   ```
   DATABASE_URL=postgresql://postgres:postgres@localhost:5434/trainingai_dev
   DATABASE_SSL=false
   AUTH_SECRET=any-long-random-string-for-this-machine-only
   AI_DEV_DAILY_CALL_LIMIT=0
   ```
   If the file already exists, look before you change it: on the owner's PC it can hold real addresses.
6. `pnpm dev`, open http://localhost:3000 and sign in as `test@local.dev`; the password is in
   `scripts/local-db/seed.sql`.
7. **Tests do not read `.env.local`.** Set `DATABASE_URL` and `DATABASE_SSL=false` in the shell before
   `pnpm test`. Without them the database tests are skipped.

`pnpm build` needs Git Bash or WSL on Windows. The native app installs on its own:
`cd mobile && pnpm install --frozen-lockfile`. More in
[`local-agent-environment.md`](local-agent-environment.md).

Step 4 was run on an empty Postgres on 1 January 2027 and built every migration in seconds. Steps 3
and 5 to 7 are put together from the scripts and CI, not from a clean Windows machine.

## In a Claude cloud session

Moved out of `CLAUDE.md` on 2026-09-02 to keep that file to what every session needs —
this is consulted when the local dev DB misbehaves, not on every session start. Nothing
changed in the move.


Sessions cannot reach the production Railway Postgres instance directly (its
proxy port is blocked by the sandbox network policy — only 80/443 are open).
Instead, a local Postgres 16 instance is set up automatically:

- `.claude/hooks/session-start.sh` runs `scripts/local-db/setup.sh` at the start
  of every remote session (only when `CLAUDE_CODE_REMOTE=true`).
- The script `initdb`s a cluster at `/var/lib/postgresql/local-dev` (if missing),
  starts it on port 5433, creates a `trainingai_dev` database, and applies all
  migrations from `lib/data/postgres/migrations/` via `scripts/local-db/migrate.js`.
- On first run only, it seeds fake data (`scripts/local-db/seed.sql`): one test
  user (`test@local.dev`), a Push/Pull/Legs program with a progression style and
  schedule, ~9 logged workout sessions, and 1-2 weeks of body metrics, sleep and
  mood data.
- It writes `DATABASE_URL=postgresql://postgres:postgres@localhost:5433/trainingai_dev`
  to `.env.local`, which `next dev` picks up automatically.
  The session-start hook runs the same script, so it prints the same address (#5080). If the
  cluster answers on its Unix socket only, the script writes the socket form instead,
  `postgresql://postgres:postgres@/trainingai_dev?host=/tmp&port=5433`. **With that form some tests
  fail with `Invalid URL` and the role-based ones skip** (rewriting the credentials of a socket URL
  leaves the connection as the superuser), so use the TCP form for any run you intend to trust.
- Re-running `pnpm db:local` is safe — it's fully idempotent and won't re-seed if
  the `users` table is non-empty.
- **So a database left alone for days holds history that ends days ago** — the seed dates everything
  relative to the day it *ran* and nothing back-fills. A test asserting on "today" then fails locally
  and passes in CI, which provisions a fresh Postgres every run. **A red local run that is green in
  CI is at least as likely to be an aged fixture as a CI problem.** Check
  `SELECT max(date) FROM body_metrics WHERE steps IS NOT NULL` first, and re-seed by dropping
  `/var/lib/postgresql/local-dev` — `pnpm db:local` alone will not. (Cost Q-360, retired 2026-08-19:
  read as a literal-dates seed, which had been relative since the first commit.)
- **The Oura rollup tests were marginal by construction — fixed 2026-08-05, and the old advice is
  now narrower.** Those files (`oura-ble-*`, `oura-hrv-median-rollup`, `oura-illness-persist`,
  `sleep-oura-id-user-scope`) run a full `aggregateOuraRawSamples` pass. **Measured alone with zero
  contention they take 3.4 s to 14.6 s** against vitest's 5000 ms default — three of them sat within
  20% of the limit, so any parallel load tipped them over. That, not row collision, is what produced
  **four false alarms in one session on 2026-07-28**. They now run in a separate `rollup` vitest
  project with a 60 s timeout (`vitest.config.ts`); the other ~380 files stay at 5 s so a genuine
  hang still fails fast. **Keep the glob in step with
  `grep -rln 'aggregateOuraRawSamples(' --include='*.test.ts' .`** — a new rollup test outside it
  inherits the 5 s default and becomes the next false alarm.
- **Genuine pool exhaustion is still possible, and looks different.** All of
  `lib/data/postgres/__tests__/*` share one `trainingai_dev` instance; each vitest worker opens its
  own `pg` pool (`max: 10`, `lib/data/postgres/client.ts`) against `max_connections = 100`. A
  connection-acquisition failure — not a 5 s timeout — is that signature, and running a `pnpm dev`
  server at the same time makes it likelier, so stop it first. **A rollup test that times out now is
  worth believing** rather than re-running away.
- **A merge conflict hunk does not respect backlog-entry boundaries, and the standard after-check cannot see it (measured 2026-09-15, PS-41).** Resolving `docs/implementation-backlog.md` by taking one side wholesale is safe only if you have read what is IN that side. When `main` deletes an entry that shipped and your branch still carries it, git can fold that deletion and an unrelated body edit to the **adjacent** entry into one hunk — "take main's side" then does the right thing for the first and silently discards the second. That is how PS-41's owner gate merged and then vanished: the hunk printed as being about PS-42, and it was about both.
  **The usual verification misses it by construction.** Diffing the merged heading list against `main`'s catches an entry added or resurrected, which is the common failure — but a body-only edit has no heading, so a lost paragraph reads as identical. **Grep for a distinctive phrase from the body of anything you edited**, not just the headings, and do it against `origin/main` after the merge lands rather than before.
- **Before the full suite on a release candidate, run `node scripts/local-db/migrate.js` from the candidate's own tree.** It rebuilds the read-only views from that tree's `claude-ro-views.sql`. A database whose views are older (a cloud session's start-up step applies the views of the tree it started on) fails `db-snapshot-integration` and `owner-only-db-tools-3657` with a "Snapshot drift" error that says nothing is wrong with the candidate (#4012).
- **A test run that leaves rows in `exercise_library` fails (#4055).** `scripts/vitest-catalogue-leak-guard.ts` is a global setup. It prints the leftover names and the test files that mention them, and exits 1; it deletes nothing, so remove the rows yourself (`DELETE FROM exercise_library WHERE id = ...`) and fix the test to delete by the ids it created in an `afterAll`. It is per run, not per file, because files run in parallel against this one database. It stays silent without `DATABASE_URL` or when the database is unreachable. The static rule from #4046 still runs in Custom Rules.
  **It counts only the rows its own run inserted (#4109).** Each run sets `PGAPPNAME` and `PGOPTIONS` (`-c vitest.run_tag=<tag>`) to a fresh tag before its workers start, so every connection it opens (the workers' and a child process's) carries it, twice over because a test may set its own `PGAPPNAME` (the #4007 pool test does); an `AFTER INSERT` trigger on `exercise_library` (`zz_catalogue_leak_guard`, installed by the first run and dropped by the last) sends the row id and the connection's tags as a `NOTIFY`, and the run reports its own rows that are still in the table at the end, by id, so a renamed leftover still counts. A second `pnpm test`, a loop of one file, or another agent's run on the same database no longer fails yours for the rows it has made and not yet removed (it used to: 10 of 10 loops). A row inserted by a connection with no run tag (the dev server, a `psql` session) is no run's leak. If the trigger cannot be installed the run says so on stderr and falls back to the old snapshot comparison, with its old false positives. **CI never shared a database between shards** (each of the four has its own Postgres service), so it was not affected. A test that builds its own connection with an explicit `application_name` AND an explicit `options` string escapes the tag; none does.
- **Never run two full suites against the local DB at once — `migration-test-lock.test.ts` will fail, and it is right to.** Its `afterAll` asserts that no advisory lock is still held, so that the next file to take it does not hang. A second concurrent suite holds that lock, and the assertion fires as `expected 1 to be +0` in a file that has nothing to do with your change. Measured 2026-08-13: stacking runs produced exactly that, **1 test file failed with 0 failing tests** — the tell that it is a hook, not an assertion — and the file passed 3/3 alone seconds later with `pg_locks` empty. Check `SELECT count(*) FROM pg_locks WHERE locktype='advisory'` before believing it. Also: `pkill -f vitest` kills the background *monitors* watching the run too, and a killed run exits 143, which reads like a failure and is not.
- **A migration test can fail with `error: deadlock detected`, from contention on the shared local DB — ONE failing test, not zero, which is what makes it a different signature from the teardown race below.** Measured 2026-09-15 on a **markdown-only** diff, which is what ruled the change out as a cause: `planned-pct-bodyweight-migration.test.ts` failed at `await pool.query(migrationSql())` with `error: deadlock detected`, 8,716 of 8,717 tests green. It passed 4/4 alone seconds later, and the next full run was clean.
  **Why this shape exists:** these tests apply real migration SQL against the one shared local Postgres while ~900 other files hold connections to it. Two transactions taking the same locks in different orders is an ordinary deadlock, and Postgres resolves it by killing one — which is the test you are looking at. **The tell is `deadlock detected` plus a `pool.query` frame in a migration test**, and the check is the same as for every other entry here: re-run before believing it. Do not "fix" it by serialising the suite or retrying the query — the deadlock is an artifact of the shared local DB, not of the migration, and CI applies migrations against a fresh database where it does not arise.
- **A full run can exit 1 while reporting ZERO failing tests, from a worker teardown race. It is the third distinct cause of that shape in this file — check all three before believing a red (LA-101, measured 2026-09-10).** The whole failure is one line, with every test green above it:
  ```
  Vitest caught 1 unhandled error during the test run.
  EnvironmentTeardownError: [vitest-worker]: Closing rpc while "onUserConsoleLog" was pending
  This error originated in "lib/__tests__/hr-read-routes.test.ts"
  ```
  A worker was torn down with a `console.*` forward still in flight. **Re-running is the correct response; every sighting has re-run clean on identical code.**
  **⚠ Amended 2026-09-11 — the file named in that message is the best lead there is, and this entry previously said the opposite.** It read *"the named file is not the culprit — it is whichever file that worker happened to be running"*, reasoning from vitest's own disclaimer (*"It doesn't mean the error was thrown inside the file itself"*). That disclaimer says the error was not THROWN there; it does not say the file is unrelated. **Three sightings, three times `lib/__tests__/hr-read-routes.test.ts`** — and the third fired **three times in one run**, all naming it. A file that is merely whichever one happened to be running would vary. Start there.
  **Why that file is a plausible culprit rather than a coincidence:** it exercises `/api/oura/hr-data`, whose durable-snapshot writes are deliberately **fire-and-forget** (`void repo.upsertWorkoutHrStats(…).catch(…)`, two of them). A promise the test never awaits can settle after the file finishes, and its `.catch` calls `reportServerError` — mocked in that suite, but the shape is exactly a late continuation running past teardown. Not proven: 24 controlled runs on 2026-09-10 could not reproduce the fault at all, so nothing has yet linked the dangling write to the RPC close. It is where to point a file-based trace first.
  **What has been ruled out, so nobody re-walks it:**
  - **Not reproducible on demand, but it is not rare either.** 24 controlled full runs on 2026-09-10 produced none — 8 with file-based console tracing, 8 plain, 4 with a `pnpm dev` server and 200 concurrent API requests against the same Postgres. Contention was the leading theory and did not survive that experiment. It then fired **three times in one run** on 2026-09-11, unprompted, during ordinary work. Whatever the trigger is, a controlled loop does not have it and an ordinary session does.
  - **Not the named file ALONE.** 5 solo runs of `hr-read-routes.test.ts` are clean, so it does not fail by itself — which is different from being uninvolved, per the amendment above.
  - **Not the `check-comment-blindness` interaction** (the first guess, from its unusually heavy console output): 3 paired runs, clean.
  - **⚠ NOT fixable by upgrading — and the reason given here until 2026-09-26 was stale.** It read
    *"4.1.11 is the latest 4.1.x and no 4.2 exists"*, which was true when written. **Vitest 5.0.2
    now exists, and it does not help:** this is upstream
    [vitest-dev/vitest#11153](https://github.com/vitest-dev/vitest/issues/11153), open and
    labelled `p3-minor-bug`, where the reporter measured **3/10 runs failing on 4.1.11 and 3/10 on
    5.0.0**, against **0/10 on 3.2.4**. It is a v4 regression that survives into v5. Downgrading to
    3.2.4 is the only version that clears it, and this config uses `projects`, which is v4+.
  - **Upstream has already ruled out the obvious knobs, so do not re-measure them here:**
    `maxWorkers: 1` (still 2/10, and 5× slower), `isolate: false` (still 2/6, and it broke tests in
    2 of 6 runs), `silent: 'passed-only'` (3/10), spying on console in a setup file (3/10), and
    draining pending scheduled work (no effect).
  **Fourth sighting 2026-09-14 (Lane A, LA-48), and it holds the pattern on both counts.** Two
  unhandled errors in one run, both naming `lib/__tests__/hr-read-routes.test.ts`, with
  **8,665 passed / 0 failed** above them; the file then passed 31/31 alone, and the whole suite
  re-ran clean on identical code. The diff was walk-segment types and a cadence helper, nothing
  within reach of `/api/oura/hr-data`. So: still that file, still zero failing tests, still clean on
  a re-run — four for four.
  **⚠ FIFTH SIGHTING 2026-09-15 (Lane A, BF-164) NAMES A DIFFERENT FILE, and that partly retracts
  the 2026-09-11 amendment above.** One unhandled error, same message, **8,680 passed / 0 failed**,
  clean on the immediate re-run — but it originated in `lib/__tests__/exercise-catalogue-routes.test.ts`.
  The amendment's argument was *"a file that is merely whichever one happened to be running would
  vary"*, and it has now varied. So the run of four was a streak rather than a signature, and the
  disclaimer vitest prints — that the named file is not necessarily the culprit — deserves more
  weight than the amendment gave it. **What survives unchanged and is the operational part: zero
  failing tests, and a re-run on identical code is clean, five for five.** What is no longer safe is
  pointing a trace at `hr-read-routes.test.ts` as though it were the known cause; the fire-and-forget
  `upsertWorkoutHrStats` theory is still a plausible *shape* (a promise settling past teardown) but
  it is now one candidate among many files, not a lead. Do not delete the amendment — the four
  sightings it records are real, and a future sixth that names that file again would matter.
  - **Sixth sighting, 2026-09-15 (BF-5's gate): `lib/__tests__/ingest-routes-fail-closed.test.ts`** —
    a THIRD distinct file, and not the one the amendment said would matter. 919 files passed, 8,717
    tests passed, zero failed, one unhandled error; the immediate re-run on identical code was clean,
    **six for six**. So the spread across files is now the signature, and any theory tied to one
    suite's fire-and-forget write is weaker again rather than stronger. The operational rule is
    unchanged and is all you need: a red run reporting **zero** failing tests is this, and a re-run
    settles it. What the run costs is ~4.5 minutes, which is the whole price of not guessing.
  - **Seventh sighting, 2026-09-26 (Lane B, RV-203, PR #1676) — IN CI, not locally, which is new.**
    `lib/__tests__/nutrition-goals-recommend-route.test.ts`, a FOURTH distinct file; `Tests shard 1`
    reported **269 files / 2,498 tests passed, zero failed**, one unhandled error, exit 1. Every
    entry above was measured against the shared local Postgres, and the shared-DB contention
    theories were built on that; **CI gives each shard a fresh containerised database**, so this
    sighting rules contention out rather than merely weakening it. The same tree had just run the
    full 1,076-file suite locally, green. The identical tree re-run clean, **seven for seven** —
    and note what that costs in CI rather than locally: the re-run is a push, so it cancels and
    restarts the 34-minute E2E alongside it.
  - **TENTH SIGHTING, 2026-09-26 (#1687), and the RATE is what changed.** Another docs-only PR,
    shard 1, `2496 passed | 14 skipped`, **`Errors 2`** — two unhandled errors in one run, which
    also happened at sighting four and is not itself new. Re-ran clean: **ten for ten.** The honest
    framing, because a first attempt at it overstated the case: this is **2 of the 3 PRs opened
    that day** (#1679 yes, #1684 **no**, #1687 yes), *not* two consecutive. Against sightings 1–8
    spread over several days, two in one day is still a step up — the claim is "more often than it
    was", not "every run". That rate is what took it from a re-run tax to rank 1, and it is the
    number to watch: if it keeps climbing, `disableConsoleIntercept` starts to look cheap despite
    the log volume measured above.

  - **The run log cannot settle it, and this is the trap worth knowing.** The natural move is to grep the failing log for whatever logged last — e.g. `[pg pool] idle client error`, the one console writer that fires asynchronously outside any test's control. Its absence proves nothing: **the pending `onUserConsoleLog` IS the log that never got delivered**, so the message you are looking for is the one the failure destroys. Absence is guaranteed under every hypothesis. File-based tracing (append in a `console.*` wrapper, never through the RPC) is the only way to see it — that harness worked, it simply had nothing to catch.
  **Do not "fix" this by quieting console output or by setting `dangerouslyIgnoreUnhandledErrors`** — the first treats the symptom that is legible rather than the one that is broken, and the second hides real unhandled rejections too.

  **`disableConsoleIntercept: true` WOULD work, and its cost is not what this file used to say
  (measured 2026-09-26, LA-146).** It works structurally rather than probabilistically: vitest
  installs the worker-side RPC console sender only when the option is false
  (`if (!config.disableConsoleIntercept) await setupConsoleLogSpy()`), and that sender is the only
  caller of `rpc.onUserConsoleLog` — so the race becomes impossible, not rarer.

  The stated cost — *"it costs per-file log attribution for everyone"* — is **wrong as this repo is
  configured**, and the real cost is worse. Measured on one probe file: with intercept ON a
  **passing** test's `console.log` is dropped entirely, and only a **failing** test's output is kept
  and attributed (`stdout | file > test`). So the attribution on offer is narrower than claimed.
  What disabling it actually costs is volume: across `lib/data/postgres/__tests__/` (176 files) the
  run log goes from **12 lines to 526**, 342 of them `[ensureSchema]`, because passing tests' output
  stops being suppressed. Over a full shard that buries the failure you opened the log to read.

  **That is why CI retries instead** — `scripts/ci/vitest-retry-teardown-flake.js` re-runs a shard
  once, and only on this exact signature with zero failing tests and zero failing files. It cannot
  turn a red green: a false positive costs one extra run, because a real failure recurs on the
  retry. Every retry prints a greppable notice, so sightings keep being counted — two in one job
  fails the job, and that is the evidence that would justify paying for `disableConsoleIntercept`.
  - **Seventh, same day: `lib/__tests__/user-account-routes.test.ts`** — a FOURTH distinct file.
    Re-run clean, seven for seven.
  - **⚠ EIGHTH, same day, and it names `hr-read-routes.test.ts` AGAIN — which the amendment above
    said would matter, so it is recorded rather than folded into the tally.** That file has now been
    named in **5 of 8** sightings while three others account for one each. The 2026-09-11 amendment
    retracted the single-file theory on the strength of one miss; eight observations say something
    weaker but not nothing — the file is over-represented, and the fire-and-forget
    `upsertWorkoutHrStats` shape (`void repo.upsertWorkoutHrStats(…).catch(…)`, a promise no test
    awaits, whose `.catch` calls `reportServerError`) is back to being the best available lead rather
    than a discarded one. **It is still not a cause**, and nothing here changes what to do: the
    re-run was clean, eight for eight. What changes is where to point a file-based trace first, if
    anyone ever does. Do not re-retract the amendment either — the fifth, sixth and seventh sightings
    named other files and are equally real; the honest summary is *mostly one file, but not only*.
  - **NINTH, 2026-09-26 (Orchestrator, PR #1679) — a FIFTH distinct file,
    `lib/__tests__/nutrition-goals-recommend-route.test.ts`.** Shard 1 of a **docs-only** PR, so the
    diff could not plausibly be involved: four markdown/`.size` files, none imported by anything.
    `2498 passed | 14 skipped`, `Errors 1`. Re-ran clean — **nine for nine**. The tally is now
    `hr-read-routes` ×5 against four other files ×1 each, which leaves the *"mostly one file, but not
    only"* summary above standing rather than changing it.
  - **⚠ TWO THINGS THIS ENTRY PREDATES, and the first changes what the flake COSTS.**
    **`Tests` became a REQUIRED check on 2026-09-25** (`ProtectMain` set to Active, OR-164). Before
    that this was a nuisance you re-ran; now it **blocks the merge button**, which is exactly the
    consequence CLAUDE.md predicted — *"a flaky job now BLOCKS a merge instead of slipping through"*.
    Nine sightings and zero backlog entries was tolerable while it was free; it is not now, so it is
    filed as `LA-146`.
    **And the re-run no longer has to be a push.** This entry says a re-run *"is a push, so it cancels
    and restarts the 34-minute E2E alongside it"*. `mcp__github__actions_run_trigger` with
    `rerun_failed_jobs` re-runs **only the failed job**, leaves every green job's result in place, and
    pushes nothing — measured here at one shard re-run, ~2 minutes, E2E untouched. Use that.
  - **TENTH, 2026-09-26 (#1687).** Docs-only again, shard 1, `2496 passed`, **`Errors 2`**. Re-ran
    clean — **ten for ten**. Two sightings in one day (#1679 and #1687; **#1684 in between was
    clean**), which is a step up from the earlier spread but is **not** the "every run" a same-day
    reading first suggested — worth stating, because over-reading the rate is how a bounded tax gets
    treated as an emergency. `rerun_failed_jobs` turned each into ~2 minutes, no push, E2E untouched.

- **Killing a suite mid-run damages the NEXT run and, worse, the working tree — measured 2026-09-10 (LA-101).** Two distinct kinds of residue survive a `pkill`, and neither announces itself:
  1. **Fixture rows.** DB tests clean up in `afterEach`/`afterAll`, which a killed run never reaches. `program-session-tombstone.test.ts` left its `LB-66 Program` row behind, and the next full run failed with `UserFacingError: A program named "LB-66 Program" already exists` — an error that reads like a bug in the program-name guard and is really a corpse from the run you killed. It then **self-heals**, because that run's own `afterEach` clears the row, so it fails exactly once and looks like a flake.
  2. **Real source files.** `scripts/__tests__/check-comment-blindness.test.ts` injects fixtures into actual components (`components/workout/set-card.tsx`, `app/api/user/goals/route.ts`) and restores them in a `finally` the kill skips. The next run then reads the *polluted* file as its baseline and faithfully restores to that, so the injection is permanent and no later run will clean it. A `// <svg><polyline .../>` comment sat in `set-card.tsx` across eight clean full runs this way, one `git add -A` from being committed.
- **So after any killed run, `git status` before anything else** — and if `set-card.tsx` or `app/api/user/goals/route.ts` is modified and you did not modify it, `git checkout --` it. This is the concrete case behind CLAUDE.md's rule about never running `git add -A` when you did not expect the modified paths.
- **Many suite runs in quick succession poison `rate_limits`, and the failure names another test.**
  The local DB persists `rate_limits` rows between runs, so a burst of runs inside one limit window
  makes routes the suite exercises start returning `Too many requests` — surfacing as an unrelated
  assertion like *expected 'Too many requests' to contain 'Invalid date'*, alongside
  `Hook timed out in 10000ms` from the pool contention riding with it. Measured 2026-08-12 during a
  seven-mutation verification pass: `DELETE FROM rate_limits` then re-run gave 448 files / 3,697
  tests green, **twice consecutively**. So it is load-dependent, not a repeat-run hazard — two
  back-to-back suite runs are fine. Clear the table before believing a failure of this shape.
  **`DELETE FROM rate_limits` is not enough against a running `pnpm dev`, and that remedy misled a
  session on 2026-09-06.** The limiter is two-tier: the Postgres table is the shared store, but a
  synchronous in-memory L1 map holds the counts inside the server process and a `psql` delete does
  not touch it. The DB count is only written back into L1 after a background flush, so a bucket
  filled by a manual probe keeps refusing afterwards. Measured while verifying PS-25: with the table
  emptied, the correct password was still refused, which read exactly like a broken fix — and the
  same request signed in immediately after a `pnpm dev` restart. **Restart the dev server between
  runs that measure a rate limit.** For a suite run this does not arise, because each run is a fresh
  process.
- CI runs the suite on a clean database, so it is the better signal — but it is **not** infallible:
  on 2026-07-28 it went red on a genuine, deterministic failure that had nothing to do with the diff
  (see the hour-dependence rule in "Date Arithmetic"). A red CI on an unrelated change is worth one
  minute of checking before it is dismissed as noise.

- **To catch hour-dependent tests, run the suite under a faked clock:**
  `apt-get install -y faketime`, then
  `faketime '2026-07-28 14:10:00' env DATABASE_URL=... npx vitest run` (14:10 UTC = 00:10 Brisbane).
  **Caveat that will otherwise waste your time:** `faketime` shifts *node's* clock but not the
  already-running Postgres, so any DB-backed test mixing node time with the DB's `now()` fails
  spuriously once the skew exceeds its tolerance. `oura-battery-poll` is the known example — it
  documents a ±1h margin, and measured here it passes at a +10 min skew and fails at +3 h. That is
  the method misfiring, not a bug. The technique is sound for pure-logic and same-clock tests; a
  sweep at 00:10 and 04:00 Brisbane on 2026-07-28 found no hour-dependent tests beyond the one
  already fixed in #872.

Use this for any DB read/write testing during a session. To reset, drop
`/var/lib/postgresql/local-dev` and re-run `pnpm db:local`.

**Gotcha — pre-set `DATABASE_URL`/`DATABASE_SSL` env vars:** the container
provisions `DATABASE_URL` (pointing at production Railway) and `DATABASE_SSL=true`
as real process env vars. Next.js does **not** let `.env.local` override an
already-set `process.env` var, so `pnpm dev` will silently try to use the
production DB (and fail, since `DATABASE_SSL=true` makes `pg` require SSL,
which the local Postgres doesn't support) unless both are unset first. The
`session-start.sh` hook writes `unset DATABASE_URL` / `unset DATABASE_SSL` to
`$CLAUDE_ENV_FILE`, so a fresh shell in the session picks this up automatically.

**The consequence, which is a false green and was measured on 2026-09-09:** nothing in
`vitest.config.ts` or `vitest.setup.ts` loads `.env.local`, so with `DATABASE_URL` unset every
DB-backed file hits its `describe.skipIf(!canRun)` and **skips silently**. A bare `pnpm test` or
`pnpm ci:local` from a session shell therefore reports **678 passed / 191 skipped files (6,941
passed / 1,247 skipped tests)** and exits 0 — against **862 passed / 5 skipped files (8,098 passed /
86 skipped)** for the same tree with `DATABASE_URL` set, where four real failures surfaced. The
skipped count is the only tell, and it is easy to read past. **Always run the suite as
`DATABASE_URL=postgresql://postgres:postgres@localhost:5433/trainingai_dev pnpm test`** (or
`env DATABASE_URL=… pnpm ci:local`) before calling a change tested; CI sets the variable, so a green
here that CI then fails is this gap, not flake.

**Second blind spot, same shape, found the same day: a socket URL disables the TCP-only tests.**
The setup script used to print the Unix-socket form. Three `claude_ro` files and
`lib/export/__tests__/db-snapshot-integration.test.ts` gate on `isTcpUrl(DATABASE_URL)` — they
provision a real read-only role, which needs a password login over TCP — so with that form they
**skip**, and CI runs 27 tests the local run never reaches. That is how LB-66 shipped a red `Tests`
job past a green local suite. If your shell or `.env.local` still holds the socket form, re-run
`pnpm db:local` or set the TCP form above.

**Corollary worth its own line: any migration that adds a column to a table with a `claude_ro` view
needs `lib/data/postgres/claude-ro-views.sql` regenerated in the SAME PR** (`CLAUDE_RO_OWNER_USER_ID=<uuid>
node scripts/generate-claude-ro-views.js > lib/data/postgres/claude-ro-views.sql`, overwritten in
place — since BF-214 it is not a migration and takes no number). The generator emits an explicit
column list per view, so a new column is invisible to `/api/admin/db-query` until the views are
rebuilt, and `claude-ro-views-file.test.ts` fails until they are.
**`pnpm ci:local` runs the two role tests on their own Postgres (issue 2144).** `claude_readonly` is
a cluster-global role, and the shared dev cluster holds grants to it in every sibling database, so
`claude-ro-owner-bootstrap` and `claude-ro-readonly-role` cannot `DROP ROLE` there. `scripts/ci-local.mjs`
runs everything else as before, then starts a throwaway `postgres:16` container on port 5439
(`CI_LOCAL_PG_PORT` to change), migrates it, runs just those two files against it, and removes it
even on failure. Docker must be running. It never touches the shared cluster.

**A Windows checkout older than `.gitattributes` (issue 2363) has CRLF in tracked files**, and tests
that search source for `'INSERT INTO <table>\n'` fail on it. Fix once, no test change:
`git add --renormalize . && git checkout -- .` (or re-clone).

**Third blind spot, and this one is self-inflicted: applying a BRANCH's migration to the shared
local database poisons every later run in the session.** The database outlives the checkout. Apply a
migration that exists only on one branch, switch to another, and the schema no longer matches any
branch's code — so a full run reports failures that belong to neither.

Measured 2026-09-09. Q-44's table rename (migrations 273/274) was applied locally to verify it; a
later branch then ran the full suite and reported **7 failures across 4 files** — the export
manifest, the storage footprint, an index assertion and the `claude_ro` drift gate. None were that
branch's. All were code on `main` still naming tables the local database had renamed underneath it.

**The tell is the shape, not the count:** the branch's OWN tests passed (46/46) while unrelated
catalogue- and export-level tests failed. A failure set that avoids the thing you changed is
evidence about the environment, not the diff. Read it that way before debugging code that is fine —
the opposite reading costs a rework of working code, or a false "this branch is broken".

**Reverting needs an order.** The compatibility views were depended on by the `claude_ro` views, so
a straight reverse fails with `cannot drop view … because other objects depend on it`. The sequence
that works: `DROP SCHEMA claude_ro CASCADE`, reverse the renames, then re-apply
`lib/data/postgres/claude-ro-views.sql` from the branch you are returning to (before BF-214, the
last numbered `claude_ro` migration). Deriving the reverse by parsing the
migration file beats re-deriving it from the catalogue, which by then describes the renamed world.

The test user `test@local.dev` has password `testpass123` (seeded with a bcrypt
hash) for credentials-login testing.

`scripts/local-db/seed-preview-screens.sql` adds dev-only data on top for the browser preview's
screen captures (food, older body metrics and sleep, readiness verdicts, and `is_admin` on the
test user). `mobile/scripts/web-screens.mjs` runs it. Apart from that flag it leaves `seed.sql`'s rows alone, and it is
safe to run again.

Its second block (#3969) adds the states a capture could not otherwise reach, all dated from the
local day it runs (Monday-start weeks, nothing ahead of now): workouts in this week and last
(skipping a day that already has one) with sets for muscle volume, an Overhead Press personal
record, a weight goal (`target_weight_kg`), one active shoulder injury, two supplements, the test
user's friend code `PREVIEW1` and one accepted friend (`friend@local.dev`, a made-up account),
six cardio activities with heart rate, today's Body Battery morning level with no readings (it
replaces only the `default` fallback a first read stores, and leaves `oura_heartrate` empty), and
today's readiness verdict set to the unusual `good` while it is unanswered.

