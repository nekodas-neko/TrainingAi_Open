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
// The rule is one shape. Every `app/api/**/route.ts` that exports GET exports it as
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
// The ban on caching headers (`max-age` and the rest) stays, and is separate from the shape.
//
// Exemptions are listed with their reason. Add one only for a response that genuinely should sit
// in a shared or long-lived cache — not to quiet the check on a data route.
'use strict';
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const root = path.join(__dirname, '..');
const API = process.env.NO_STORE_API_DIR || path.join(root, 'app', 'api');

const EXEMPT = new Map([
  // Public, session-independent, and deliberately cacheable: the version/APK-release lookup. Its
  // own comment explains why it is not auth-gated. 5 minutes of staleness on a version number is
  // the point — it keeps the update card off the GitHub API on every app open.
  ['app/api/version/route.ts', 'public version endpoint, deliberately cacheable'],
]);

// Sign-in and session routes keep their own GET export. Changing how they answer touches sign-in,
// which is the owner's call (CLAUDE.md: auth and sessions are confirm-first). Both still set no
// caching headers, and the ban below still applies to them.
const UNWRAPPED_AUTH = new Map([
  ['app/api/auth/[...nextauth]/route.ts', 'NextAuth sign-in callbacks: redirects with cookies, owner to decide'],
  ['app/api/auth/native-session/devices/route.ts', 'session devices list: already answers private, no-store itself'],
]);

// Anything that parks a response in a cache we cannot invalidate.
const BANNED = /\b(max-age|s-maxage|stale-while-revalidate|stale-if-error|immutable)\b/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['__tests__', 'node_modules'].includes(entry.name) || isSkippedFixtureDir(entry.name)) continue;
      walk(full, out);
      continue;
    }
    if (entry.name === 'route.ts') out.push(full);
  }
  return out;
}


// Any way of exporting GET.
const GET_EXPORT = /export\s+(?:async\s+)?function\s+GET\b|export\s+(?:const|let|var)\s+(?:GET\b|\{[^}]*\bGET\b[^}]*\})|export\s*\{[^}]*\bGET\b[^}]*\}/;
// The one allowed shape.
const WRAPPED_GET = /export\s+const\s+GET\s*=\s*withNoStore\s*\(/;

/**
 * `null` when the file exports no GET, `true` when it exports it as `withNoStore(...)`, `false` for
 * any other way of exporting GET.
 */
function getExportIsWrapped(raw) {
  const src = stripComments(raw);
  if (!GET_EXPORT.test(src)) return null;
  return WRAPPED_GET.test(src);
}

module.exports = { getExportIsWrapped };

if (require.main === module) {
  const offenders = [];
  const missing = [];
  let checked = 0;
  let getRoutes = 0;

  for (const file of walk(API)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    checked++;
    const raw = fs.readFileSync(file, 'utf8');
    // An exempt route may cache; it still exports GET through the wrapper, which keeps its header.
    if (!EXEMPT.has(rel)) {
      stripComments(raw).split('\n').forEach((line, i) => {
        if (!/Cache-Control/i.test(line)) return;
        if (BANNED.test(line)) offenders.push({ rel, line: i + 1, text: line.trim() });
      });
    }
    const wrapped = getExportIsWrapped(raw);
    if (wrapped === null) continue;
    getRoutes++;
    if (!wrapped && !UNWRAPPED_AUTH.has(rel)) missing.push(rel);
  }

  if (offenders.length > 0) {
    console.error('API route caches its response in a layer `invalidateCache()` cannot reach (Q-166).');
    console.error("Use `Cache-Control: 'private, no-store'` — the app's own cache handles freshness.");
    for (const o of offenders) console.error(`  ${o.rel}:${o.line}  ${o.text}`);
  }
  if (missing.length > 0) {
    console.error('GET route is not exported as `withNoStore(...)` (#4939): a 401, 429 or 400 can be kept by a cache.');
    console.error('Write `export const GET = withNoStore(handler)` (import from `lib/api/no-store`); around');
    console.error('`withFaultAnswers` it is `withNoStore(withFaultAnswers(url, handler))`.');
    for (const m of missing) console.error(`  ${m}`);
  }
  if (offenders.length > 0 || missing.length > 0) process.exit(1);

  console.log(
    `check-api-no-store: ${checked} API route file(s), none cache their response; ` +
      `${getRoutes} GET route(s), ${missing.length} not exported as withNoStore.`,
  );
}
