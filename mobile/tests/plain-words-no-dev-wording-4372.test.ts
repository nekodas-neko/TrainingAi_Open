import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const { stripComments } = createRequire(import.meta.url)('../../scripts/lib/strip-comments.js') as {
  stripComments: (text: string) => string;
};

// #4372: a person never reads developer wording (development build, Metro, bundler, native module).
// Developer detail goes to the error report, not the screen.

const DEVELOPER_WORDING = /development build|dev build|metro|bundler|rebuild the app|native module/i;

function sourceFiles(dir: URL): URL[] {
  const files: URL[] = [];
  for (const name of readdirSync(dir)) {
    const child = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? '/' : ''), dir);
    if (name === '__tests__' || name === 'node_modules' || name === '__check_fixture__') continue;
    if (child.pathname.endsWith('/')) files.push(...sourceFiles(child));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(child);
  }
  return files;
}

/** Quoted strings and template text only: comments and regex literals are not read by a person. */
function stringLiterals(text: string): string[] {
  const withoutComments = stripComments(text);
  const found: string[] = [];
  for (const match of withoutComments.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) {
    found.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return found;
}

test('no string a person can read under mobile/src mentions a development build or the bundler', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders: string[] = [];
  for (const file of sourceFiles(root)) {
    for (const literal of stringLiterals(readFileSync(file, 'utf8'))) {
      if (DEVELOPER_WORDING.test(literal)) offenders.push(`${file.pathname.split('/src/')[1]}: ${literal}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('the start-up screen reports the missing storage module instead of showing it', () => {
  const src = readFileSync(new URL('../src/app/providers/LocalStorageProvider.tsx', import.meta.url), 'utf8');
  assert.match(src, /reportError\(reason\)/);
});

// Review round 1: a module the install is missing cannot come back by reopening the app, so the two
// messages for that case must not offer it. Only an update can help.
test('a missing module is answered with "update", never "reopen"', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  for (const path of ['app/providers/LocalStorageProvider.tsx', 'features/account/useAccount.ts']) {
    const sentence = read(path).match(/'[^'\n]*not (?:be opened|available) on this install[^'\n]*'/)?.[0] ?? '';
    assert.match(sentence, /Update TrainingAi to the latest version/, path);
    assert.doesNotMatch(sentence, /open it again|reopen/i, path);
  }
});
