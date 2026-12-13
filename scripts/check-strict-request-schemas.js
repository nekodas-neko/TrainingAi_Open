#!/usr/bin/env node
// Q-464 — a request schema that is not `.strict()` silently DROPS an unknown key, so a mistyped or
// renamed field becomes a successful write of the wrong thing rather than a 400 at the boundary.
//
// Measured 2026-08-18 on `POST /api/body-metadata`: `{"date":"2026-08-10","weightKg":81}` answered
// `200 {"success":true}` and wrote the weight on **today**, because the contract's key is
// `localDate` and `date` was dropped. Same for `"3026-08-18"` and `"not-a-date"`.
//
// It is not hypothetical. The Water widget's web fallback posts `{localDate, waterIntake}` to that
// route, `waterIntake` is in no schema, and the value is silently discarded — verified live, the
// row's `water_ml` stays NULL behind a `200 {"success":true}` (Q-319).
//
// Prose would not hold this: the same file already documents the `ai-chat` `localDate` regex that
// rejected every real request for a full release. So this is a ratchet, the same shape as
// check-hex-literals and check-cache-ttl-divergence — each file that has non-strict request schemas
// today is recorded at its count and may only shrink; a file NOT listed must have zero.
//
// EXEMPTIONS ARE NOT BLANKET. Two classes genuinely must stay permissive, and both are listed with
// their reason rather than silently skipped:
//
//   * Schemas parsed by `pushMutations` — outbox payloads are written to local SQLite by whatever
//     bundle was current when the user acted, and sit there until the device next syncs. Tightening
//     one can reject a mutation queued by an older bundle, which dead-letters real data. The backlog
//     entry flagged this for `sync/push`; it applies to EVERY schema the push path parses, which is
//     a wider set than the entry named.
//   * Routes with an external client — the retired `health-connect/ingest` was fed by the owner's Tasker profile,
//     whose exact payload is not in this repo and cannot be checked from here. `scale-ble/samples`
//     is the same shape for a different reason: its client is the APK's Kotlin service, and the APK
//     does NOT update with a Railway deploy, so an old build can send a field a new schema does not
//     name — the outbox hazard again, wearing native clothes.
//   * Schemas whose client is a third-party SDK's wire format. **Measured 2026-08-23**, not guessed:
//     `/api/coach` is driven by `@ai-sdk/react`'s `DefaultChatTransport`, which posts
//     `{ id, messages, trigger, messageId }` (`node_modules/ai/dist/index.mjs` — the `body` it
//     builds when `prepareSendMessagesRequest` is not supplied). The route's schema names only
//     `messages`, so `.strict()` there would **400 every coach message**. Read the installed SDK's
//     source before tightening any route it drives; the wire format is not in our repo and changes
//     with the dependency.
//   * `generateObject`/`generateText` RESPONSE schemas, which this checker cannot tell apart from
//     request schemas — `builder-chat` has four `z.object`s and only one is a request. Strictness
//     there governs the model's output, not a client's input, and is a different decision. Check
//     what a schema is FOR before counting it as a conversion candidate.
//
//   * A schema fed an object the ROUTE builds, key by key, rather than the parsed request body.
//     `admin/ai-usage` reads three named `searchParams` into a literal — an unknown query key
//     cannot reach the schema, so `.strict()` there guards nothing today. It is still worth adding
//     (it costs nothing and it catches the day someone replaces the literal with a spread of
//     `Object.fromEntries(searchParams)`), but it needs **no client verification**, which is the
//     expensive half of the sweep. Recognise this shape before budgeting time for one.
//
// **The sweep is per-schema client verification, and there is no shortcut.** Four were converted on
// 2026-08-23 (89 → 85), each after reading the one client that posts to it and confirming the keys
// match: `admin/timing-baseline`, `ai/health-insight`, `running-plan`, `running-plan/override`.
// Four more on 2026-08-24 (79 → 75), the `ai-periodization` group. One of them is worth carrying
// forward: `session/[sessionId]/prescribe` is called with NO BODY by three of its four clients, which
// reads as a reason not to tighten it and is not one — the route does `(read.ok ? read.body : null)
// ?? {}` and `{}` satisfies an all-optional schema, strict or not. **Verify by the error MESSAGE, not
// the status:** every probe on these routes returns 400, and half of those are the handler working
// (`Baseline not complete`, `No prescription`) rather than the schema rejecting.
//
// Six more on the same day (85 → 79), all under `app/api/admin/`: `activity-types`, `ai-usage`,
// `exercises`, `fix-exercise-units`, `generate-exercise-media`, `mirror-dataset-gifs`. Two of those
// deserve a note, because both are the shape that would have broken under a codemod: the
// `activity-types` and `exercises` PATCH handlers destructure `id` out of the body **before**
// parsing (`const { id, ...rest }`), while their clients post `{id, ...data}` — so the schema never
// sees `id` and strict is safe, which is only knowable by reading the handler, not the schema. The
// general argument that in-repo JS clients ship with the server (the APK is a WebView loading
// Railway, so JS and server always deploy together) is TRUE and still not sufficient — it says a
// mismatch is a bug, not that there is no mismatch, and a silent 400 on a rarely-exercised route is
// exactly the kind of bug a codemod would introduce and no test would catch.
//
// Eight more, 2026-08-24 (75 → 67): `workout-sessions`, `fitness-tests` (both single-field DELETE
// bodies with no in-repo client found — safe regardless), `exercise-gif`/`nutrition/barcode` (both
// GET routes whose schema validates an object the route BUILDS from `searchParams`, the "no client
// verification needed" exemption class), `nutrition/meal-types` POST, `user/goals` PATCH and
// `user/profile` PATCH (each read against its one real client, fields match exactly). One trap
// caught before it shipped: `push/subscribe`'s real client body is a browser `PushSubscriptionJSON`
// (`lib/push-client.ts`'s `sub.toJSON()` — both deleted by Q-285; kept here because the TRAP
// generalises to any schema written from the field names a caller seems to send), which always
// carries `expirationTime` alongside
// `endpoint`/`keys` — the schema named only two of the three keys, so `.strict()` as originally
// written would have 400'd every real subscribe. Fixed by adding the missing field, not by skipping
// the conversion.
//
// ── THE SWEEP IS COMPLETE, 2026-08-24 (40 → 37). ──────────────────────────────────────────────
// Three more converted — `coach/apply` and `coach/threads` (each read against its real clients:
// number-dial, change-preview and confirm-content all post `{patch, acceptedChangeIds}`;
// coach-content posts `{threadId, messages:[{role,parts}]}`) and `coach/options` (the
// route-builds-the-object class — it reads two named `searchParams` into a literal).
//
// **Every one of the 36 that remain is in an exemption class above or is not a request schema.**
// Categorised and verified rather than assumed:
//   * 16 outbox / `pushMutations` — the 8 shared `validation/*` files (activity-log 6, day-checkin
//     2, fitness-test 1, food-item 1, mood-log 1, oura-summary 2, prescribed-run 1, session-rpe 1)
//     plus `sync/push`. Tightening any of these can dead-letter a mutation queued by an older APK.
//   * 7 external / native client — `oura-ble/{accel-chunks,live-steps,samples}`
//     (4), `scale-ble/samples`, `hr-ingest` (its Kotlin clients are `PolarStrapService.kt` and
//     `ScaleBleService.kt`) (the Tasker `health-connect-ingest` schema is retired). The APK does not update with a
//     Railway deploy, so an old build can send a field a new schema does not name.
//   * 1 third-party SDK wire format — `coach` (`DefaultChatTransport`).
//   * 9 `generateObject` RESPONSE schemas — builder-chat 1, exercises/generate 1,
//     generate-program 1 (11 until #3750 moved the shape those two share into
//     `packages/shared/src/workout/model-program.ts`), meal-plans/generate 2, meal-plans/generate/meal 2, nutrition/scan 2
//     (nutrition-goals/recommend left with its model call, #3286). These constrain the model's
//     output, not a client's input.
//
// So the remaining count is a floor, not a debt. **The ratchet stays** — it is the mechanism that
// keeps a NEW non-strict request schema out, which is what Q-464 was actually for.
//
// #4060: the six `generateObject` RESPONSE schemas above moved out of their route files into
// `packages/shared/src/{workout,nutrition}/model-output-schemas.ts` (outside ROOTS: model output, never
// a request) so the Gemini schema check can import them; those six routes reached zero and their rows
// are gone.
//
// Reproduce the count: node scripts/check-strict-request-schemas.js --print
'use strict';
const fs = require('fs');
const path = require('path');
const { toPosix } = require('./lib/repo-path');
const { resolveBaseRef, countsAtBase, verdict } = require('./lib/base-ref');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');
const { countInertStrict } = require('./lib/inert-strict');

const ROOTS = ['app/api', 'packages/shared/src/validation'];

// Baseline recorded 2026-08-18 — 89 non-strict request schemas across 63 files. Shrink-only.
// A file that reaches zero should have its row deleted, so it is held to zero from then on.
const BASELINE = {
  // 89 → 67 → 40, 2026-08-24 (Q-464 batch 4): 16 files reached zero and were deleted below;
  // builder-chat, exercises/generate, generate-program and meal-plans/generate{,/meal} lowered to
  // their response-schema-only remainder. Two traps caught before shipping: workout-review/apply's
  // client sends an unread `confidence` (added to the schema, not exempted); builder-review.tsx
  // mints a `clientId` on every exercise in its live program state and sends it wholesale to
  // builder-chat (added to `GeneratedExerciseSchema` in generated-program.ts for the same reason).
  // #3750: the exercise-and-session RESPONSE shape both program routes ask the model for moved to
  // `packages/shared/src/workout/model-program.ts` (outside ROOTS: it is model output, never a
  // request), so builder-chat and generate-program each drop from 2 to 1.
  // #4648: a read-only GET whose only parameter is `days`. A cache-busting or tracing key a client adds
  // must not turn a read into a 400, and nothing from the query is written anywhere.
  'app/api/behaviour-days/route.ts': 1,
  'app/api/coach/route.ts': 1,
  'app/api/hr-ingest/route.ts': 1,
  // BF-11b split the single-meal fields out into `CandidateSchema` so the route can return one
  // entry per meal. Both here are `generateObject` RESPONSE schemas — the model's output, not a
  // client's input — which is the exemption class this file's header describes. The third, the
  // ingredient, moved to the shared `ModelIngredientSchema` (#3749). The route parses no request schema at all; it reads `body.text`,
  // `body.url` and `body.image` by hand with explicit type and size guards.
  // #2895 review, item 6: Oura's verification GET. Oura is the client and its query is not ours to
  // fix; a parameter it adds later would 400 every subscription's verification, so the schema
  // ignores unknown keys. The constant-time token compare is the check that matters.
  'app/api/oura/webhook/route.ts': 1,
  'app/api/oura-ble/accel-chunks/route.ts': 1,
  'app/api/oura-ble/live-steps/route.ts': 2,
  'app/api/oura-ble/samples/route.ts': 1,
  'app/api/scale-ble/samples/route.ts': 1,
  'app/api/sync/push/route.ts': 1,
  'packages/shared/src/validation/activity-log.ts': 6,
  'packages/shared/src/validation/day-checkin.ts': 2,
  'packages/shared/src/validation/fitness-test.ts': 1,
  'packages/shared/src/validation/food-item.ts': 1,
  'packages/shared/src/validation/mood-log.ts': 1,
  'packages/shared/src/validation/oura-summary.ts': 2,
  'packages/shared/src/validation/prescribed-run.ts': 1,
  'packages/shared/src/validation/session-rpe.ts': 1,
};

function countNonStrict(src) {
  let n = 0, i = 0;
  while ((i = src.indexOf('z.object(', i)) !== -1) {
    let depth = 0, j = i + 'z.object'.length;
    for (; j < src.length; j++) {
      const c = src[j];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) { j++; break } }
    }
    // `.strict()` may be separated by whitespace or a newline from the closing paren.
    if (!/^\s*\.\s*strict\s*\(/.test(src.slice(j, j + 40))) n++;
    i = j;
  }
  return n;
}

// LA-88 — `.strict()` that has nothing to act on, reported as a THIRD STATE beside pass and fail.
//
// This checker asks whether a schema carries `.strict()`. It cannot see whether the strictness has
// anything to reject: **a route that hands its schema an object it built itself, key by key, has
// already discarded every unknown key before validation runs.** `admin/ai-usage` is the reference —
// `?unknown=1` answers 200, confirmed by test, and the checker still reports the file clean.
//
// The exemption is documented at length in this file's header and that is exactly the problem: the
// REPORT does not say it. A clean run reads as full coverage, so the next person to add a second
// param will believe the typo guard is already in place. That is the shape #1019 fixed for
// `check-admin-guard-catch.js`, whose regex matched 0 of 2 real defects while 12 live sites carried
// them — a check blind to its own class is worse than no check, because it is believed.
//
// **Not a failure, and deliberately so.** For a GET whose only input is one named param, dropping
// the rest is arguably right and 400-ing on a cache-buster would be worse. These are five routes,
// not five bugs. The same posture as `check-cache-ttl-divergence.js`, which prints how many
// helper-built keys it could not resolve so a clean run is never mistaken for full coverage.
//
// The tell is structural: a spread (`{ ...body, id }`) means real request keys reach the schema, so
// strictness fires — `running-plan/runs/[id]` is the one site here that does. An all-literal object
// means it cannot.
function walk(dir, hit) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (isSkippedFixtureDir(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, hit);
    else if (p.endsWith('.ts') && !p.includes('__tests__')) {
      const src = stripComments(fs.readFileSync(p, 'utf8'));
      // The KEY, not the read — `BASELINE` is hand-written with forward slashes, and on Windows
      // `path.join` yields `app\api\…`, so an un-normalised key finds no allowance and every
      // baselined file reports as a new violation.
      const key = toPosix(p);
      const n = countNonStrict(src);
      if (n > 0) hit[key] = n;
      const inert = countInertStrict(src);
      if (inert > 0) INERT[key] = inert;
    }
  }
}

const found = {};
const INERT = {};
for (const r of ROOTS) if (fs.existsSync(r)) walk(r, found);

if (process.argv.includes('--print')) {
  console.log(JSON.stringify(found, null, 2));
  process.exit(0);
}

const baseRef = resolveBaseRef();
const failures = [];
const inherited = [];
// One read of the base for every file, not one git process per file (#2081).
// Comments stripped first, as the working-tree scan does (#2557): a base count that kept them could
// read higher than the branch's and pass a real addition as inherited.
const baseCounts = countsAtBase(baseRef, Object.keys(found), (c) => countNonStrict(stripComments(c)));
for (const [file, n] of Object.entries(found)) {
  const limit = BASELINE[file];
  // LA-16 / Q-424: whether THIS BRANCH added one, not whether the file is over. `countNonStrict` is
  // already a pure per-file counter, so the base is that same function over the base's copy.
  // `atBase` is held rather than inlined so a failure can REPORT it. This check has failed
  // intermittently on one file six times; `verdict` turns three different base readings — absent,
  // zero, and a real number — into one word, and only the absent case warns, so five of those six
  // occurrences left nothing behind that could tell them apart.
  const atBase = baseCounts.get(file);
  const v = verdict({ count: n, limit: limit ?? 0, atBase });
  const seen = `(base ${baseRef ?? 'unresolved'}: ${atBase === null ? 'file absent' : `${atBase} non-strict`})`;
  if (v === 'inherited') {
    inherited.push(`${file}: ${n} non-strict request schema(s) against a baseline of ${limit ?? 0}, but the base branch is already there.`);
  } else if (limit === undefined) {
    failures.push(
      `${file} has ${n} non-strict request schema(s) and is not in the baseline. ${seen}\n` +
      `      Add .strict() so an unknown key is a 400 instead of a silent drop — or, if this schema\n` +
      `      parses outbox payloads or an external client's body, add a row here WITH the reason.`);
  } else if (n > limit) {
    failures.push(
      `${file} has ${n} non-strict request schema(s), over its baseline of ${limit}. ${seen}\n` +
      `      Add .strict() to the new one, or raise this file's number here in the same PR.`);
  }
}
for (const file of Object.keys(BASELINE)) {
  if (found[file] === undefined) {
    failures.push(`${file} is in the baseline but now has none — delete its row so it stays at zero.`);
  } else if (found[file] < BASELINE[file]) {
    failures.push(
      `${file} is down to ${found[file]} from ${BASELINE[file]} — lower its number here so the\n` +
      `      improvement is locked in.`);
  }
}

// Reported whether or not the run fails, and never as a failure (Q-424).
if (inherited.length) {
  console.log('check-strict-request-schemas: inherited from the base branch, not caused here:');
  inherited.forEach((f) => console.log('  • ' + f));
}

if (failures.length) {
  console.error('Strict-request-schema check failed:\n');
  for (const f of failures) console.error('  \u2022 ' + f + '\n');
  process.exit(1);
}
const total = Object.values(found).reduce((a, b) => a + b, 0);
console.log(`check-strict-request-schemas: OK \u2014 ${total} non-strict across ${Object.keys(found).length} files (baseline held)`);

// LA-88 — printed on a PASSING run, because the point is that a pass is not full coverage.
const inertTotal = Object.values(INERT).reduce((a, b) => a + b, 0);
if (inertTotal > 0) {
  console.log(
    `check-strict-request-schemas: note \u2014 ${inertTotal} \`.strict()\` schema(s) across ` +
    `${Object.keys(INERT).length} file(s) are parsed against an object the route BUILDS, so the ` +
    `strictness cannot fire. Not a failure; see this file's header. The guard becomes real the day ` +
    `the literal is replaced by a spread of the request.`);
  for (const f of Object.keys(INERT).sort()) console.log(`    ${f}${INERT[f] > 1 ? ` (${INERT[f]})` : ''}`);
}
