# Hand-over: carrying on without Claude

_Written 1 January 2027 (Brisbane), the last day the Claude agents ran. Everything from October to
December was built, reviewed, merged and released by Claude sessions. From here it is the owner,
another AI tool, a developer, or a mix._

This is the first page to read. It says what state things are in, what has stopped, what still runs
by itself, and where each job is described. It does not repeat the other documents.

| You are | Start with |
|---|---|
| **The owner** | [Part 1](#part-1--the-owner) |
| **Another AI tool, or a developer** | [Part 2](#part-2--another-ai-or-a-developer) |

---

## Where things stand

| | |
|---|---|
| **Live server** | 1.562.0, released 1 January 2027. It works with nobody touching it. |
| **The app** | TrainingAi Preview (`mobile/`). This is the product. The newest build is always at [native-preview-latest](https://github.com/nekodas-neko/TrainingAi_Open/releases/tag/native-preview-latest). |
| **The old app** | Frozen. No new work. It is removed once the owner picks a month and the phone checks are done. |
| **`main`** | Nothing for the server is waiting to be released. What merged after 1.562.0 is the phone half of the program builder's block length (#5371), and the Preview build has it. |
| **Open work** | Issue [#5360](https://github.com/nekodas-neko/TrainingAi_Open/issues/5360): every open issue, in order, on one page. |
| **Phone checks** | [#5326](https://github.com/nekodas-neko/TrainingAi_Open/issues/5326) is the short list the switch from the old app waits for. [#5361](https://github.com/nekodas-neko/TrainingAi_Open/issues/5361) has every phone check still open, in one order. |
| **Backups** | Weekly, and before every release. Checked on 1 January: the newest one opened and restored in full (133 tables). |

### What stopped

- The Orchestrator, the builders and the reviewers. No one merges, releases or answers issues now.
- The Implementer on the owner's PC. `scripts/agent-runner.mjs` starts Claude Code, so it needs another
  tool's command in its place (`runOnce()` in that file).
- The six-hourly look at production errors, the weekly tidy of the issue list, and the reading of
  in-app reports. [The by-hand version](#checks-to-do-by-hand) takes about ten minutes a week.

### What still runs by itself

- **The live server on Railway**, with its own jobs inside it: Oura's webhooks and their renewal,
  data clean-up, and scoring when the app is opened.
- **A locked database backup** every Monday at 02:17 Brisbane, and before every release. Each is
  kept for 90 days.
- **The full test run** every night at 03:00 Brisbane. GitHub emails the owner when it fails.
- GitHub switches off these timed runs after 60 days without activity in the repository, and emails
  first. To bring one back: **Actions** → its name → **Enable workflow**.
- **A new Preview build** after each merge that touches `mobile/`, `packages/shared/` or its
  workflow files.
- **Issue labels**: the type prefix, and `needs: triage` on new issues.

---

## Part 1 — The owner

### If you do nothing

The app keeps working. These need you, in this order:

1. **Delete `AGENT_ACTIONS_SECRET` in Railway, and replace `CLAUDE_DB_QUERY_SECRET`.** The first one's jobs
   are finished, and a copy of the second was in the agents' environment. Do both, then these two
   steps, once:
   - Railway may start a build of unreleased code. Open **Deployments**, find the one that says
     Building, **⋯ → Cancel**.
   - Make the change live: **Actions** → **Release** → **Run workflow**, `rollback_to` = `v1.562.0`
     (the version that is live), everything else blank. **Until that run is green, the old values
     still work.** [Why](owner-manual.md#changing-a-railway-variable-cancel-the-build-it-starts).
2. **Keep Railway and the Gemini balance paid.** Without Railway nothing syncs. Without Gemini the
   AI parts stop: food scans, Coach, plans and written insights. The file storage matters just as much:
   the server will not start without it. [Every account, and what breaks without it](owner-manual.md#part-8--accounts-costs-and-secrets).
3. **Never uninstall either app** while it holds workouts that have not synced.
4. **Put two reminders in your calendar:** [the weekly look](#checks-to-do-by-hand), and a backup check
   at the end of March and every three months after.
5. The rest of your list is [#5112](https://github.com/nekodas-neko/TrainingAi_Open/issues/5112).

### Doing things from the GitHub website

Each of these is **Actions** → the name on the left → **Run workflow**.

| To | Run | Fill in |
|---|---|---|
| Put the last version back when something broke | **Release** | `rollback_to` = the version before, such as `v1.560.0`. Leave the rest blank. **Read [the limits](#before-you-roll-back) first: today there is one step before it.** |
| Release what is on `main` | **Release** | `version` = the number in `package.json`, without a `v`. `sha` = the commit that passed the release test. The steps before it are in [the owner's manual](owner-manual.md#cutting-a-release-without-the-orchestrator). |
| Take a backup now | **Database backup** | nothing |
| Prove a backup works, changing nothing | **Database restore** | leave `target` on `check` |
| Put the database back to a backup | **Database restore** | `target` = `production`, `confirm` = `restore production`, and `backup` = the name of one taken **before** the damage. Blank takes the newest, which may already hold it. You lose everything saved since that backup. Read [the runbook](runbooks/db-backup-restore.md) first. |

To install a new Preview build, open the link in the table above on the phone, download the APK and
install it **over** the app that is there. If Android refuses because of a different signature, stop.
Do not uninstall to get past it.

### Before you roll back

- **To 1.561.0:** nothing to do first. A program with a block length goes back to automatic phases, and
  the phone app can't save an AI-planned program until a server from 1.562.0 on is back.
- **Below 1.561.0:** first end the programs-only friend links, or the older
  version treats a friend who accepted only your programs as someone you train. It is one statement, in
  [the owner's manual, Part 5](owner-manual.md#production-is-broken-right-now). Railway → `prod_DB` → **Data**
  has a place to run it, and it works while the app is down. Run it once more after the rollback.
- **Below 1.556.0:** not while a phone holds an empty workout that has not uploaded.
- A rollback puts the code back, not the database.

### Handing the work to another AI

Give it access to this repository, then paste this:

> You are taking over the repository nekodas-neko/TrainingAi_Open, a personal training app. Read
> `docs/HANDOVER.md` first, then `CLAUDE.md` (the rules; they bind you whatever tool you are), then
> `docs/agents/orchestrator-playbook.md` (how work is briefed, reviewed, merged and released). The
> work is in GitHub Issues; #5360 lists all of it in order.
>
> Rules that never bend: ask me before anything that deletes data, touches sign-in, sessions, secrets
> or money, changes a score or a training plan, or recalculates past days. Never uninstall or re-sign
> the phone app. Never force-push. Every change is a pull request with green checks, and nothing
> reaches production until I say "approve". This repository is public: no health figures, names or keys
> in issues, commits or code. Do not make real Gemini calls when testing; it is my prepaid balance.
> Anything that changes how a screen looks needs a picture of each option and my yes.
>
> Start by telling me, in plain English: what state production and `main` are in, what is waiting on
> me, and the first small batch you would build. Change nothing until I answer.

It needs GitHub write access to start. To read production it also needs `CLAUDE_DB_QUERY_SECRET`,
which is in Railway. Put it in that tool's own secret store, never in a chat or an issue. Railway
access stays with you.

The branch rules need green checks but no approval, so say who merges. If one AI both writes and merges,
ask it to have each change reviewed by a fresh session that did not write it.

**The phone checks (#5326) need someone at your PC** with the phone plugged in, or you with the phone in
hand. The Claude session that did them there has ended too.

---

## Part 2 — Another AI, or a developer

### Read in this order

1. [`CLAUDE.md`](../CLAUDE.md): the rules, one line each, with links to the reasons. The file name is
   history; it binds any tool. If yours reads `AGENTS.md`, [`agents.md`](../agents.md) points there.
2. [`agents/orchestrator-playbook.md`](agents/orchestrator-playbook.md): the working method, written
   for whoever comes next. Section 12 is a first day.
3. [`module-map.md`](module-map.md) before writing any helper, and
   [`domains/README.md`](domains/README.md) for the area you are in.
4. [`mobile/AGENTS.md`](../mobile/AGENTS.md) for the native app, and
   [`native-testing.md`](native-testing.md) for how builds reach the phone.

### First hour

```bash
git config user.email   # must be yours; the cloud containers used to set it
corepack enable && pnpm install --frozen-lockfile
(cd mobile && pnpm install --frozen-lockfile)   # mobile has its own lockfile and a copy of packages/shared
# a local Postgres in Docker: the steps at the top of docs/local-dev-database.md, then
export DATABASE_URL=postgresql://postgres:postgres@localhost:5434/trainingai_dev DATABASE_SSL=false
pnpm test && (cd mobile && pnpm test)
pnpm check:rules && pnpm typecheck && pnpm typecheck:tests && pnpm lint
```

Leave `GOOGLE_GENERATIVE_AI_API_KEY` unset: it spends the owner's balance. Run `pnpm install` inside
`mobile/` again after merging `main`, because it holds a copy of the shared package. Windows notes:
[`local-agent-environment.md`](local-agent-environment.md).

### Traps that cost time

- **Merging deploys nothing**, but a merge that touches `mobile/**` or `packages/shared/**` publishes a
  Preview build that talks to **production**. Server changes must keep working for app builds already
  installed.
- **Merge nothing between a release test and its deploy.** Release the exact commit that was tested.
- **`fixes #N`, `closes #N` or `resolves #N` anywhere in a PR body closes that issue on merge**, even
  inside a sentence. It has closed the wrong issue twice.
  `scripts/orchestrator/premerge.sh <pr>` lists what a PR would close.
- **A test that depends on today's date passes until the calendar moves.** Seven tests, in three files, assumed 2026 and
  turned `main` red on 1 January. If `main` goes red with no code change, look for a date first.
- **A test shift in the clock finds these early:** see
  [Finding tests that will break later](#finding-tests-that-will-break-later).
- **Production has several accounts, and the read-only views show the owner's rows only.** Zero there
  means none of the owner's, never nobody's.
- **Labels do not say what matters.** `node scripts/queue.js` lists what is ready; the order is on #5360.
- **Migrations merge alone** and are named by `scripts/next-schema-number.js`.
- **Reverting #5162** must keep the `OxygenSaturation` and `RespiratoryRate` Health Connect types.
- **Preview's version code** must stay under 4,000,000 unless both signing workflows are raised first.
- **`sourceEveryServerKeeps`** can go once no server older than the release that added it can be
  rolled back to.

### Finding tests that will break later

`scripts/orchestrator/shift-clock.mjs` moves every date read forward while the tests run:

```bash
env -u DATABASE_URL SHIFT_DAYS=60 NODE_OPTIONS="--import $PWD/scripts/orchestrator/shift-clock.mjs" npx vitest run
```

It runs without a database, because Postgres keeps the real date. Use bash, in a folder with no space in
its path. The results of the
first runs, 60 to 370 days ahead, are in the comments on #5360.

---

## What the owner has already decided

These stand until the owner says otherwise. Each issue holds the reasoning.

**Direction**
- Preview is the app. The web app gets no new work.
- New scoring starts fresh with 2027. Do not recalculate old days unless asked (#5196).
- No new Trials screens. The ideas that were dropped are on #5016.
- Ring data comes from the Oura Cloud API. It should return to a direct Bluetooth link only if that is as
  good and the battery does not suffer (#5222). There is one ring; there is no second one to test on.
- The owner's own AI assistant and a fixed gym camera are the long-term goal. The plan is written and
  parked: [`assistant-and-gym-camera-plan.md`](assistant-and-gym-camera-plan.md),
  [`assistant-connection.md`](assistant-connection.md). An assistant gets read-only access through its own
  key, which can be switched off.
- A form check is live, while lifting. A clip watched afterwards is not wanted (#4893).

**Training**
- An abs injury also removes core exercises.
- A calendar dot marks a workout on the day it was completed (#4610).
- The heart-rate summaries of the 11 re-timed workouts from May stay as stored (#3821).
- An empty workout uploaded again keeps its row.
- Tapping how a lift felt changes next time's load as #4054 says.

**Working rules**
- Releases: at most one a day, after a clean test of that exact commit. The owner's standing "yes,
  approve releases" of 11 December was given to the Claude Orchestrator. A new tool should ask for its own.
- PR #3995 is not merged without the owner's yes.
- Everything that is not on a list here or on an issue is the builder's call: decide, write down why, and
  go on.

---

## Checks to do by hand

These were done by a scheduled Claude session. None is urgent on its own day.

| When | What | How |
|---|---|---|
| Weekly | **Production errors** | In the app: More → Admin → Errors. By script: `scripts/orchestrator/check-in.sh`. Anything new becomes an issue. |
| Weekly | **In-app reports** | In the app: More → Admin → Feedback. Then move the marker on #2349. |
| Weekly | **Gemini's balance and Railway's usage** | Their own websites. Nothing warns when the balance runs out. |
| Weekly | **The Monday backup and nightly tests are green** | **Actions** tab. GitHub also emails failures. |
| Weekly | **New issues are sorted**: type, area, a milestone | [Playbook section 9](agents/orchestrator-playbook.md#9-grooming-weekly) |
| Every three months, next by the end of March | **Prove a backup restores** | **Database restore** with `target` = `check` |
| Monthly | **Re-read "Waiting: more real use to build up"** | [The milestone](https://github.com/nekodas-neko/TrainingAi_Open/milestone/335) |
| From 20 January | **The readiness verdict check** | The method is on #2430 |
| Mid-January | **Body Battery's personal fit** | #2341 |
| Before Railway moves Postgres to a new major version | Raise `PG_MAJOR` in `db-backup.yml` and `db-restore.yml` | The backup fails loudly if this is missed |

---

## Where the pictures are

Mockups were shown to the owner as pages on claude.ai, which may stop opening. The four that still
matter for open decisions are saved in
[`design/2027-01-01-open-decisions/`](design/2027-01-01-open-decisions/); download a file and open it in
a browser. Everything already built can be seen in the app, and older mockups are in [`design/`](design/).
