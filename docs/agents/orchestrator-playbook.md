# The Orchestrator's playbook: how the work actually runs

**Who this is for.** Whoever coordinates this repository next. That may be a person, or an AI agent
other than the one that wrote this. The AI plan it was written on ended on 1 January 2027
([`../HANDOVER.md`](../HANDOVER.md) is the first page to read), so nothing here assumes a particular vendor's tools. Where a step used a vendor-specific tool, the
plain equivalent is named beside it.

**How it relates to the other docs.**
- [`README.md`](README.md) in this folder is the **contract**: the roles, who may do what, the queue
  order, the labels.
- [`../../CLAUDE.md`](../../CLAUDE.md) holds the **code rules**. The file is named for the current
  tool, but it is plain markdown and binds any agent.
- **This file is the method:** the loop the Orchestrator ran every day from October to November
  2026, the templates it used, and the mistakes that shaped it.

When this file and the contract disagree, the contract wins; fix this file.

---

## 1. The shape of a day

The Orchestrator writes no product code. It keeps a queue of small, well-briefed batches moving
through builders and independent reviewers, merges what passes, and ships releases on the owner's
word.

1. **Check production** (section 8): `/api/status` and the version, then new `error_events`.
2. **Read what changed:**
   - comments since the last look, the owner's above all;
   - the Implementer inbox (#2354);
   - open PRs and their CI.
3. **Act on the owner's words first.** An "approve" runs a release. An answer to a `type: question`
   is recorded on the issue, and the work it unblocks is batched.
4. **Keep two to four builders busy**, each on one batch (section 3).
5. **Review every builder PR independently**, merge what passes (sections 4 and 5).
6. **Groom once a week** (section 9).
7. **Write each outcome on its issue or PR.** That is the only state that survives (section 11).

A check-in every one to two hours is enough. Builders take 20 to 90 minutes per batch, and reviews
take 5 to 20.

---

## 2. Labels, batches and priorities, in practice

The labels are defined in [`.github/labels.yml`](../../.github/labels.yml) and explained in the
contract.

**A batch is a milestone titled `Batch: <what it is in plain words>`.** Its description starts with
its priority and the model or skill level it needs, for example `P1 Sonnet. Two review rounds: it
moves loads. …`. Rules:
- 1 to 10 related issues (same files, same area).
- **A migration is always alone in its batch.**
- One batch becomes one PR.
- Close a milestone as soon as it has no open issues.

| Priority | Means |
|---|---|
| P0 | Production broken. Hotfix. |
| P1 | Do next: release-critical, data-correctness bugs, unblockers, anything the owner asked for or marked `next`. |
| P2 | Owner-signed improvements and asked-for features. |
| P3 | Chores and long-range work. |

`node scripts/queue.js --next-batch` serves the highest-priority oldest batch.

**Phone checks live on two lists, not on open issues** (owner, 23 Dec, #5108). An issue closes when its
work merges. If it still needs a look on the phone, it keeps `needs: device` after closing, and the
person merging adds one line for it: to **#4997** if the Implementer can check it alone, to **#4998**
if it needs the owner. A pass ticks the line and takes the label off; a fail is a new bug.
When a list is too long for one sitting, the checks that matter most go on their own `type: device-check`
issue, and the first line of #4997 names it. Keep that issue current after each merge that changes
data, saving or a score: the build and server it needs, and at most one short check per fix.
`is:closed label:"needs: device"` lists what is built and not yet proven. The old app is not retired
while either list has an unticked line that matters to it.

**Ideas live on one list, #5110.** A someday idea or a small leftover gets a line there and its issue is
closed with `later` on it. A fault in the native app that affects training or data never goes there.

**Everything else open has a milestone:** a `Batch: …` that can be built, a `Waiting: …` group that
names what it waits for, `After January: bigger pieces`, or `Standing lists`. An open issue with no
milestone has not been groomed yet.

**Mark claimed work.** Add the `in progress` label to every issue a running builder holds, and remove
it if the batch is abandoned.

---

## 3. Briefing a builder

A builder is any coding agent session with a checkout of the repository, push access to one branch,
and the GitHub CLI. In 2026 these were cloud sessions started per batch. Any equivalent works: a
fresh agent session, a contractor, or the owner's machine running
[`scripts/agent-runner.mjs`](../../scripts/agent-runner.mjs), which today calls the `claude` CLI and
needs its command swapped for the new tool's.

**One fresh session per batch.** Never reuse a builder's context for the next batch.

**The brief lives on the issue, not in the chat.** Post it as a comment on the batch's first issue,
headed `🪐 **Builder brief (Orchestrator, <date>): batch "<title>".**`. Then start the builder with
a prompt that only points at it:

> You are a cloud builder for the public repo nekodas-neko/TrainingAi_Open. Your brief is the
> Orchestrator's comment id `<id>` on issue #N; read it with
> `gh api repos/nekodas-neko/TrainingAi_Open/issues/comments/<id> --jq .body` and follow it
> exactly. ONE PR on branch `<branch>`, from a freshly fetched `main`. Push each commit as soon as
> its tests pass. No AI attribution in commits or the PR body; never force-push; never merge.

Keeping the brief on the issue means the reviewer and the next session see the same words, and
nothing lives only in a chat that compacts.

### The brief template

Every brief that worked had these parts, in this order:

1. **What and why.** One line naming the issues, and how many review rounds will follow.
2. **Read first.** `CLAUDE.md`, the rule files for the area, `docs/module-map.md`, the issues *with
   all comments*, and the merged PRs it builds on. Then: "Re-verify every premise against current
   `main`, and say in the PR if one has moved or is already fixed." Old issues drift. A builder that
   trusts a stale line number builds the wrong thing.
3. **Build.** Numbered items, one commit each. For each item, name:
   - the shared helper to use, so domain math lives once (see `docs/module-map.md`);
   - the test that must fail on `main` and pass after;
   - what must stay byte-identical.
4. **Production facts the builder cannot read itself.** For example "0 of 23 sessions have a blank
   name", so a new validation rule breaks nothing stored. Run the read yourself first (section 8).
5. **What moves.** Which numbers a person trains or is scored by change, and on how many past days.
   "Nothing a person trains" is a valid and common answer. A scoring or plan change needs the owner's
   sign-off with the count before it ships.
6. **Rules.** No migration unless it is the batch's whole point. No dependency change. Nothing under
   `.github/workflows/` unless named line by line. No version bump or changelog: those happen once,
   at release prep. Zero real model calls in tests. Public repo, so made-up names and numbers.
7. **How to work.**
   - Branch name (`fix/`, `feat/`, `chore/`, `docs/` or `security/` plus kebab-case; never the
     vendor's name).
   - Commit identity: `git log -1 --format='%an <%ae>' origin/main`.
   - No AI attribution; run `node scripts/check-commit-attribution.js` before every push.
   - Never `--no-verify`, never force-push.
   - **Push each commit as soon as its tests pass.** Builders die mid-batch (usage limits, container
     restarts), and pushed commits are what survive.
8. **Before the PR, run and quote:**
   - the new tests (each failing on `main`) and the area's suites;
   - `pnpm test` (in four shards if one run is too long);
   - `pnpm check:rules`, quoting "Ran N of N";
   - `pnpm typecheck`;
   - `pnpm typecheck:tests` (no new errors over the baseline);
   - `pnpm lint`;
   - for `mobile/`: its own `pnpm test`, typecheck and lint.
9. **The PR.**
   - One PR, using [`.github/pull_request_template.md`](../../.github/pull_request_template.md).
   - `Closes #N` only for issues that are fully done. Write "see #N" for any that stay open: a closing
     keyword before an open issue closes it on merge.
   - Auto-merge OFF; the Orchestrator merges.
   - Say what was not exercised: the phone, native SQLite, production data.
   - When CI is green, post one comment per issue saying what was built.
10. **Findings.** A defect found and not fixed becomes a new issue in the same session.

Real examples are on #4147 (stored-plan batch), #4145 (migration plus delete) and #4148 (security).

### Fix rounds

When a review asks for changes, post the review as one comment and the fix brief as a second, both
on the PR. Then start a **new** builder on the **same branch**:

> Work on the existing branch: fetch, check out, merge `origin/main` with a merge commit; never
> rebase, never force-push.

Each item gets one commit and a test that fails before it.

---

## 4. Reviewing

**Every builder PR gets an independent review by an agent that did not build it,** briefed with the
code and the spec, not with the builder's conclusion. A reviewer handed "check that X works" tends to
confirm X; one handed the issue and the diff finds what X missed.

| Kind of change | Review |
|---|---|
| Surface only (screens, copy, layout) | One round. The Orchestrator may check a small fix round itself. |
| Engine, anything that moves a number a person trains, AI inputs | Two rounds. Round 1 is often two reviewers in parallel with different angles: "the numbers" and "locks and races". |
| Security, auth, secrets, delete work, migrations | Two rounds, and the second is always independent. |
| Tests, CI, docs only | The Orchestrator may review it alone. |

**The reviewer brief** names:
- the PR, its head sha and its branch;
- a separate worktree to work in (`git worktree add --detach <path> <sha>`), never the shared
  checkout;
- its own local database (never `trainingai_dev`), and the model key blank;
- what to read: `CLAUDE.md`, the builder brief's comment id, the issues and the PR body;
- **numbered checks, each asking for evidence**: a `file:line`, a test it ran, a probe it wrote, a
  command's output.

The report must include:
- a verdict: merge, or fix first;
- findings ranked most severe first, each with `file:line`, the failure scenario and a suggested fix;
- defects kept apart from nits;
- what it could not verify.

Write the report to a file, and post a summary on the PR.

**What reviews caught in 2026, so a reviewer looks for these by default:**
- **A partial fix that "Closes" the issue.** In #4175, the generated record was written only for
  plans made without a range.
- **A guard rule with a false negative.** In #4172, a template literal hid `err` from the
  printed-errors rule. 15 sites were still bare while the PR claimed 0.
- **A test that passes without testing the real path.** In #4164, a helper was called only by its
  own test, never by the screen.
- **A hard-coded date in a test that starts failing when the calendar passes it.** This turned
  `main` red on 28 Nov (#4174).
- **An "unrelated, fails on main too" claim.** Check it by running the test on `main` yourself.
- **Doc claims stronger than the code.** In #4175, the lock-order doc said "always ends consumed",
  and a reviewer reproduced a case where it did not.

**Hard limits for a reviewer** (put them in every review brief):
- Start any server or build with a clean environment: `env -i PATH="$PATH" HOME="$HOME"` plus only what
  it needs. The machine may hold real keys, and the app uses them when it starts.
- Never run `mobile/scripts/web-screens.mjs`: it starts `pnpm dev` when nothing listens on port 3000.
- Leave `claude-ro-readonly-role.test.ts` out while anything else uses that Postgres. It drops and
  recreates a role every database there shares. A plain `pnpm test` with a database runs it, and so does
  `release-test.sh`, so run those alone.
- Never run `git config` or `git stash` in a worktree: both change the shared repository.
- Run each new test on `main` too, in a second worktree, and say which failed there. A new test that
  passes without the change proves nothing.
- At most five nits, kept apart from the faults.

---

## 5. Merging

- **Squash only.** Pass the full 40-character head sha as the expected head; a short sha is refused.
- **Only on green CI.** Five checks are required (Lint, Tests, Build, Migration Check, Custom Rules).
  Read the whole check list; skipped checks are fine.
- **Never merge a PR we did not author.** Review, comment or approve; the author or the owner merges.
  In 2026 that meant #3399, #3409, #3915 and #3995.
- **The squash message** says why, reads like a human engineer's, ends with the `Closes #N` lines,
  and carries no AI attribution.
- After the merge:
  - remove `in progress`;
  - close the empty milestone;
  - record what closed in the running log (section 11);
  - add the release-notes line (section 7).

**If `main` turns red without a code change,** suspect a date or time in a test first (#4174). Fix
the test with a pinned clock, in its own small PR, and merge it before anything else. Every open PR
then needs a re-run: update its branch from `main` with a merge, not a rebase.

---

## 6. The owner

- **Questions are issues.** Use `type: question` with the brief written in: recommendation first,
  why it wins a year out, the alternatives and what each is better at, the reversal cost, plain
  English, under a minute to read. **Anything about how a screen looks comes with a mockup of every
  option** at the real 384 px dark viewport. Mention the question in chat so the owner knows it
  exists.
- **Standing steers, 2026:**
  - "Go with your picks, but save the alternatives in case we want to revert." The Orchestrator
    decides structural calls, writes down why and the alternative, and moves on.
  - Delegate to lower-cost models with good instructions.
  - Fewer decisions at once.
  - The web app gets no new work: TrainingAi Preview (`mobile/`) is the target.
- **Always confirm-first, every time:**
  - anything that deletes data;
  - anything touching auth, sessions, secrets or money;
  - scoring calibration;
  - a release ("approve");
  - re-pairing the ring or moving off the Oura Cloud API;
  - anything in Railway (agents never change Railway; the owner does).
- **Test writes to the owner's account** are allowed only under the six-point rule on #2354 (25 Nov):
  only what the card names, plainly a test row, removed in the same sitting; never real data.
- **A permission refusal is an answer.** Do not work around it. Say what was refused and what it
  blocks.
- **"Stop all changes"** means: interrupt the running builders, disable the scheduled check-ins and
  grooming (disable, not delete), stop the watchers, and say exactly what was left mid-flight and on
  which branch. Resume only on the owner's word.

---

## 7. Releases

Production changes only through a release: a `v*` tag deployed by
[`.github/workflows/release.yml`](../../.github/workflows/release.yml). A merge deploys nothing. The
owner's manual ([`../owner-manual.md`](../owner-manual.md)) covers the owner's side and the recovery
steps.

**Preparing a candidate:**
1. Keep a running list of user-visible changes as PRs merge. In 2026 that list was a scratch file;
   keep it in the release issue instead, so it survives.
2. Run the production reads (section 8) and file anything new.
3. Merge one PR that bumps `package.json` (minor; patch for a hotfix) and adds one
   `packages/shared/src/changelog.ts` entry in plain words.
4. Run the release test on the candidate commit: the Implementer's release-test mode, or the
   checklist in [`prompts/release-test.md`](prompts/release-test.md).
5. Open a release issue titled `chore: Release X.Y.Z`. It names:
   - the candidate sha and tree;
   - every PR it carries;
   - **⚠ needs your eyes**: each migration and whether it drops anything, plus auth and secrets;
   - device checks owed;
   - known risks;
   - the rollback target (the previous tag).
6. Give the owner the summary and wait for "approve". **Between the candidate and the run, merge
   nothing that changes `.github/workflows/`,** or release `main`'s head instead. The release's
   Verify step refuses a commit whose workflow files differ from `main`'s.

**On "approve":**
1. Take a database snapshot first if a migration ships.
2. Run the Release workflow on `main` with inputs `version=X.Y.Z` and `sha=<candidate>`. It verifies,
   backs up, deploys, confirms the version, tags, and attaches the APK.
3. **After the deploy, check:**
   - `GET https://trainingai-production.up.railway.app/api/status` reads the new version;
   - the tag and the release page exist;
   - each migration is applied (its column is visible in `claude_ro`);
   - `ai_call_log` shows no new failures: `ok = false`. That form works before and after migration
     `202612101635_ai_call_log_outcome` (#4474), and it also catches a failure the previous release's
     code logged during the deploy, which leaves `outcome` at its default. Count the calls the person
     left too (#4466; `ok = true`, usually with no token counts): from the release that carries that
     migration they are rows with `outcome = 'stopped'` OR a section ending `-stopped` (the second
     form is written by the previous release during the deploy or after a rollback), as one count;
     before it, only the `-stopped` form exists and the `outcome` column does not. A jump in them with
     the Coach is a sign people are giving up on a reply, which an outage can cause. The admin
     AI-usage screen shows the stopped count beside the totals;
   - `error_events` is clean for 30 minutes.
4. Log the release on #3226, close the release issue, and pass on any owner step. For example, after
   #4182 ships, the owner removes `HEALTH_CONNECT_INGEST_SECRET` in Railway.

**Rehearse when several pull requests wait behind a release.** Merge them locally, in the planned order,
onto the release commit, run the full release test on the result and note its tree hash
(`git rev-parse HEAD^{tree}`). If `main` has the same tree hash after the real merges, the next release
needs only the version change checked.

**Rollback:** run the Release workflow with `rollback_to=v<previous>`. A failed migration means a
failed release: the code depends on the column.

---

## 8. Production reads

There is one read-only endpoint: `POST /api/admin/db-query`, with body `{"sql": "..."}` and header
`Authorization: Bearer $CLAUDE_DB_QUERY_SECRET`. The secret is the owner's to issue; it lives in the
Orchestrator's environment and is never printed. It queries the **`claude_ro` views only**.
- Every view is **row-scoped to the owner**, so a zero means none of the owner's, never nobody's.
  The one exception is `error_event_counts`, below.
- `error_events` prunes at 30 days.
- `public.*` tables are refused.

The same value is the `CLAUDE_DB_QUERY_SECRET` variable on Railway's app service. The owner replaces it
there after the hand-over and gives the new one to whoever reads production next, through a password
manager. Without it, the owner sees the same two lists under More → Admin → Errors and Feedback.

The helper is `scripts/orchestrator/prod-read.sh "<SELECT …>"`. Leave a few seconds between
queries. The traps are in [`../session-start-reads.md`](../session-start-reads.md).

**Read `error_event_counts` beside `error_events`** (#5232). It counts every account's faults,
including those with no person, by hour, source, method, path and `whose` (`owner`, `other`, `none`).
The last six hours:

```
scripts/orchestrator/prod-read.sh "SELECT whose, source, method, path, sum(faults) AS faults, max(hour) AS latest_hour FROM claude_ro.error_event_counts WHERE hour >= date_trunc('hour', now() - interval '6 hours') GROUP BY 1,2,3,4 ORDER BY faults DESC LIMIT 30"
```

**What the reads were used for:**
- The **count of stored rows a new rule would refuse** (#4132: 0 of 23 sessions).
- The **number of past days a scoring change moves**.
- The **phone's app build** (`claude_ro.app_load_metrics.build_id`), to tell whether a crash report
  predates its fix. On 26 Nov the owner's phone was on a build from before the Treadmill fix.
- **Whether a migration landed**: its column appears in `claude_ro`.

Public repo rule: post counts only on GitHub, never health values or personal details.

---

## 9. Grooming, weekly

Daily until 30 December 2026, weekly since: the list was down to about a hundred issues, each with a
milestone.

The duty is in the contract. The working version:
1. **Scope.** Every open issue created or updated since the last pass, plus a rotating slice of the
   ~40 oldest untouched issues.
2. **Read-only helpers propose; only the Orchestrator applies.** Their brief tells them never to
   check out branches in a shared checkout: read `origin/main` with `git show` and `git grep`. For
   each issue they propose exactly one action (DONE, SUPERSEDED, STALE, FOLD, LATER, UNBLOCK, READY
   or KEEP) with evidence: a merged PR, a `file:line`, the blocker's state.
3. **Verify before applying.** Re-read the evidence, then comment on every issue touched with the
   reason.
   - `later` is never put on a bug or on an owner-signed decision.
   - An issue that only asks for web-app changes is STALE (the web app is frozen).
4. **Batch the newly ready issues**, set priorities, and close empty milestones.
5. **Report in one line:** open count before and after, closed, folded, parked, unblocked, newly
   batched, and the top three P1 batches.

---

## 10. What went wrong, and the rule it left

| What happened | The rule now |
|---|---|
| Builders and reviewers hit a usage limit and died with nothing pushed | Push each commit as soon as its test passes. Restart a dead builder as a new session on the same branch. |
| A direct message to a running cloud session was refused | Talk through GitHub: a comment on the issue or PR, and a new session that reads it. |
| Two sessions pushed to one branch at once | Harmless when they merge rather than force-push. Check the log before reviewing, and review the head as a whole. |
| The container restarted and killed background watchers | Watchers are disposable: re-create them. Anything that matters is already on GitHub. |
| `main` went red on a date-dependent test (#4174) | Tests pin the clock, and fixtures sit inside the pinned window. A date in a fixture is checked against "what happens after that date". |
| A PR claimed "0 left" from its own rule's count, and the rule was wrong (#4172) | Re-run the rule against a planted case before believing its count. |
| An owner's A-or-B question waited for days although the owner had said "go with your picks" (#4100) | Decide, record the alternative, and build. Ask only for genuine product preference, data destruction, money, auth or scoring. |
| A crash "fixed" was still reported from the phone | Check the phone's build against the fix's commit before treating it as a regression. |
| A builder retired code the brief said to keep, or changed a file it was told to leave | Name what must stay in the brief ("Keep `WEBHOOK_USER_ID`"), and grep it in review. |

---

## 11. State, logs and tools

**State is on GitHub:**
- issues with their labels;
- batch milestones;
- PRs and their comments;
- release issues and #3226 (the release log);
- #2354, the Implementer inbox.

Nothing that matters lives only in a session.

**The running log.** In 2026 the Orchestrator kept a timestamped log of every builder started, review
verdict and merge in its scratch space. That worked within one session and was lost with it. The next
Orchestrator should keep it as a pinned issue, "Orchestrator log", one comment per day. Or rely on
the issue and PR comments alone, which already hold every outcome.

**Scheduled work.** Two kinds ran:
- a grooming prompt, daily and then weekly;
- check-ins one to six hours apart: `scripts/orchestrator/check-in.sh` is what they ran.

With another tool, any scheduler that can start the agent with a stored prompt works. The grooming
prompt's text is section 9.

**Helper scripts** (`scripts/orchestrator/`; each needs only `gh`, `bash` and `python3`):

| Script | What it does |
|---|---|
| `post.py issue "<title>" "<label>,<label>" <file.md>` | Opens an issue from a markdown file |
| `post.py comment <n> <file.md>` | Comments on issue or PR `<n>` from a markdown file |
| `wait-pr.sh <pr>:<old-sha>` (also `NEWABOVE=<n>`) | Waits until the PR's head moves off `<old-sha>` and its checks finish, or a new PR above `<n>` finishes its checks. Prints READY plus any check that is not green. |
| `wait-green.sh <pr>…` | Waits until one of the PRs is green on its current head, stable for two polls |
| `premerge.sh <pr>` | Run before every merge. Prints the head sha and every issue the merge would close, and stops on a stray "fixes #N" |
| `check-in.sh [<since>]` | One look at what changed and what broke: `main`, issues, phone results, scheduled runs, server faults, AI calls, in-app reports |
| `release-test.sh <sha>` | The release test without a phone, on exactly that commit. About 15 minutes |
| `shift-clock.mjs` | Moves the clock forward while tests run, to find tests that will break later ([`../HANDOVER.md`](../HANDOVER.md#finding-tests-that-will-break-later)) |
| `prod-read.sh "<SELECT …>"` | One read-only production query, printed as TSV. Needs `CLAUDE_DB_QUERY_SECRET` in the environment. |

`post.py` appends an attribution footer to GitHub comments, as this project's comment convention
asked in 2026. Change `FOOTER` if the next tool has its own convention. Commits and PR bodies never
carry one.

**Access the next Orchestrator needs:**
- GitHub write access to the repository: issues, PRs, milestones, Actions `workflow_dispatch` for
  Release;
- `CLAUDE_DB_QUERY_SECRET` for production reads;
- a place to run builders with a repository checkout, Node 22, `pnpm` and a local Postgres
  ([`../local-dev-database.md`](../local-dev-database.md));
- no Railway access: that stays with the owner.

---

## 12. First day for a new Orchestrator

1. Read [`../HANDOVER.md`](../HANDOVER.md), `CLAUDE.md`, [`README.md`](README.md) and this file.
2. Read #5360 (all the open work, in order), the newest comments on #5326 (the phone list), #3226 (the release log) and
   any open `chore: Release` issue.
3. List the open PRs. For each, record whose it is, what CI says, and whether it has had its review
   rounds.
4. List the open `Batch:` milestones by priority; `node scripts/queue.js` shows the queue.
5. List the open `type: question` issues labelled `needs: owner`. Those are the owner's.
6. Check production (section 8) and the newest `error_events`.
7. Tell the owner, in chat and on #5360, who you are, what you found, and what you will do
   first.
