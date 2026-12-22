#!/usr/bin/env node
// API responses do not go in the browser's HTTP cache.
//
// This app manages its own cache explicitly — `cachedFetch` keys, `readCacheSync` seeds, and the
// named invalidation groups in `lib/cache-groups.ts`. A `Cache-Control: private, max-age=60` on an
// API route puts a **second** cache underneath all of that, and it is the only one
// `invalidateCache()` cannot reach.
//
// Q-166 (2026-08-09) measured what that costs rather than assuming it. An unsafe method only
// invalidates its *own* url, so `POST /api/phase-sets` → `GET /api/phase-sets` self-heals, while
// `DELETE /api/supplements/<id>` → `GET /api/supplements` kept returning the deleted row for a
// minute — on a route that already shipped the header. That was a live bug, not a hypothetical.
//
// The client and the service worker now both send `cache: 'no-store'` for `/api/`, so the header
// governs almost nothing on the canonical runtime anyway. Given it buys ~nothing and has already
// cost correctness once, the decision (owner, 2026-08-10) was to go the other way: API responses
// are `private, no-store`, and this check is what keeps the old convention from growing back.
//
// #4932: forbidding the wrong header was not enough. A GET route that sets none sends a 401, a 429
// or a 400 that a shared or WebView cache may keep. #4937 and #4938 then chased the text patterns
// (response constructors, known helpers, a header in the right argument) and each fix drew a new
// shape that slipped past. #4939 ends that: the check no longer reads what a handler returns.
//
// The GET rule is one shape. Every `app/**/route.ts` that exports GET exports it as
// `export const GET = withNoStore(...)` (`lib/api/no-store.ts`). The wrapper puts the header on every
// answer the handler gives, whatever builds it: a helper, a branch, a held response.
// `export async function GET`, `export { GET }`, a destructured export and a bare
// `export const GET = handler` all fail, as does a GET wrapped only in `withFaultAnswers`.
//
// Composition order, fixed everywhere: `withNoStore` is the OUTER wrapper.
//   export const GET = withNoStore(withFaultAnswers('/api/...', handleGet))
// `withFaultAnswers` catches a thrown fault and answers 500/503 with its own header; `withNoStore`
// outside it is idempotent (an answer that already names `Cache-Control` keeps it), so the shape the
// check looks for is the same in every file and a route cannot be wrapped in only the inner one.
//
// #4982: `/api/sync/push` set no header on any answer and passed, because only GET was read. A write
// handler (POST, PUT, PATCH, DELETE, HEAD, OPTIONS) is exported as `withNoStore(...)` or
// `withFaultAnswers(...)`, which applies `withNoStore` itself. The handlers that predate the rule
// are listed in `no-store-unwrapped-writes.json` (#4983). A line there that no longer applies fails,
// so the list only shrinks. Never add to it.
//
// The ban on caching headers (`max-age` and the rest) stays, and is separate from the shape.
// `export * from` fails: what it exports cannot be read off the file.
//
// Exemptions are listed with their reason, by path under `app/`. Add one only for a response that
// genuinely should sit in a shared or long-lived cache — not to quiet the check on a data route.
'use strict';
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const root = path.join(__dirname, '..');
const APP = process.env.NO_STORE_APP_DIR || path.join(root, 'app');
const UNWRAPPED_WRITES = require('./no-store-unwrapped-writes.json');

/** An exempt sign-in route that sets the header itself must still do so. */
const SETS_HEADER = {
  needs: "`'Cache-Control', 'private, no-store'` on its redirect",
  holds: (code) => /'Cache-Control',\s*'private, no-store'/.test(code),
};

/**
 * The devices route answers through one local `json()` helper that sets the header. It holds only
 * while that helper is the one place a response is built and every `return` goes through it.
 */
const ANSWERS_THROUGH_JSON = {
  needs: "every answer through its `json()` helper, which sets `'Cache-Control': 'private, no-store'`",
  // Strays are counted with strings kept: blanking also blanks a template's `${}`, and whatever
  // follows a regex holding a quote. Quoted code can then only fail the route.
  holds: (code, bare) =>
    /export\s+async\s+function\s+GET\b/.test(bare) &&
    /function json\([^)]*\)\s*\{\s*return NextResponse\.json\([^;]*headers: \{ 'Cache-Control': 'private, no-store' \} \}\);?\s*\}/.test(code) &&
    (code.match(/\bnew\s+(?:Next)?Response\b|\b(?:Next)?Response\.(?:json|redirect|error|next|rewrite)\b/g) || []).length === 1 &&
    [...code.matchAll(/\breturn\b\s*([\w.]*\(?)/g)].every((m) => m[1] === 'json(' || m[1] === 'NextResponse.json('),
};

// `methods` need no wrapper. `mayCache` also lifts the header ban. `pin` is what must stay true.
const EXEMPT = new Map([
  ['api/version/route.ts', {
    // Its own comment explains why it is not auth-gated. 5 minutes of staleness on a version number
    // is the point — it keeps the update card off the GitHub API on every app open.
    methods: [], mayCache: true, reason: 'public version endpoint, deliberately cacheable',
  }],
  ['exercise-media/[...key]/route.ts', {
    methods: ['GET'], mayCache: true, reason: 'public exercise pictures, cached for a year on purpose',
  }],
  ['sw.js/route.ts', {
    methods: ['GET'], reason: 'the service worker: answers no-cache, so a new build is always seen',
  }],
  // Sign-in and session routes keep their own exports. Changing how they answer touches sign-in,
  // which is the owner's call (CLAUDE.md: auth and sessions are confirm-first; #4983).
  ['api/auth/[...nextauth]/route.ts', {
    methods: ['GET', 'POST'], reason: 'NextAuth sign-in callbacks: redirects with cookies, owner to decide',
  }],
  ['api/auth/native-session/devices/route.ts', {
    methods: ['GET'], reason: 'session devices list: answers private, no-store itself', pin: ANSWERS_THROUGH_JSON,
  }],
  ['mobile-signin/begin/route.ts', {
    methods: ['GET'], reason: 'sign-in start: the app redirect sets the header, the refusals do not', pin: SETS_HEADER,
  }],
  ['mobile-signin/complete/route.ts', {
    methods: ['GET'], reason: 'sign-in finish: the app redirect sets the header, the 401s do not', pin: SETS_HEADER,
  }],
]);

// Anything that parks a response in a cache we cannot invalidate.
const BANNED = /\b(max-age|s-maxage|stale-while-revalidate|stale-if-error|immutable)\b/;

const ROUTE_FILE = /^route\.(?:ts|tsx|js|jsx)$/;
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const RE_EXPORT_ALL = /^\s*export\s*\*/m;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['__tests__', 'node_modules'].includes(entry.name) || isSkippedFixtureDir(entry.name)) continue;
      walk(full, out);
      continue;
    }
    if (ROUTE_FILE.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Any way of exporting `method`. The last form is a later declarator, `export const a = 1, POST = h`.
 * It reads past the end of the statement, which can only fail a file, never pass one.
 */
const exportOf = (m) => new RegExp(
  `export\\s+(?:async\\s+)?function\\s+${m}\\b|export\\s+(?:const|let|var)\\s+(?:${m}\\b|\\{[^}]*\\b${m}\\b[^}]*\\})|export\\s*\\{[^}]*\\b${m}\\b[^}]*\\}` +
  `|export\\s+(?:const|let|var)\\s[\\s\\S]*?,\\s*${m}\\s*(?::[^=;]*)?=(?![=>])`,
);

/** The allowed shapes. GET must name `withNoStore` itself. */
const wrappedExportOf = (m) => new RegExp(
  `export\\s+const\\s+${m}\\s*=\\s*${m === 'GET' ? 'withNoStore' : '(?:withNoStore|withFaultAnswers)'}\\s*\\(`,
);

/**
 * `null` when the file does not export `method`, `true` when it exports it wrapped, `false` for any
 * other way. An export is looked for with strings kept and the wrapper with them blanked (#4945):
 * quoted code can then only fail a route, never pass one.
 */
function getExportIsWrapped(raw, method = 'GET') {
  if (!exportOf(method).test(stripComments(raw))) return null;
  return wrappedExportOf(method).test(stripComments(raw, { blankStrings: true }));
}

module.exports = { getExportIsWrapped };

if (require.main === module) {
  const offenders = [];
  const missing = [];
  const writes = [];
  const unpinned = [];
  const reExports = [];
  const stale = [];
  const seen = new Set();
  let checked = 0;
  let getRoutes = 0;
  let exempt = 0;
  let listed = 0;
  let listedFiles = 0;

  for (const file of walk(APP)) {
    const rel = path.relative(APP, file).split(path.sep).join('/');
    seen.add(rel);
    checked++;
    const raw = fs.readFileSync(file, 'utf8');
    const code = stripComments(raw);
    const exemption = EXEMPT.get(rel);
    if (exemption) {
      exempt++;
      if (exemption.pin && !exemption.pin.holds(code, stripComments(raw, { blankStrings: true }))) {
        unpinned.push(`${rel}: needs ${exemption.pin.needs}`);
      }
    }
    if (!exemption?.mayCache) {
      code.split('\n').forEach((line, i) => {
        if (!/Cache-Control/i.test(line)) return;
        if (BANNED.test(line)) offenders.push({ rel, line: i + 1, text: line.trim() });
      });
    }
    if (RE_EXPORT_ALL.test(code)) reExports.push(rel);

    const known = UNWRAPPED_WRITES[rel] || [];
    if (known.length > 0) listedFiles++;
    for (const method of ['GET', ...WRITE_METHODS]) {
      const wrapped = getExportIsWrapped(raw, method);
      const isListed = known.includes(method);
      if (isListed && wrapped !== false) stale.push(`${rel} ${method}`);
      if (wrapped === null) continue;
      if (method === 'GET') getRoutes++;
      if (wrapped || exemption?.methods.includes(method)) continue;
      if (method === 'GET') missing.push(rel);
      else if (isListed) listed++;
      else writes.push(`${rel} ${method}`);
    }
  }
  // A fixture tree holds none of the real routes, so only the real run can say one is gone.
  if (!process.env.NO_STORE_APP_DIR) {
    for (const rel of Object.keys(UNWRAPPED_WRITES)) {
      if (!seen.has(rel)) stale.push(`${rel} (no such route)`);
    }
  }

  const failures = [
    [offenders.map((o) => `${o.rel}:${o.line}  ${o.text}`), [
      'API route caches its response in a layer `invalidateCache()` cannot reach (Q-166).',
      "Use `Cache-Control: 'private, no-store'` — the app's own cache handles freshness.",
    ]],
    [missing, [
      'GET route is not exported as `withNoStore(...)` (#4939): a 401, 429 or 400 can be kept by a cache.',
      'Write `export const GET = withNoStore(handler)` (import from `lib/api/no-store`); around',
      '`withFaultAnswers` it is `withNoStore(withFaultAnswers(url, handler))`.',
    ]],
    [writes, [
      'Write handler answers without a guaranteed `private, no-store` (#4982).',
      'Write `export const POST = withNoStore(handler)`, or `withFaultAnswers(url, handler)`.',
    ]],
    [unpinned, ['Route is exempt from the wrapper only while it sets the header itself (#4945).']],
    [reExports, ['`export * from` hides which handlers a route exports. Export each by name.']],
    [stale, ['Delete these from scripts/no-store-unwrapped-writes.json: they no longer apply.']],
  ].filter(([items]) => items.length > 0);

  for (const [items, message] of failures) {
    for (const text of message) console.error(text);
    for (const item of items) console.error(`  ${item}`);
  }
  if (failures.length > 0) process.exit(1);

  console.log(
    `check-api-no-store: ${checked} route file(s) under app/, none cache their response; ` +
      `${getRoutes} GET route(s), ${missing.length} not exported as withNoStore; ${exempt} route(s) exempt; ` +
      `${listed} older write handler(s) in ${listedFiles} file(s) still unwrapped (#4983).`,
  );
}
