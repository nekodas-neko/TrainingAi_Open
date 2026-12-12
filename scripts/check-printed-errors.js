#!/usr/bin/env node
'use strict';
// #4148 — a caught error is never handed whole to `console.error` / `console.warn`.
//
// Printing `err` prints its message, and a Drizzle query error's message is
// `Failed query: <sql>\nparams: <the real row values>`: food names, weights, sleep, a password hash.
// They go to standard output and from there to the host's log store. #3686, #3696 and #4139 scrub
// what is STORED (error_events) and SENT (Sentry); this is the rule for what is PRINTED.
//
// The way to print a caught error is `logError(label, err)` / `logWarn(label, err)` from
// `lib/observability/log-error.ts`, which prints `safeErrorText` plus the pg code, constraint and a
// scrubbed stack, and never the error object.
//
// What counts as a caught error in a print's arguments: a catch binding (`catch (e)`,
// `.catch(e =>`), a binding named like one (`err`, `error`, `e`, `*Err`, `*Error`, `reason`), and a
// local copied out of one (`const msg = err instanceof Error ? err.message : …`). It is refused unless
// it is read only as `.name` or `.code`, which are never values. `.message` and `String(err)` are
// the error's own text, so they are refused too.
//
// Heuristic, not a type check: a differently named variable can still slip through, which is why the
// helper exists and why a review looks for it. Comments are stripped first, so quoting the banned
// shape in a comment neither fails nor hides a real hit.
const fs = require('fs');
const path = require('path');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const root = path.join(__dirname, '..');
const ROOTS = ['app', 'lib'];
// The one file that prints a caught error, and prints strings only.
const EXEMPT = new Set(['lib/observability/log-error.ts']);

const CALL = /\bconsole\.(error|warn)\s*\(/g;
const DEFAULT_ERROR_NAME = /^(?:err|error|e|ex|exc|exception|reason|\w*Err|\w*Error)$/;
const SAFE_MEMBER = /^\s*\??\.(?:name|code)\b/;

/** The text between the call's parentheses, honouring quotes and template literals. */
function argsAt(src, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (quote === '`' && c === '$' && src[i + 1] === '{') {
        // A template expression: skip to its closing brace, tracking nested braces.
        let braces = 1;
        i += 2;
        for (; i < src.length && braces > 0; i++) {
          if (src[i] === '{') braces++;
          else if (src[i] === '}') braces--;
        }
        i--;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return src.slice(open + 1, i); }
  }
  return src.slice(open + 1);
}

/** Names bound to a caught error, or copied out of one, anywhere in the file. */
function errorNames(src) {
  const names = new Set();
  for (const m of src.matchAll(/\bcatch\s*\(\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  // `catch ({ message })` — each destructured binding holds part of the error (`a: b` binds `b`).
  for (const m of src.matchAll(/\bcatch\s*\(\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const bound = part.split('=')[0].split(':').pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(bound)) names.add(bound);
    }
  }
  for (const m of src.matchAll(/\.catch\s*\(\s*(?:async\s*)?\(?\s*([A-Za-z_$][\w$]*)\s*(?::[^)=]*)?\)?\s*=>/g)) names.add(m[1]);
  for (const m of src.matchAll(/\.catch\s*\(\s*function\s*\w*\s*\(\s*([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  // `const msg = err instanceof Error ? err.message : String(err)` — a local that holds the text.
  for (const m of src.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n;]*)/g)) {
    if (/\binstanceof\s+Error\b[^\n]*\.message|\bString\(\s*(?:err|error|e|\w*Err|\w*Error)\b/.test(m[2])) names.add(m[1]);
  }
  return names;
}

/**
 * Blanks the contents of quoted strings and of template text, so a word inside a message is never
 * read as a variable. A `${…}` inside a template is code again until its closing brace, and the
 * template's own state is kept across it (nested templates included), so what follows the
 * expression is still read (#4148 review: `\`[x] ${d} failed:\`, err` was blanked after the `${`).
 */
function withoutStrings(args) {
  let out = '';
  let quote = null;
  const exprs = []; // brace depth of each open `${` expression, innermost last
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (quote === '`' && c === '$' && args[i + 1] === '{') { out += '${'; i++; quote = null; exprs.push(1); continue; }
      if (c === quote) { quote = null; out += c; }
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; continue; }
    if (exprs.length > 0) {
      if (c === '{') exprs[exprs.length - 1]++;
      else if (c === '}' && --exprs[exprs.length - 1] === 0) { exprs.pop(); quote = '`'; out += c; continue; }
    }
    out += c;
  }
  return out;
}

/** Violations in one file's source: `{ line, text, name }`. */
function findViolations(source, file = '') {
  if (EXEMPT.has(file)) return [];
  const src = stripComments(source);
  const names = errorNames(src);
  const out = [];
  for (const m of src.matchAll(CALL)) {
    // `safeErrorText(err)` is the scrubbed text, so what is inside it is not a bare print.
    const args = withoutStrings(argsAt(src, m.index + m[0].length - 1))
      .replace(/\b(?:safeErrorText|safeErrorChainText|scrubErrorText)\((?:[^()]|\([^()]*\))*\)/g, 'SCRUBBED');
    let hit = null;
    for (const t of args.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)(?![\w$])/g)) {
      const name = t[1];
      if (!(names.has(name) || DEFAULT_ERROR_NAME.test(name))) continue;
      if (SAFE_MEMBER.test(args.slice(t.index + name.length))) continue;
      // `{ error: 'x' }` — an object key, not a read.
      if (/^\s*:(?!:)/.test(args.slice(t.index + name.length)) && /[{,]\s*$/.test(args.slice(0, t.index))) continue;
      hit = name;
      break;
    }
    if (hit) {
      const line = src.slice(0, m.index).split('\n').length;
      out.push({ line, name: hit, text: source.split('\n')[line - 1].trim() });
    }
  }
  return out;
}

function walk(dir, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '__tests__') continue;
    if (isSkippedFixtureDir(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(full);
  }
}

function main() {
  const files = [];
  for (const r of ROOTS) walk(path.join(root, r), files);
  let bad = 0;
  for (const f of files) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    for (const v of findViolations(fs.readFileSync(f, 'utf8'), rel)) {
      bad++;
      console.error(`${rel}:${v.line}: prints a caught error (${v.name}) bare — use logError/logWarn from lib/observability/log-error.ts\n    ${v.text}`);
    }
  }
  if (bad > 0) {
    console.error(`\ncheck-printed-errors: ${bad} print(s) of a caught error. A Drizzle error's message carries the bound parameters (#4148).`);
    process.exit(1);
  }
  console.log(`check-printed-errors: ${files.length} file(s) in ${ROOTS.join('/')}, no bare console.error/warn of a caught error.`);
}

module.exports = { findViolations };
if (require.main === module) main();
