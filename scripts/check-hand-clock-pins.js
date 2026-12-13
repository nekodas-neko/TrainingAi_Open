#!/usr/bin/env node
// A test that pins "today" at a day-and-zone midday by hand, instead of calling
// `holdClockAtMiddayOf(day, tz)` (lib/__tests__/helpers/hold-clock.ts).
//
// Why (#4549): the same Date-only midday pin had been copied into more than forty test files, each
// a little different, and a copy that drifts (another hour, a missing `afterAll`, the wrong zone) is
// a test that fails once a year, across a New Year or a local midnight. One helper means one pin.
//
// What is flagged: a `vi.useFakeTimers({ ... })` call that fakes ONLY `Date` (`toFake: ['Date']`)
// and is pinned at a midday, in either of two shapes: it sets a `now:`, or it sets none and a
// `vi.setSystemTime(...)` in the same file follows. In both the instant (or the `const` it names, one
// hop, in the same file) is built from a midday: `T12:00`, or `12 * 3_600_000`. Not flagged: a call
// that fakes more than `Date`, a pin at another hour or from `Date.now()`, a `vi.setSystemTime(...)`
// in a test body with no Date-only fake beside it, the helper file itself, and anything inside a
// comment or a string.
//
// A variant that cannot use the helper (a per-test pin, say) is listed in ALLOWED with the reason,
// on one line. An entry whose file no longer has a hand pin fails the run,
// so the list only ever shrinks.
//
// `--root <dir>` points the scan elsewhere, for the test that builds a tree of fixtures.
'use strict';
const fs = require('fs');
const path = require('path');
const { readFilesUtf8, runMain } = require('./lib/read-sources');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const DIRS = ['app', 'lib', 'packages', 'mobile'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build']);
const HELPER = 'lib/__tests__/helpers/hold-clock.ts';

const DATE_ONLY = /toFake\s*:\s*\[\s*(['"])Date\1\s*\]/;
const MIDDAY = /T12:00|\b12\s*\*\s*3_?600_?000\b/;

// Files with a hand pin the helper cannot replace as it stands. One reason each, one line.
const PER_TEST_HOOK = 'the pin is a beforeEach/afterEach pair (a per-test pin), not the once-per-file beforeAll the helper registers';
const PER_TEST_FAKE = 'the Date-only fake is set in a beforeEach (or inside a test or a function the tests call), not the once-per-file beforeAll the helper registers';
const ALLOWED = {
  'app/api/__tests__/local-day-windows-sleep-workout.test.ts': PER_TEST_FAKE,
  'lib/ai-chat/__tests__/trend-series-read-failures-4445.test.ts': PER_TEST_FAKE,
  'lib/health/__tests__/walking-plan-service-3779.test.ts': PER_TEST_FAKE,
  'packages/shared/src/ai-periodization/__tests__/ai-plan-identity-3900.test.ts': 'the clock is set to the same instant again inside several tests as well as in the beforeAll, so a hook that only holds it once is not the same pin',
  'packages/shared/src/ai-periodization/__tests__/deload-exit-3876.test.ts': PER_TEST_FAKE,
  'packages/shared/src/ai-periodization/__tests__/effort-note-model-deload-4124.test.ts': PER_TEST_FAKE,
  'packages/shared/src/ai-periodization/__tests__/model-written-deload-full-4087.test.ts': PER_TEST_FAKE,
  'packages/shared/src/ai-periodization/__tests__/plan-applies-by-itself-3900.test.ts': PER_TEST_FAKE,
  'packages/shared/src/ai-periodization/__tests__/program-phase-3766.test.ts': PER_TEST_FAKE,
  'lib/health/__tests__/readiness-older-sleep-4548.test.ts': PER_TEST_HOOK,
  'lib/health/__tests__/rescore-nights-lost-switch-day-4548.test.ts': PER_TEST_HOOK,
  'packages/shared/src/health/__tests__/activity-day-load-degraded-4548.test.ts': PER_TEST_HOOK,
  'lib/home/__tests__/rest-day-write.test.ts': 'the day is worked out from the real clock inside the hook, then pinned; there is no fixed day to hand the helper',
};

/** Indexes (in `code`) of every `useFakeTimers(` that is real code, not inside a string. */
function callSites(code) {
  const out = [];
  let quote = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote || (c === '\n' && quote !== '`')) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (code.startsWith('useFakeTimers(', i)) out.push(i + 'useFakeTimers'.length);
  }
  return out;
}

/** The text between the parenthesis at `open` and its match. */
function balanced(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')' && --depth === 0) return code.slice(open + 1, i);
  }
  return code.slice(open + 1);
}

/** The text of `now: <expr>` inside a call's arguments. */
function nowExpr(args) {
  const m = /\bnow\s*:/.exec(args);
  if (!m) return null;
  let depth = 0;
  const from = m.index + m[0].length;
  for (let i = from; i < args.length; i++) {
    const c = args[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) return args.slice(from, i);
    if (depth < 0) return args.slice(from, i);
  }
  return args.slice(from);
}

/** The hits in one file: `[{ line, text }]`. */
function findHits(raw) {
  if (!raw.includes('useFakeTimers')) return [];
  const code = stripComments(raw);
  const hits = [];
  for (const open of callSites(code)) {
    const args = balanced(code, open);
    if (!DATE_ONLY.test(args)) continue;
    // Either `now: <expr>` in the call, or, with no `now:`, the argument of the `setSystemTime(`
    // that follows it in the file (`vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(<expr>)`).
    let expr = nowExpr(args);
    if (expr === null) {
      // Only a `setSystemTime(` that is the very next statement: a pin that moves the clock later,
      // in a test body, is a different thing (a per-test pin) and is not this rule's business.
      const after = code.slice(open + 1 + args.length + 1);
      const next = /^\s*;?\s*(?:vi\.)?setSystemTime\s*\(/.exec(after);
      if (!next) continue;
      expr = balanced(after, next[0].length - 1);
    }
    let evidence = expr;
    for (const id of expr.match(/\b[A-Za-z_$][\w$]*\b/g) ?? []) {
      const decl = new RegExp(`\\bconst\\s+${id.replace(/\$/g, '\\$')}\\s*=([^\\n]*)`).exec(code);
      if (decl) evidence += ' ' + decl[1];
    }
    if (!MIDDAY.test(evidence)) continue;
    const line = code.slice(0, open).split('\n').length;
    hits.push({ line, text: raw.split('\n')[line - 1].trim().slice(0, 140) });
  }
  return hits;
}

function isTestFile(rel) {
  return /(^|\/)__tests__\//.test(rel) || /\.(test|spec)\.tsx?$/.test(rel);
}

function walk(root, dir, out) {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name) || isSkippedFixtureDir(e.name)) continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(root, rel, out);
    else if (/\.tsx?$/.test(e.name) && isTestFile(rel) && rel !== HELPER) out.push(rel);
  }
  return out;
}

module.exports = { findHits, ALLOWED };

if (require.main === module) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg > -1 ? path.resolve(process.argv[rootArg + 1]) : path.resolve(__dirname, '..');
  // The allowlist names real files; a scan of a fixture tree has none of them, so it is not checked.
  const useAllowed = rootArg === -1 ? ALLOWED : {};
  runMain(async () => {
    const files = DIRS.flatMap((d) => walk(root, d, []));
    const contents = await readFilesUtf8(files.map((f) => path.join(root, f)));
    const found = [];
    const stale = new Set(Object.keys(useAllowed));
    files.forEach((rel, k) => {
      const hits = findHits(contents[k]);
      if (hits.length === 0) return;
      if (rel in useAllowed) { stale.delete(rel); return; }
      for (const h of hits) found.push(`${rel}:${h.line}: ${h.text}`);
    });
    if (found.length > 0) {
      console.error('A test pins the clock at a day-and-zone midday by hand — call holdClockAtMiddayOf(day, tz) from lib/__tests__/helpers/hold-clock instead.');
      found.forEach((f) => console.error('  ' + f));
      process.exit(1);
    }
    if (stale.size > 0) {
      console.error('check-hand-clock-pins: these ALLOWED entries no longer have a hand pin — remove them from the list:');
      [...stale].forEach((f) => console.error('  ' + f));
      process.exit(1);
    }
    console.log(`check-hand-clock-pins: OK — ${files.length} test files scanned, no new hand-written midday pin.`);
  });
}
