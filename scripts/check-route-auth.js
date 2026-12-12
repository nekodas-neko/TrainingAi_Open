#!/usr/bin/env node
// A new API route that forgot its session check passed every required check (#4600): each handler
// calls `auth()` itself and nothing enforced it. This fails any exported handler under
// app/api/**/route.ts that has no session check, unless the route is in the allow-list
// (scripts/route-auth-allowlist.json: "<route file>:<METHOD>" -> the one-line reason it is public or
// secret-keyed). Per handler, so a route's other methods stay checked.
//
// A handler passes when its own body, or the body of a function in the same file it calls (followed
// transitively), calls one of SESSION_CHECKS. Comments and string literals are stripped first, so a
// comment that names `auth()` proves nothing.
//
// Not a ratchet: the allow-list can only grow by an entry with a reason (the test pins that), and an
// entry for a route that no longer exists, or that now has a check, fails too, so it cannot rot.
'use strict';
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const root = path.join(__dirname, '..');
// ROUTE_AUTH_ALLOWLIST lets the test point the run at a throwaway list; CI never sets it.
const ALLOWLIST_PATH = process.env.ROUTE_AUTH_ALLOWLIST || path.join(__dirname, 'route-auth-allowlist.json');

// Each of these reads the signed-in session (or, for the admin ones, the session or the admin token and
// then the admin row). `withCheckinRoute` is the weekly check-in wrapper, which calls auth() first.
const SESSION_CHECKS = ['auth', 'requireAdmin', 'requireOwnerSession', 'authorizeAdminRequest', 'withCheckinRoute'];
const CHECK_CALL = new RegExp(`\\b(?:${SESSION_CHECKS.join('|')})\\s*\\(`);
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

// Blanks string-literal contents too (keeps offsets), so `'auth('` in a message is not a check.
function blankStrings(src) {
  return src.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, (m) => m[0] + ' '.repeat(m.length - 2) + m[0]);
}

// Top-level declarations: name -> body text (from its declaration to the next top-level declaration).
function declarations(src) {
  const re = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*))/gm;
  const marks = [];
  for (const m of src.matchAll(re)) marks.push({ name: m[1] || m[2], at: m.index });
  const out = new Map();
  marks.forEach((mk, i) => out.set(mk.name, src.slice(mk.at, i + 1 < marks.length ? marks[i + 1].at : src.length)));
  return out;
}

/** Names of exported handlers in a route file's source that have no session check. */
function unguardedHandlers(raw) {
  const src = blankStrings(stripComments(raw));
  const decls = declarations(src);
  const exported = new Set();
  for (const m of src.matchAll(/^export\s+(?:async\s+)?function\s+([A-Z]+)\b/gm)) exported.add(m[1]);
  for (const m of src.matchAll(/^export\s+const\s+([A-Z]+)\b/gm)) exported.add(m[1]);
  // `export const { GET, POST } = handlers` (the auth handler).
  for (const m of src.matchAll(/^export\s+const\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s*:\s*/)[0];
      if (name) exported.add(name);
    }
  }
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) exported.add(name);
    }
  }
  const handlers = [...exported].filter((n) => METHODS.includes(n));
  // A route file whose handlers cannot be seen (`export * from`) would pass by being invisible.
  if (handlers.length === 0) return ['(no handler found)'];
  const bad = [];
  for (const h of handlers) {
    const seen = new Set();
    const queue = [h];
    let ok = false;
    while (queue.length && !ok) {
      const name = queue.pop();
      if (seen.has(name)) continue;
      seen.add(name);
      const body = decls.get(name);
      if (body === undefined) continue;
      if (CHECK_CALL.test(body)) { ok = true; break; }
      for (const other of decls.keys()) {
        if (!seen.has(other) && new RegExp(`\\b${other.replace(/\$/g, '\\$')}\\b`).test(body)) queue.push(other);
      }
    }
    if (!ok) bad.push(h);
  }
  return bad;
}

function loadAllowlist() {
  return JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf8'));
}

function routeFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && isSkippedFixtureDir(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '__tests__') continue;
      routeFiles(full, out);
    } else if (entry.name === 'route.ts' || entry.name === 'route.tsx') {
      out.push(full);
    }
  }
  return out;
}

function main() {
  const allow = loadAllowlist();
  const problems = [];
  let scanned = 0;
  const seenRoutes = new Set();
  for (const file of routeFiles(path.join(root, 'app', 'api'))) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    seenRoutes.add(rel);
    scanned++;
    const bad = unguardedHandlers(fs.readFileSync(file, 'utf8'));
    for (const method of bad) {
      if (!allow[`${rel}:${method}`]) problems.push(`${rel}: ${method} has no session check (auth(), requireAdmin(), ...)`);
    }
    for (const key of Object.keys(allow)) {
      if (key.startsWith(`${rel}:`) && !bad.includes(key.slice(rel.length + 1))) {
        problems.push(`${key}: is in the allow-list but that handler checks the session (or does not exist) — remove the entry`);
      }
    }
  }
  for (const [key, reason] of Object.entries(allow)) {
    if (typeof reason !== 'string' || reason.trim().length < 10) problems.push(`${key}: allow-list entry needs a one-line reason`);
    if (!seenRoutes.has(key.replace(/:[A-Z]+$/, ''))) problems.push(`${key}: is in the allow-list but is not a route file`);
  }
  if (problems.length > 0) {
    console.error('An API route has no session check (#4600). Add auth() and a 401, or — only for a route that is public or');
    console.error('secret-keyed by design — add it to scripts/route-auth-allowlist.json with the reason.');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`check-route-auth: ${scanned} route file(s), every handler checks the session or is allow-listed (${Object.keys(allow).length}).`);
}

if (require.main === module) main();

module.exports = { unguardedHandlers, ALLOWLIST_PATH, SESSION_CHECKS, loadAllowlist };
