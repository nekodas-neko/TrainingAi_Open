import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { TRIALS } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews, viewKey } from '../src/features/trials/data/trial-resources.ts';

/**
 * Drift guard: every saved view a Trial screen reads (through `useTrialResource`, in the screen or in any
 * Trial file it imports) must be forgotten when the Trial is switched off, so it appears in that Trial's
 * `TRIAL_VIEWS` entry. Three kinds of read are exempt, and only these:
 *  - memory-only: the spec saves nothing (`cache` says no) or the screen reads it with `dropOnLeave`;
 *  - the app's own view: the same saved key a screen outside the Trials reads, which a Trial leaves as it found it;
 *  - a read whose key the Trial builds itself (a spec spread with its own query) is checked by path alone.
 *
 * What it does not follow: shared components outside `features/trials/`, and any saved read not made through
 * `useTrialResource`. The last test below fails on a direct `useWorkoutResource(` call in a Trial file.
 */
const root = join(import.meta.dirname, '..');
const srcDir = join(root, 'src');
const app = readFileSync(join(srcDir, 'app/trial-screens.ts'), 'utf8');

const resolveModule = (from: string, spec: string) => {
  const base = join(dirname(from), spec);
  return [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((candidate) => existsSync(candidate)) ?? null;
};

function importsOf(source: string, file: string) {
  const map = new Map<string, { module: string; name: string }>();
  for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'/g)) {
    const module = resolveModule(file, match[2]);
    if (!module) continue;
    for (const part of match[1].split(',')) {
      const piece = part.trim();
      if (!piece || piece.startsWith('type ')) continue;
      const [name, , alias] = piece.split(/\s+/);
      map.set(alias ?? name, { module, name });
    }
  }
  return map;
}

/** The source of a call's first argument, up to the comma or closing bracket that ends it. */
function firstArgument(source: string, from: number) {
  let depth = 0;
  let end = from;
  for (; end < source.length; end++) {
    const char = source[end];
    if ('({['.includes(char)) depth++;
    else if (')}]'.includes(char)) {
      if (depth === 0) break;
      depth--;
    } else if (char === ',' && depth === 0) break;
  }
  return source.slice(from, end).trim();
}

type Spec = { path: string; query?: Record<string, string>; cache?: (data: never) => boolean };
const UUID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const ARGUMENTS: unknown[][] = [[], [UUID], [UUID, '2026-01-15'], ['2026-01-15'], ['2026-01-15', '2026-01-16'], ['x'], ['x', 'y'], [1], [{ start: '2026-01-15', end: '2026-01-16' }]];

function toSpec(exported: unknown): Spec | null {
  if (typeof exported !== 'function') return (exported as Spec | undefined)?.path ? (exported as Spec) : null;
  for (const args of ARGUMENTS) {
    try {
      const made = (exported as (...a: unknown[]) => Spec)(...args);
      if (made?.path) return made;
    } catch {
      // try the next shape of arguments
    }
  }
  return null;
}

const keyOf = (spec: Pick<Spec, 'path' | 'query'>) => JSON.stringify([spec.path, Object.entries(spec.query ?? {}).sort()]);
const savesNothing = (spec: Spec) => {
  if (typeof spec.cache !== 'function') return false;
  try {
    return spec.cache(null as never) === false;
  } catch {
    return false;
  }
};

type Read = { name: string; spec: Spec; override: boolean; memoryOnly: boolean; inTrials: boolean };

async function readsOf(screenFile: string): Promise<{ reads: Read[]; unresolved: string[] }> {
  const reads: Read[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  const stack = [screenFile];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    const imports = importsOf(source, file);
    for (const call of source.matchAll(/useTrialResource\(/g)) {
      const at = call.index! + call[0].length;
      const argument = firstArgument(source, at);
      const override = argument.startsWith('{');
      let name = /^(?:\{\s*\.\.\.)?([A-Za-z_][\w.]*)/.exec(argument)![1];
      // A local that holds a spec (`const spec = friendLiftsSpec(id)`): follow it to the factory.
      const local = new RegExp(`const ${name} = ([A-Za-z_][\\w.]*)\\(`).exec(source);
      if (!imports.has(name.split('.')[0]) && local) name = local[1];
      const [head, ...rest] = name.split('.');
      const imported = imports.get(head);
      if (!imported) {
        unresolved.push(`${name} in ${file}`);
        continue;
      }
      const module = (await import(imported.module)) as Record<string, unknown>;
      let exported: unknown = module[imported.name];
      for (const key of rest) exported = (exported as Record<string, unknown>)[key];
      const spec = toSpec(exported);
      if (!spec) {
        unresolved.push(`${name} in ${file}`);
        continue;
      }
      const tail = source.slice(at, source.indexOf(';', at));
      reads.push({
        name,
        spec,
        override,
        memoryOnly: savesNothing(spec) || /dropOnLeave:\s*true/.test(tail),
        inTrials: imported.module.includes('/features/trials/'),
      });
    }
    for (const next of source.matchAll(/from '(\.[^']+)'/g)) {
      const module = resolveModule(file, next[1]);
      if (module?.includes('/features/trials/')) stack.push(module);
    }
  }
  return { reads, unresolved };
}

/** The keys the app itself reads: every spec its own feature modules (outside the Trials) export. */
async function appKeys() {
  const keys = new Set<string>();
  const features = join(srcDir, 'features');
  for (const feature of readdirSync(features)) {
    if (feature === 'trials') continue;
    const dataDir = join(features, feature, 'data');
    if (!existsSync(dataDir)) continue;
    for (const name of readdirSync(dataDir).filter((file) => file.endsWith('.ts'))) {
      let module: Record<string, unknown>;
      try {
        module = (await import(join(dataDir, name))) as Record<string, unknown>;
      } catch {
        continue;
      }
      const visit = (value: unknown, depth: number) => {
        const spec = toSpec(value);
        if (spec) keys.add(keyOf(spec));
        else if (depth === 0 && value && typeof value === 'object') for (const inner of Object.values(value)) visit(inner, 1);
      };
      for (const [exportName, value] of Object.entries(module)) if (/Spec/.test(exportName)) visit(value, 0);
    }
  }
  return keys;
}

const screenFileOf = (screen: string) => {
  const match = new RegExp(`'${screen}': \\(\\) =>\\s*\\(require\\('[^']*/(\\w+)'\\)`).exec(app);
  assert.ok(match, `${screen} is routed in trial-screens.ts`);
  return join(srcDir, 'features/trials/screens', `${match[1]}.tsx`);
};

type View = ReturnType<(typeof TRIAL_VIEWS)[keyof typeof TRIAL_VIEWS]>[number];
const covers = (view: View, read: Read) => {
  if (view.path !== read.spec.path) return false;
  if (read.override) return true;
  if (view.queryMatches) return view.queryMatches(read.spec.query ?? {});
  if (view.query) return keyOf({ path: view.path, query: view.query }) === keyOf(read.spec);
  return true;
};

test('every saved view a Trial reads is forgotten with it, or is memory-only, or is the app’s own', async () => {
  const owned = await appKeys();
  assert.ok(owned.size > 20, 'the app’s own views are found');
  const missing: string[] = [];
  const unresolved: string[] = [];
  let checked = 0;
  for (const trial of TRIALS) {
    const { reads, unresolved: lost } = await readsOf(screenFileOf(trial.screen));
    unresolved.push(...lost.map((entry) => `${trial.id}: ${entry}`));
    const views = TRIAL_VIEWS[trial.id as keyof typeof TRIAL_VIEWS]();
    for (const read of reads) {
      checked++;
      if (read.memoryOnly) continue;
      if (!read.override && owned.has(keyOf(read.spec))) continue;
      if (views.some((view) => covers(view, read))) continue;
      missing.push(`${trial.id} reads ${read.name} (${read.spec.path}) and does not forget it`);
    }
  }
  assert.ok(checked > 150, `the reads are found (${checked})`);
  assert.deepEqual(unresolved, [], 'every read resolves to a spec, so none escapes the guard');
  assert.deepEqual(missing, []);
});

test('the guard fails when a view is left out of an entry', async () => {
  const { reads } = await readsOf(screenFileOf('more-trial-send-to-several'));
  const received = reads.find((read) => read.spec.path === '/api/trainer/assigned-to-me');
  assert.ok(received, 'Send one program to several reads the received list');
  assert.equal(received.memoryOnly, false);
  assert.ok(!(await appKeys()).has(keyOf(received.spec)), 'it is not the app’s own view');
  assert.ok(TRIAL_VIEWS['send-to-several']().some((view) => covers(view, received)));
  assert.ok(!([] as View[]).some((view) => covers(view, received)), 'with the entry empty, nothing covers the read');
});

// #4932 item 11: a view picked by a predicate is told apart by its name, never by "it has a predicate".
test('every view a Trial forgets has a distinct key, and a predicate always has a name', () => {
  for (const trial of TRIALS) {
    const views = TRIAL_VIEWS[trial.id as keyof typeof TRIAL_VIEWS]();
    for (const view of views) if (view.queryMatches) assert.ok(view.matchName, `${trial.id}: a predicate on ${view.path} has no name`);
    const keys = views.map(viewKey);
    assert.equal(new Set(keys).size, keys.length, `${trial.id} lists two views with one key`);
  }
});

test('two differently named predicates on one path are two views', () => {
  const a = { path: '/api/x', queryMatches: (q: Record<string, string>) => q.days === '7', matchName: 'days-7' };
  const b = { path: '/api/x', queryMatches: (q: Record<string, string>) => q.days === '9', matchName: 'days-9' };
  assert.notEqual(viewKey(a), viewKey(b));
  assert.equal(viewKey(a), viewKey({ ...a }), 'the same name is the same view');
});

test('forgetting a Trial keeps a predicate view another Trial still reads only when it is the same predicate', async () => {
  const sleep = TRIAL_VIEWS['late-sessions']().find((view) => view.queryMatches)!;
  const forgotten: unknown[][] = [];
  const resources = { forgetViews: async (views: unknown[]) => void forgotten.push(views) };
  await forgetTrialViews(resources, 'late-sessions', ['day-notes']);
  assert.ok(sleep.matchName);
  assert.deepEqual(forgotten, [], 'day-notes reads the same 56-night view, so it stays');
  await forgetTrialViews(resources, 'late-sessions', []);
  assert.equal(forgotten.length, 1);
});

/** Every .ts/.tsx file under a folder. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.name === '__check_fixture__' ? [] : entry.isDirectory() ? filesUnder(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : [],
  );
}

/** Source with comments blanked by the shared walker. Strings are kept, so a string naming the call counts too. */
const { stripComments } = createRequire(import.meta.url)('../../scripts/lib/strip-comments.js') as {
  stripComments: (source: string) => string;
};

const directReads = (files: Record<string, string>) =>
  Object.entries(files)
    .filter(([file, source]) => !file.endsWith('/useTrialResource.ts') && /\buseWorkoutResource\s*\(/.test(stripComments(source)))
    .map(([file]) => file);

test('no Trial file reads a saved view directly, so the guard above sees every read', () => {
  const files = Object.fromEntries(filesUnder(join(srcDir, 'features/trials')).map((file) => [file, readFileSync(file, 'utf8')]));
  assert.ok(Object.keys(files).length > 50, 'the Trial files are found');
  assert.deepEqual(directReads(files), []);
});

test('the direct-read check fails on a call, and ignores a comment', () => {
  const screen = '/x/features/trials/screens/A.tsx';
  assert.deepEqual(directReads({ [screen]: 'const r = useWorkoutResource(spec);' }), [screen]);
  assert.deepEqual(directReads({ [screen]: '// useWorkoutResource(spec)\n/* useWorkoutResource( */ const a = 1;' }), []);
  assert.deepEqual(directReads({ '/x/features/trials/data/useTrialResource.ts': 'useWorkoutResource(spec)' }), []);
});
