#!/usr/bin/env node
// Every model call goes through the logged wrapper, under a section named in the settings table.
//
// #3752. `lib/ai/instrument.ts` owns the model, thinking level, retries, time limit, pause switch,
// dev call budget and the `ai_call_log` row. A call that reaches the SDK another way gets none of it:
// no log row, no dev budget, no pause. The admin picture tool was exactly that, on the same key and
// balance as the live app, and wrote nothing. Two rules:
//
//   1. `generateObject`, `generateText` and `streamText` may be called only inside a logged wrapper
//      (`loggedGenerateObject`, `loggedGenerateText`, `loggedStreamText`, `withAiLogging`), and every
//      wrapper call names a `section:` that is a key of `AI_SECTIONS` in `lib/ai/instrument.ts`.
//      The file that defines the wrappers is the one place the SDK is called bare.
//   2. `@google/genai` (and any subpath of it, such as `@google/genai/web`) may be imported only by
//      `lib/exercise-image-gen.ts` (the one non-language-model call, which logs itself under its own
//      section).
//   3. No route passes its own settings: in the options object of an SDK call, `model`, `maxRetries`
//      and `providerOptions` are refused (they come from `...settings`), and the same for the params
//      of `loggedStreamText`. The first argument of an SDK call must be an object literal, so this can
//      be read. `lib/exercise-image-gen.ts` needs no allowance: it calls `@google/genai`, not an `ai`
//      function, and takes its model and retries from the table.
//   4. `mobile/src` never calls the model. Any import of a provider or `@google/genai` there is
//      refused; `ai` and `@ai-sdk/react` are allowed only for the client chat plumbing in
//      MOBILE_CHAT_NAMES (message types, transport, `Chat`, `useChat`), none of which calls a model.
//
//   5. #4500. A route that awaits `loggedGenerateObject` or `loggedGenerateText` answers JSON when the
//      call throws (a `NoObjectGeneratedError` or an `APICallError`; both reach the route as a throw).
//      The call sits in a `try` whose `catch` builds the answer with `.json(`, `new Response(JSON.stringify(`,
//      `aiPausedResponse(` or `personLeftResponse(` (a `new Response('text')` is not JSON and does not count)
//      and does not just rethrow. A call inside a named local helper (`const askModel = async () => ...`,
//      `async function ask() {...}`) is held to the same rule at the places the helper is called. A call
//      `return`ed without `await` inside a try is refused: the try is left before the promise rejects, so
//      the catch never runs (`return await` is fine). Only `app/**/route.ts` files are read: a `lib/` helper
//      that calls the model (the top-up, the prescription) is held to it by the hostile reply table instead
//      (`lib/ai/__tests__/helpers/hostile-table.ts`), which drives it through a route. Runs here and not as
//      its own script because this script is already a step of the Custom Rules job.
//      Only the catch's own top-level `return`s count: a `return` or a `.json(` inside a callback or nested
//      function in the catch is blanked first, and `return undefined` / `return void 0` is not an answer (#4523).
//      NOT CAUGHT by rule 5, on purpose (it is a regex over text, and these need a real flow analysis): a
//      `'.json('` quoted in a string inside a catch that answers nothing; a catch that answers on one
//      branch and rethrows on another (`catch (e) { if (x) return Response.json(...); throw e }`); a call
//      whose promise is stored and awaited elsewhere; a helper handed around by reference, not by name.
//
// What counts as an SDK entry point: every model-calling export of the installed `ai` package
// (SDK_FUNCS below). `generateObject`, `generateText`, `streamText` and `streamObject` are matched by
// name anywhere; the rest (`embed`, `rerank`, ...) are common words, so they are matched only when the
// file imports or requires them from `ai` (or from `instrument`, which re-exports some), under any
// alias (`import { generateObject as go }`), through a namespace (`import * as ai from 'ai'`;
// `ai.generateObject(...)`, `const f = ai.generateObject`), or `const { x: y } = require('ai')`. A
// reference to one of them that is not a call (`const f = generateObject`) is held to the same rule as
// a call: it must sit inside a wrapper callback. A call inside a wrapper's first (meta) argument does
// not count as inside the wrapper; only the arguments after it do.
//
// The walk covers app, lib, packages, components, scripts, mobile/src and the root-level files, and
// the .ts .tsx .js .jsx .mjs .cjs .mts .cts extensions. Test files and `__tests__` are skipped.
//
// STILL CANNOT CATCH: a dynamic `import()` or `require()` whose module name is computed; the SDK
// reached through `globalThis` or `eval`; a model call made over plain `fetch` to the Gemini REST
// URL; a call to an SDK function after it was handed through an object or array
// (`const { go } = { go: generateObject }` is seen, `fns[0]()` where `fns` was built elsewhere is
// not); an agent's `.generate()` / `.stream()` (only constructing a `ToolLoopAgent` is checked);
// files outside the directories above; and any call a regex over text cannot tell from prose in a
// template literal.
//
// The table's keys are read from `instrument.ts`'s text, so adding a section there is the only step.
// A section written as a variable cannot be checked and is refused: write the literal (a ternary of
// literals is fine). Comments are stripped first, so a file may quote a banned call in prose.
//
// `--root <dir>` points the scan elsewhere, for the test that builds a tree of fixtures.
'use strict';
const fs = require('fs');
const path = require('path');
const { readFilesUtf8, runMain } = require('./lib/read-sources');
const { stripComments } = require('./lib/strip-comments');
const { isSkippedFixtureDir } = require('./lib/fixture-dirs');

const DIRS = ['app', 'lib', 'packages', 'components', 'scripts', 'mobile/src'];
const SOURCE_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const SKIP_DIRS = new Set(['node_modules', '.next', '__tests__']);
const INSTRUMENT = 'lib/ai/instrument.ts';
const GENAI_ALLOWED = 'lib/exercise-image-gen.ts';

// Every model-calling export of the installed `ai` package (checked against Object.keys(require('ai'))).
const SDK_FUNCS = [
  'generateObject', 'generateText', 'streamText', 'streamObject',
  'embed', 'embedMany', 'rerank', 'ToolLoopAgent', 'Experimental_Agent',
  'generateImage', 'experimental_generateImage', 'experimental_generateSpeech',
  'experimental_generateVideo', 'experimental_transcribe',
];
// Matched by name even with no import: the four the codebase uses, and `streamObject` as in the
// sibling rule check-llm-json-parse.
const BY_NAME = ['generateObject', 'generateText', 'streamText', 'streamObject'];
const BANNED_KEYS = ['model', 'maxRetries', 'providerOptions'];
const MOBILE_CHAT_NAMES = new Set([
  'UIMessage', 'UIMessageChunk', 'DefaultChatTransport', 'lastAssistantMessageIsCompleteWithToolCalls',
  'Chat', 'useChat',
]);
const WRAPPER_CALL = /\b(loggedGenerateObject|loggedGenerateText|loggedStreamText|withAiLogging)\s*[(<]/g;
const GENAI_IMPORT = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]@google\/genai(?:\/[^'"]*)?['"]/;

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name) || isSkippedFixtureDir(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (isSource(e.name)) out.push(p);
  }
  return out;
}

function isSource(name) {
  return SOURCE_EXT.test(name) && !/\.(?:test|spec)\.[^.]+$/.test(name) && !/\.d\.[cm]?ts$/.test(name);
}

/** The source files directly in the repo root (middleware.ts, auth.ts, config files), not below it. */
function rootFiles(root) {
  return fs.readdirSync(root).filter((n) => isSource(n) && fs.statSync(path.join(root, n)).isFile()).map((n) => path.join(root, n));
}

/** The section names in `AI_SECTIONS`, read from the text of instrument.ts. */
function readSectionNames(instrumentSource) {
  const code = stripComments(instrumentSource);
  const start = code.search(/export const AI_SECTIONS\s*=\s*\{/);
  if (start < 0) return null;
  const open = code.indexOf('{', start);
  const close = matchClose(code, open);
  if (close < 0) return null;
  const body = code.slice(open + 1, close);
  const names = [];
  // Keys at depth 0 of the table only (an entry's own braces hold the settings, not sections).
  let depth = 0;
  let line = '';
  for (const ch of body) {
    if (ch === '{') depth++;
    if (depth === 0) line += ch;
    if (ch === '}') depth--;
  }
  for (const m of line.matchAll(/(?:^|,)\s*(?:'([\w-]+)'|"([\w-]+)"|([A-Za-z_$][\w$]*))\s*:/g)) {
    names.push(m[1] ?? m[2] ?? m[3]);
  }
  return names;
}

/**
 * Index of the bracket closing the one at `open`, skipping string and template literals; -1 if it
 * never closes. Comments are already stripped.
 */
function matchClose(code, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      i = skipString(code, i, ch);
      continue;
    }
    if (ch === '`') {
      i = skipTemplate(code, i);
      continue;
    }
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === ')' || ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

function skipString(code, i, quote) {
  for (let j = i + 1; j < code.length; j++) {
    if (code[j] === '\\') j++;
    else if (code[j] === quote || code[j] === '\n') return j;
  }
  return code.length;
}

function skipTemplate(code, i) {
  for (let j = i + 1; j < code.length; j++) {
    if (code[j] === '\\') j++;
    else if (code[j] === '`') return j;
    else if (code[j] === '$' && code[j + 1] === '{') {
      const end = matchClose(code, j + 1);
      if (end < 0) return code.length;
      j = end;
    }
  }
  return code.length;
}

const lineOf = (code, idx) => code.slice(0, idx).split('\n').length;

/** `[{ text, start }]`: `text` split at the commas that sit at bracket depth 0, `start` its offset in `text`. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let j = 0; j < text.length; j++) {
    const ch = text[j];
    if (ch === "'" || ch === '"') j = skipString(text, j, ch);
    else if (ch === '`') j = skipTemplate(text, j);
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push({ text: text.slice(from, j), start: from });
      from = j + 1;
    }
  }
  parts.push({ text: text.slice(from), start: from });
  return parts.filter((p) => p.text.trim() !== '');
}

/**
 * The entries of an object literal's text (`{ a: 1, b }`): `[{ key, value }]`. `key` is null for a
 * spread, and `'<computed>'` for a computed key that is not a plain string. Null if `text` is not an
 * object literal.
 */
function objectEntries(text) {
  const t = text.trim();
  if (!t.startsWith('{') || matchClose(t, 0) !== t.length - 1) return null;
  return splitTopLevel(t.slice(1, -1)).map(({ text: e }) => {
    const entry = e.trim();
    if (entry.startsWith('...')) return { key: null, value: entry.slice(3) };
    const m = /^(?:'([^']*)'|"([^"]*)"|\[\s*(?:'([^']*)'|"([^"]*)")\s*\]|(\[)|(?:async\s+|get\s+|set\s+)?([A-Za-z_$][\w$]*))\s*(.*)$/s.exec(entry);
    if (!m) return { key: '<computed>', value: entry };
    if (m[5]) return { key: '<computed>', value: entry };
    const key = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[6];
    const rest = m[7];
    return { key, value: rest.startsWith(':') ? rest.slice(1).trim() : rest };
  });
}

/** The text of a wrapper call's `section:` value (top level of its first argument). */
function sectionExpression(metaText) {
  const entries = objectEntries(metaText);
  if (!entries) return null;
  const e = entries.find((x) => x.key === 'section');
  return e ? e.value.trim() : null;
}

/** Where the generic arguments `<...>` after an identifier end (index just past the `>`), or `from`. */
function skipGenerics(code, from) {
  let i = from;
  while (/\s/.test(code[i] ?? '')) i++;
  if (code[i] !== '<') return from;
  let depth = 0;
  for (; i < code.length; i++) {
    if (code[i] === '<') depth++;
    else if (code[i] === '>' && code[i - 1] !== '=') {
      depth--;
      if (depth === 0) return i + 1;
    } else if (code[i] === ';') break;
  }
  return from;
}

/**
 * How this file reaches the SDK: local name -> exported name for named imports (aliases included),
 * the identifiers bound to the whole module, the import/export statements' spans (their names are
 * not uses), and direct hits for a re-export.
 */
function readSdkBindings(code) {
  const locals = new Map();
  const namespaces = new Set();
  const spans = [];
  const reexports = [];
  const isSdkModule = (spec) => spec === 'ai' || spec.startsWith('ai/') || /(?:^|\/)instrument$/.test(spec);
  const CLAUSE = String.raw`(?:[\w$]+\s*,\s*)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\}|[\w$]+)`;
  const stmt = new RegExp(String.raw`\b(import|export)\s+(type\s+)?(${CLAUSE})\s*from\s*['"]([^'"]+)['"]`, 'g');
  for (const m of code.matchAll(stmt)) {
    const [whole, kind, typeOnly, clause, spec] = m;
    spans.push([m.index, m.index + whole.length]);
    if (!isSdkModule(spec) || typeOnly) continue;
    if (kind === 'export') {
      if (clause.startsWith('*') && !/as\s/.test(clause) || SDK_FUNCS.some((f) => new RegExp(String.raw`\b${f}\b`).test(clause))) {
        reexports.push(m.index);
      }
      continue;
    }
    const ns = /\*\s*as\s+([\w$]+)/.exec(clause);
    if (ns) namespaces.add(ns[1]);
    const named = /\{([^}]*)\}/.exec(clause);
    if (named) {
      for (const part of named[1].split(',')) {
        const mm = /^\s*(type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
        if (mm && !mm[1] && SDK_FUNCS.includes(mm[2])) locals.set(mm[3] ?? mm[2], mm[2]);
      }
    }
  }
  const SPEC = String.raw`(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)`;
  for (const m of code.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+)?${SPEC}`, 'g'))) {
    if (isSdkModule(m[2])) namespaces.add(m[1]);
  }
  for (const m of code.matchAll(new RegExp(String.raw`\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+)?${SPEC}`, 'g'))) {
    if (!isSdkModule(m[2])) continue;
    for (const part of m[1].split(',')) {
      const mm = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?/.exec(part);
      if (mm && SDK_FUNCS.includes(mm[1])) locals.set(mm[2] ?? mm[1], mm[1]);
    }
  }
  return { locals, namespaces, spans, reexports };
}

const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nextNonSpace = (code, i) => { while (/\s/.test(code[i] ?? '')) i++; return i; };
const prevNonSpace = (code, i) => { while (i >= 0 && /\s/.test(code[i])) i--; return i; };

/**
 * Every place the SDK is used: `[{ index, name, end }]` where `end` is just past the identifier (and
 * member) so the caller can look for a `(`. Calls by name, uses of an import alias (called or not),
 * `ns.fn` through a namespace, a bare namespace passed around, and `(await import('ai')).fn`.
 */
function findSdkUses(code, bindings) {
  const uses = new Map();
  const add = (index, name, end) => { if (!uses.has(index)) uses.set(index, { index, name, end }); };
  const blanked = (() => {
    let c = code;
    for (const [a, z] of bindings.spans) c = c.slice(0, a) + c.slice(a, z).replace(/[^\n]/g, ' ') + c.slice(z);
    return c;
  })();

  for (const m of blanked.matchAll(new RegExp(String.raw`\b(${BY_NAME.join('|')})\s*[(<]`, 'g'))) {
    add(m.index, m[1], m.index + m[1].length);
  }
  for (const [local, name] of bindings.locals) {
    for (const m of blanked.matchAll(new RegExp(String.raw`(?<![.\w$])${escapeRe(local)}(?![\w$])`, 'g'))) {
      const before = blanked.slice(0, m.index);
      if (/\btypeof\s*$/.test(before)) continue;
      const after = nextNonSpace(blanked, m.index + local.length);
      const prev = prevNonSpace(blanked, m.index - 1);
      if (blanked[after] === ':' && blanked[after + 1] !== ':' && (blanked[prev] === '{' || blanked[prev] === ',')) continue; // an object key
      add(m.index, name, m.index + local.length);
    }
  }
  for (const ns of bindings.namespaces) {
    for (const m of blanked.matchAll(new RegExp(String.raw`(?<![.\w$])${escapeRe(ns)}(?![\w$])`, 'g'))) {
      if (/\btypeof\s*$/.test(blanked.slice(0, m.index))) continue;
      const end = m.index + ns.length;
      const at = nextNonSpace(blanked, end);
      const member = /^\??\.\s*([\w$]+)/.exec(blanked.slice(at)) ?? /^\[\s*['"]([\w$]+)['"]\s*\]/.exec(blanked.slice(at));
      if (!member) {
        add(m.index, `${ns} (the whole module)`, end);
      } else if (SDK_FUNCS.includes(member[1])) {
        add(m.index, member[1], at + member[0].length);
      }
    }
  }
  const chained = new RegExp(String.raw`(?:require|import)\s*\(\s*['"]ai['"]\s*\)\s*\)?\s*\.\s*(${SDK_FUNCS.join('|')})\b`, 'g');
  for (const m of blanked.matchAll(chained)) add(m.index, m[1], m.index + m[0].length);
  return [...uses.values()].sort((x, y) => x.index - y.index);
}

/** `mobile/src` never calls the model; only the client chat plumbing may import these packages. */
function findMobileHits(code) {
  const hits = [];
  const bad = (idx, text) => hits.push({ line: lineOf(code, idx), text });
  const CLAUSE = String.raw`(?:[\w$]+\s*,\s*)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\}|[\w$]+)`;
  const stmt = new RegExp(String.raw`\b(?:import|export)\s+(type\s+)?(${CLAUSE})\s*from\s*['"]([^'"]+)['"]`, 'g');
  for (const m of code.matchAll(stmt)) {
    const [, typeOnly, clause, spec] = m;
    const isAi = spec === 'ai' || spec.startsWith('ai/') || spec.startsWith('@ai-sdk/');
    if (!isAi) continue;
    const chatOk = spec === 'ai' || spec === '@ai-sdk/react';
    if (!chatOk) { bad(m.index, `mobile/src must not import '${spec}': the app never calls the model`); continue; }
    if (typeOnly && spec === 'ai') continue;
    const named = /\{([^}]*)\}/.exec(clause);
    const rest = clause.replace(/\{[^}]*\}/, '').replace(/,/g, '').trim();
    const names = named ? named[1].split(',').map((p) => /^\s*(?:type\s+)?([\w$]+)/.exec(p)?.[1]).filter(Boolean) : [];
    const typeNames = named ? named[1].split(',').filter((p) => /^\s*type\s/.test(p)).length : 0;
    if (rest || (named && names.some((n, k) => !MOBILE_CHAT_NAMES.has(n) && !(typeNames && /^\s*type\s/.test(named[1].split(',')[k] ?? ''))))) {
      bad(m.index, `mobile/src may import only ${[...MOBILE_CHAT_NAMES].join(', ')} from '${spec}' (client chat plumbing); found \`${clause.replace(/\s+/g, ' ').slice(0, 60)}\``);
    }
  }
  for (const m of code.matchAll(/\b(?:require|import)\s*\(\s*['"](ai|ai\/[^'"]*|@ai-sdk\/[^'"]+)['"]/g)) {
    bad(m.index, `mobile/src must not load '${m[1]}' with require() or import(): the app never calls the model`);
  }
  return hits;
}

const JSON_ANSWER = /\.json\s*\(|\baiPausedResponse\s*\(|\bpersonLeftResponse\s*\(|\bnew\s+Response\s*\(\s*JSON\.stringify\s*\(/;
const ROUTE_FILE = /^app\/.*\/route\.[cm]?[jt]sx?$/;
const OBJECT_OR_TEXT = 'loggedGenerate(?:Object|Text)';

/** Every `try { } catch { }` in `code`: the span of the try body and the text of the catch body. */
function tryBlocks(code) {
  const out = [];
  for (const m of code.matchAll(/\btry\s*\{/g)) {
    const open = m.index + m[0].length - 1;
    const close = matchClose(code, open);
    if (close < 0) continue;
    let i = close + 1;
    while (/\s/.test(code[i] ?? '')) i++;
    if (!code.startsWith('catch', i)) continue;
    i += 'catch'.length;
    while (/\s/.test(code[i] ?? '')) i++;
    if (code[i] === '(') {
      const end = matchClose(code, i);
      if (end < 0) continue;
      i = end + 1;
      while (/\s/.test(code[i] ?? '')) i++;
    }
    if (code[i] !== '{') continue;
    const catchClose = matchClose(code, i);
    if (catchClose < 0) continue;
    out.push({ start: open, end: close, catchBody: code.slice(i + 1, catchClose) });
  }
  return out;
}

/** A catch answers: it builds a JSON response, and is not only a rethrow. */
// A catch answers when it builds a JSON answer, or returns anything of its own: a value the caller
// handles (`return null`), or a local helper that builds the answer (`return errorResponse(err)`). The
// one return it may not make is a bare non-JSON `new Response(...)`. A catch that only rethrows, or
// returns nothing, does not answer.
const RETURNS_OWN = /\breturn\s+(?!new\s+Response\s*\((?!\s*JSON\.stringify\s*\())(?!undefined\b)(?!void\b)(?!\(\s*(?:undefined|void\s+0)\s*\))[^\s;}]/;

/**
 * `body` with the inside of every nested function blanked (#4523): `=> { ... }` and
 * `function (...) { ... }`. A `return` or a `.json(` in a callback is that callback's, not the catch's
 * own answer. An arrow with an expression body has no braces and no `return` to hide.
 */
function withoutNestedFunctions(body) {
  let code = maskLiterals(body);
  for (;;) {
    const arrow = /=>\s*\{/.exec(code);
    const first = [arrow && { index: arrow.index, open: arrow.index + arrow[0].length - 1 }, nextFunction(code), nextMethod(code)]
      .filter(Boolean)
      .sort((a, b) => a.index - b.index);
    const hit = first[0];
    if (!hit) return code;
    const close = matchClose(code, hit.open);
    if (close < 0) return code.slice(0, hit.index);
    code = `${code.slice(0, hit.index)} ${code.slice(close + 1)}`;
  }
}

/**
 * The next `function` keyword that starts a function: `{ index, open }` with `open` at its body brace.
 * A property called `function` (`call.function.name`, an OpenAI-style tool call) is not one, and
 * the body is the brace after the balanced parameter list, not the first brace after the word, so
 * a default (`a = { b: 1 }`) or a typed parameter (`a: { b: number }`) is not taken for the body.
 */
function nextFunction(code) {
  for (const m of code.matchAll(/(?<![.\w$])function\b\s*\*?\s*[\w$]*\s*(?:<[^(){};]*>)?\s*\(/g)) {
    const end = matchClose(code, m.index + m[0].length - 1);
    if (end < 0) continue;
    let k = end + 1;
    while (/\s/.test(code[k] ?? '')) k++;
    let i = code[k] === '{' ? k : -1;
    if (code[k] === ':') {
      // A return type may hold braces of its own (`): { ok: boolean } {`, `): Promise<{ a: 1 }> {`):
      // a brace group followed by more type or by another brace is type, the last one is the body.
      i = code.indexOf('{', k);
      while (i >= 0) {
        const close = matchClose(code, i);
        if (close < 0) break;
        let j = close + 1;
        while (/\s/.test(code[j] ?? '')) j++;
        const next = '{|&[>'.includes(code[j] ?? ';') ? code.indexOf('{', close + 1) : -1;
        if (next < 0) break;
        i = next;
      }
    }
    if (i >= 0) return { index: m.index, open: i };
  }
  return null;
}

const NOT_A_METHOD = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'await', 'typeof', 'void', 'new']);

/** The next object-literal / class method `name(...) {` (also `async`, `get`, `set`): `{ index, open }`. */
function nextMethod(code) {
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (NOT_A_METHOD.has(m[1])) continue;
    const paren = m.index + m[0].length - 1;
    const end = matchClose(code, paren);
    if (end < 0) continue;
    let i = end + 1;
    while (/\s/.test(code[i] ?? '')) i++;
    if (code[i] === '{') return { index: m.index, open: i };
  }
  return null;
}

/**
 * `code` with the inside of string literals and the text of template literals replaced by spaces
 * (quotes, newlines and length kept, so offsets and line numbers hold). A template's `${ ... }`
 * holes are code and are masked the same way, recursively. Regex literals are not recognised:
 * that is the same limit `matchClose` has, pinned by a test so a change is deliberate.
 */
function maskLiterals(code) {
  let out = '';
  let i = 0;
  const blank = (t) => t.replace(/[^\n]/g, ' ');
  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      const end = skipString(code, i, ch);
      out += ch + blank(code.slice(i + 1, end)) + (end < code.length ? code[end] : '');
      i = end + 1;
    } else if (ch === '`') {
      const end = skipTemplate(code, i);
      let j = i + 1;
      let t = '`';
      while (j < end) {
        if (code[j] === '\\') { t += blank(code.slice(j, j + 2)); j += 2; }
        else if (code[j] === '$' && code[j + 1] === '{') {
          const c = matchClose(code, j + 1);
          if (c < 0 || c > end) { t += blank(code.slice(j, end)); j = end; break; }
          t += '${' + maskLiterals(code.slice(j + 2, c)) + '}';
          j = c + 1;
        } else { t += blank(code[j]); j++; }
      }
      out += t + (end < code.length ? code[end] : '');
      i = end + 1;
    } else { out += ch; i++; }
  }
  return out;
}
const catchAnswers = (body) => {
  const own = withoutNestedFunctions(body);
  return JSON_ANSWER.test(own) || RETURNS_OWN.test(own);
};

/**
 * The function bodies in `code` that carry a name: `const f = async (...) => {`, `function f(...) {`.
 * `[{ name, declAt, open, close }]`, where `declAt` is where the declaration starts and `open`/`close`
 * are the braces of the body. A parameter list or a return type may hold parentheses, generics and
 * braces (`async function ask(x = f()): Promise<{ a: string }> {`), so the body is found by walking
 * past the balanced parameter list and then to the first `{` outside any `<...>`.
 */
function namedFunctions(code) {
  const out = [];
  const bodyOpen = (from) => {
    let angle = 0;
    for (let i = from; i < code.length; i++) {
      const ch = code[i];
      if (ch === '<') angle++;
      else if (ch === '>' && code[i - 1] !== '=') angle = Math.max(0, angle - 1);
      else if (ch === '{' && angle === 0) return i;
      else if (ch === ';' && angle === 0) return -1;
    }
    return -1;
  };
  for (const m of code.matchAll(/\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>(]*>)?\s*\(/g)) {
    const paren = m.index + m[0].length - 1;
    const end = matchClose(code, paren);
    if (end < 0) continue;
    const open = bodyOpen(end + 1);
    const close = open < 0 ? -1 : matchClose(code, open);
    if (close >= 0) out.push({ name: m[1], declAt: m.index, open, close });
  }
  for (const m of code.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:<[^>(]*>\s*)?(\(|[A-Za-z_$][\w$]*\s*=>)/g)) {
    let arrowAt;
    if (m[2] === '(') {
      const paren = m.index + m[0].length - 1;
      const end = matchClose(code, paren);
      if (end < 0) continue;
      arrowAt = code.indexOf('=>', end);
      if (arrowAt < 0 || /[;{}]/.test(code.slice(end + 1, arrowAt).replace(/<[^>]*>|\{[^}]*\}/g, ''))) continue;
    } else {
      arrowAt = m.index + m[0].length - 2;
    }
    let i = arrowAt + 2;
    while (/\s/.test(code[i] ?? '')) i++;
    if (code[i] !== '{') continue;
    const close = matchClose(code, i);
    if (close >= 0) out.push({ name: m[1], declAt: m.index, open: i, close });
  }
  return out;
}

/**
 * Rule 5: each `await loggedGenerateObject(` / `await loggedGenerateText(` in a route sits in a try whose
 * catch answers (builds JSON, or returns a value or a local helper's answer), has `.catch(` on the call
 * itself, or is in a local helper called inside such a try. A call that is
 * `return`ed without `await` inside a try is not covered by that try (the rejection happens after the
 * function has left it), so it is its own hit.
 *
 * STILL CANNOT CATCH (rule 5 is a regex over text, not a flow analysis): the string `'.json('` quoted
 * inside a catch that answers nothing; a catch that answers only on one branch and rethrows on another
 * (`catch (e) { if (x) return Response.json(...); throw e }`); a call whose promise is stored and awaited
 * elsewhere; a helper passed around by reference rather than called by name. Comments are stripped
 * first, so prose does not count.
 */
function findCatchHits(code) {
  const hits = [];
  const tries = tryBlocks(code);
  const answering = tries.filter((t) => catchAnswers(t.catchBody));
  const guarded = (at) => answering.some((t) => at > t.start && at < t.end);
  const functions = namedFunctions(code);
  for (const m of code.matchAll(new RegExp(String.raw`\b(await|return)\s+(${OBJECT_OR_TEXT})\s*[(<]`, 'g'))) {
    const call = m[2];
    if (m[1] === 'return' && tries.some((t) => m.index > t.start && m.index < t.end)) {
      hits.push({ line: lineOf(code, m.index), text: `${call}( is returned without \`await\` inside a try: its rejection happens after the try is left, so the catch never answers it (use \`return await\`)` });
      continue;
    }
    if (guarded(m.index)) continue;
    // `await loggedGenerateObject(...).catch(...)`: the rejection is handled on the spot.
    const callOpen = code.indexOf('(', m.index + m[0].length - 1);
    const callClose = callOpen < 0 ? -1 : matchClose(code, callOpen);
    if (callClose >= 0 && /^\s*\.catch\s*\(/.test(code.slice(callClose + 1))) continue;
    // Inside a named local helper: the helper's callers are held to the rule instead.
    let covered = false;
    for (const h of functions) {
      if (m.index < h.open || m.index > h.close) continue;
      const calls = [...code.matchAll(new RegExp(String.raw`\b${h.name}\s*\(`, 'g'))].filter((c) => c.index > h.close || (c.index < h.declAt));
      if (calls.length > 0 && calls.every((c) => guarded(c.index))) covered = true;
    }
    if (!covered) {
      hits.push({ line: lineOf(code, m.index), text: `${call}( is awaited outside a try whose catch answers: a thrown NoObjectGeneratedError or APICallError would reach the client as a bodiless 500. Accepted: a catch that builds JSON (.json( / aiPausedResponse( / personLeftResponse( / new Response(JSON.stringify(), a catch that returns a value or a local helper's answer, or .catch( on the call itself. Not accepted: a catch that only rethrows or returns nothing, or returns a non-JSON new Response(` });
    }
  }
  return hits;
}


/**
 * The hits in one file: `[{ line, text }]`. `sections` is the table's keys; `rel` the repo-relative
 * path with forward slashes.
 */
function findHits(raw, rel, sections) {
  const hits = [];
  const code = stripComments(raw);

  if (GENAI_IMPORT.test(code) && rel !== GENAI_ALLOWED) {
    const at = code.search(GENAI_IMPORT);
    hits.push({ line: lineOf(code, at), text: `@google/genai is imported only by ${GENAI_ALLOWED}` });
  }
  // The wrappers live here; it is the one file that calls the SDK bare.
  if (rel === INSTRUMENT) return hits;
  if (rel.startsWith('mobile/src/')) hits.push(...findMobileHits(code));

  if (ROUTE_FILE.test(rel)) hits.push(...findCatchHits(code));

  const wrappers = [];
  for (const m of code.matchAll(WRAPPER_CALL)) {
    const open = code.indexOf('(', m.index + m[1].length);
    const close = matchClose(code, open);
    if (close < 0) continue;
    const args = splitTopLevel(code.slice(open + 1, close));
    // Only what follows the first (meta) argument counts as inside the wrapper.
    const secondAt = args.length > 1 ? open + 1 + args[1].start : close;
    wrappers.push({ name: m[1], start: m.index, open, close, secondAt });
    const meta = args[0]?.text ?? '';
    const section = sectionExpression(meta);
    if (section == null) {
      hits.push({ line: lineOf(code, m.index), text: `${m[1]}(...) names no \`section:\`` });
      continue;
    }
    const literals = [...section.matchAll(/'([^']*)'|"([^"]*)"/g)].map((l) => l[1] ?? l[2]);
    // One literal, or `condition ? 'a' : 'b'` (the condition is any expression without a quote).
    const LIT = String.raw`(?:'[^']*'|"[^"]*")`;
    const shapeOk = new RegExp(`^${LIT}$|^[^'"?]+\\?\\s*${LIT}\\s*:\\s*${LIT}$`).test(section);
    if (literals.length === 0 || !shapeOk) {
      hits.push({ line: lineOf(code, m.index), text: `${m[1]}(...) section must be a string literal from AI_SECTIONS, found \`${section.slice(0, 60)}\`` });
      continue;
    }
    for (const lit of literals) {
      if (!sections.includes(lit)) {
        hits.push({ line: lineOf(code, m.index), text: `section '${lit}' is not in AI_SECTIONS (${INSTRUMENT})` });
      }
    }
    // The stream wrapper takes the call's params directly, and must not carry its own settings either.
    if (m[1] === 'loggedStreamText' && args[1]) {
      const entries = objectEntries(args[1].text);
      for (const e of entries ?? []) {
        if (BANNED_KEYS.includes(e.key)) hits.push({ line: lineOf(code, m.index), text: `${m[1]}(...) passes its own \`${e.key}\`: settings come from AI_SECTIONS` });
      }
    }
  }

  const bindings = readSdkBindings(code);
  for (const at of bindings.reexports) {
    hits.push({ line: lineOf(code, at), text: 'an SDK function is re-exported here; only lib/ai/instrument.ts may do that' });
  }
  for (const use of findSdkUses(code, bindings)) {
    const line = lineOf(code, use.index);
    const inside = wrappers.some((w) => use.index > w.secondAt && use.index < w.close);
    const after = nextNonSpace(code, skipGenerics(code, use.end));
    const isCall = code[after] === '(';
    if (!inside) {
      hits.push({ line, text: `${use.name}${isCall ? '(' : ''} ${isCall ? 'called' : 'used'} outside a logged wrapper callback (loggedGenerateObject / loggedGenerateText / loggedStreamText)` });
    }
    if (!isCall) continue;
    const close = matchClose(code, after);
    if (close < 0) continue;
    const first = splitTopLevel(code.slice(after + 1, close))[0]?.text ?? '';
    const entries = objectEntries(first);
    if (!entries) {
      hits.push({ line, text: `${use.name}( takes its options as a literal object, so the rule can read them; found \`${first.trim().slice(0, 40)}\`` });
      continue;
    }
    for (const e of entries) {
      if (e.key === '<computed>') hits.push({ line, text: `${use.name}( has a computed option key, which the rule cannot read` });
      else if (BANNED_KEYS.includes(e.key)) hits.push({ line, text: `${use.name}( passes its own \`${e.key}\`: settings come from AI_SECTIONS via the wrapper's \`...settings\`` });
    }
  }
  return hits;
}

module.exports = { findHits, readSectionNames };

if (require.main === module) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg > -1 ? path.resolve(process.argv[rootArg + 1]) : path.resolve(__dirname, '..');
  runMain(async () => {
    const instrumentPath = path.join(root, INSTRUMENT);
    const sections = fs.existsSync(instrumentPath) ? readSectionNames(fs.readFileSync(instrumentPath, 'utf8')) : null;
    if (!sections || sections.length === 0) {
      console.error(`check-ai-call-sites: could not read AI_SECTIONS from ${INSTRUMENT} — the table moved or changed shape.`);
      process.exit(1);
    }
    const files = [...rootFiles(root), ...DIRS.flatMap((d) => walk(path.join(root, d), []))];
    const contents = await readFilesUtf8(files);
    const found = [];
    files.forEach((full, k) => {
      const rel = path.relative(root, full).split(path.sep).join('/');
      for (const h of findHits(contents[k], rel, sections)) found.push(`${rel}:${h.line}: ${h.text}`);
    });
    if (found.length > 0) {
      console.error('Model calls must go through a logged wrapper under a section from AI_SECTIONS (lib/ai/instrument.ts):');
      found.forEach((f) => console.error('  ' + f));
      process.exit(1);
    }
    console.log(`check-ai-call-sites: OK — ${files.length} files scanned, ${sections.length} sections, every model call is wrapped and named.`);
  });
}
