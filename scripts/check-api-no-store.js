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
// or a 400 that a shared or WebView cache may keep. So a route that exports GET must now ALSO send
// `private, no-store` on every answer it returns: export `withNoStore(handler)` (or
// `withFaultAnswers(...)`, which wraps it), or put the header on each answer, including `noStoreJson`.
// Named limit: only the response constructors written inside the GET handler's own body are read.
// #4937: a call to a known helper that builds an answer without the header (`adminErrorResponse`,
// `unauthorized`, `invalidUuidResponse`, `refusalResponse`) is read as an answer too, and fails
// unless it sits inside `noStore(...)`; the wrapper is the form that covers any other helper.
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


// A response constructor: the places an answer is born.
const CTOR = /\b(?:NextResponse\.(?:json|redirect)|Response\.(?:json|redirect)|new\s+(?:Next)?Response)\s*\(/g;
// Helpers that return a response with no Cache-Control of their own.
const HELPERS = /\b(?:adminErrorResponse|unauthorized|invalidUuidResponse|refusalResponse)\s*\(/g;
// The header as a key and a value, not the bare text: `fetch(u, { cache: 'no-store' })` is not it.
const NO_STORE_HEADER = /['"]?cache-control['"]?\s*[:,]\s*['"`]private,\s*no-store['"`]|\bNO_STORE\b/i;
const WRAPPED_GET = /export\s+const\s+GET\s*=\s*(?:withNoStore|withFaultAnswers)\s*\(/;
const GET_FN = /export\s+async\s+function\s+GET\b/;
const GET_EXPORT = /export\s+(?:async\s+function\s+GET\b|const\s+GET\b|\{[^}]*\bGET\b[^}]*\})/;

/** The text from an opening bracket to its match, skipping string literals. */
function balanced(src, open, [o, c]) {
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    const ch = src[j];
    if (ch === "'" || ch === '"' || ch === '`') {
      j++;
      while (j < src.length && src[j] !== ch) { if (src[j] === '\\') j++; j++; }
      continue;
    }
    if (ch === o) depth++;
    else if (ch === c && --depth === 0) return src.slice(open, j + 1);
  }
  return src.slice(open);
}

/**
 * Line numbers of answers a GET handler gives with no `private, no-store`. `null` when the file
 * exports no GET. Empty when GET is wrapped, or every answer in its body names the header.
 */
function unprotectedGetAnswers(raw) {
  const src = stripComments(raw);
  if (!GET_EXPORT.test(src)) return null;
  if (WRAPPED_GET.test(src)) return [];
  const m = GET_FN.exec(src);
  if (!m) return [-1]; // a GET export this check cannot read: fail closed
  const paramsAt = src.indexOf('(', m.index);
  const params = balanced(src, paramsAt, ['(', ')']);
  const bodyAt = src.indexOf('{', paramsAt + params.length);
  const body = balanced(src, bodyAt, ['{', '}']);
  const lines = [];
  let c;
  CTOR.lastIndex = 0;
  while ((c = CTOR.exec(body))) {
    const args = balanced(body, c.index + c[0].length - 1, ['(', ')']);
    const before = body.slice(Math.max(0, c.index - 40), c.index);
    if (/\bnoStore(?:Json|Empty)?\s*\(\s*$/.test(before)) continue;
    if (NO_STORE_HEADER.test(args)) continue;
    lines.push(src.slice(0, bodyAt + c.index).split('\n').length);
  }
  HELPERS.lastIndex = 0;
  while ((c = HELPERS.exec(body))) {
    const before = body.slice(Math.max(0, c.index - 40), c.index);
    if (/\bnoStore\s*\(\s*$/.test(before)) continue;
    // `const badId = invalidUuidResponse(id); if (badId) return noStore(badId)` is covered.
    const held = /\b(\w+)\s*=\s*$/.exec(before);
    if (held && new RegExp(`\\bnoStore\\s*\\(\\s*${held[1]}\\s*\\)`).test(body)) continue;
    lines.push(src.slice(0, bodyAt + c.index).split('\n').length);
  }
  lines.sort((a, b) => a - b);
  return lines;
}

module.exports = { unprotectedGetAnswers };

if (require.main === module) {
  const offenders = [];
  const missing = [];
  let checked = 0;
  let getRoutes = 0;
  let unprotected = 0;

  for (const file of walk(API)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (EXEMPT.has(rel)) continue;
    checked++;
    const raw = fs.readFileSync(file, 'utf8');
    const lines = stripComments(raw).split('\n');
    lines.forEach((line, i) => {
      if (!/Cache-Control/i.test(line)) return;
      if (BANNED.test(line)) offenders.push({ rel, line: i + 1, text: line.trim() });
    });
    const bare = unprotectedGetAnswers(raw);
    if (bare === null) continue;
    getRoutes++;
    if (bare.length > 0) {
      unprotected++;
      missing.push({ rel, lines: bare });
    }
  }

  if (offenders.length > 0) {
    console.error('API route caches its response in a layer `invalidateCache()` cannot reach (Q-166).');
    console.error("Use `Cache-Control: 'private, no-store'` — the app's own cache handles freshness.");
    for (const o of offenders) console.error(`  ${o.rel}:${o.line}  ${o.text}`);
  }
  if (missing.length > 0) {
    console.error('GET route answers without `private, no-store` (#4932): a 401, 429 or 400 can be kept by a cache.');
    console.error('Export `withNoStore(handler)` from `lib/api/no-store`, or set the header on every answer.');
    for (const m of missing) console.error(`  ${m.rel}  line(s) ${m.lines.join(', ')}`);
  }
  if (offenders.length > 0 || missing.length > 0) process.exit(1);

  console.log(
    `check-api-no-store: ${checked} API route file(s), none cache their response; ` +
      `${getRoutes} GET route(s), ${unprotected} with an answer lacking private, no-store.`,
  );
}
