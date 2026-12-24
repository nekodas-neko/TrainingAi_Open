// #5099: a program save the server refused keeps the person's edits in the editor, laid over the
// program as it now is. The real editor, draft hook, store and queue run. Made-up values.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { here, loadDom } from './fixtures/dom-harness.ts';

const editor = here('../../src/features/programs/ProgramEditor.tsx');
const hook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const real = (from: string) =>
  from === 'react' ||
  from === './editor-model' ||
  from.startsWith('@trainingai/shared/') ||
  from.startsWith('../workouts/data/draft-rules') ||
  from.startsWith('../workouts/data/program-merge') ||
  from === '../workouts/data/useWorkoutDraft';
const special: Record<string, string> = {
  useWorkoutResource: `() => ({ data: null })`,
  useWorkoutContext: `() => ({ invalidate: () => {} })`,
  useWorkoutAction: `() => { const [error, setError] = React.useState(null); return { busy: false, error, message: null, run: async (action) => { setError(null); try { await action(); } catch (e) { setError(e.message); } } }; }`,
  randomUUID: `() => '10000000-0000-4000-8000-000000000099'`,
  capitalize: `(x) => x`,
  scheduleModeLine: `() => ''`,
  WorkoutLayout: `({ children, footer }) => React.createElement('main', null, children, footer)`,
  AppButton: `({ title, onPress }) => React.createElement('button', { onClick: onPress }, title)`,
  Notice: `({ message }) => React.createElement('p', null, message)`,
  TextField: `({ value, onChangeText }) => { globalThis.__type = onChangeText; return React.createElement('span', { id: 'name' }, value); }`,
};
const names = new Map<string, Set<string>>();
for (const [, clause, from] of readFileSync(fileURLToPath(editor), 'utf8').matchAll(
  /^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)';/gm,
)) {
  if (real(from)) continue;
  const set = new Set<string>();
  for (const part of clause.split(',').map((x) => x.trim()).filter(Boolean))
    if (!part.startsWith('type ')) set.add(part.split(/\s+as\s+/)[0]);
  names.set(`${editor}|${from}`, set);
}
const dom = await loadDom([
  { from: hook, to: here('./workout-draft-stubs.ts'), specifiers: ['./WorkoutDataProvider', '../../../core/reporting/index.ts'] },
]);
(globalThis as any).__react = await import('react');
registerHooks({
  resolve(specifier, context, next) {
    const key = `${context.parentURL}|${specifier}`;
    if (names.has(key)) return { url: `stub:${encodeURIComponent(key)}`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('stub:')) return next(url, context);
    const source = [
      `const React = globalThis.__react;`,
      ...[...names.get(decodeURIComponent(url.slice(5)))!].map(
        (n) => `export const ${n} = ${special[n] ?? (/^[A-Z]/.test(n) ? '() => null' : '({})')};`,
      ),
    ].join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});
const { ProgramEditor } = await import(editor);
const { state } = await import('./fixtures/workout-draft-stubs.ts');
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { programSpec } = await import('../src/features/workouts/data/models.ts');
const { ApiError } = await import('../src/features/account/api/client.ts');

const program = (name: string, lift: string, n: number) => ({
  id: '10000000-0000-4000-8000-000000000001',
  userId: 'one',
  name,
  isActive: false,
  phaseMode: 'manual',
  updatedAt: `2030-01-01T00:00:0${n}.000Z`,
  sessions: [
    {
      id: '10000000-0000-4000-8000-000000000002',
      name: 'Upper',
      position: 0,
      exercises: [{ id: '10000000-0000-4000-8000-000000000003', exerciseName: lift, position: 0 }],
    },
  ],
});
let shown: ReturnType<typeof program>;
let closed = 0;
let cleared = 0;
const render = () =>
  dom.act(async () => {
    dom.root.render(dom.h(ProgramEditor, { program: shown, onClose: () => void closed++ }));
    await dom.wait(10);
  });
after(() => dom.act(async () => dom.root.render(null)));

test('a refused save keeps the edit over the server’s program, through a later refresh, and saves both', async () => {
  let server: any = program('Made-up plan', 'Bench press', 1);
  let version = 1;
  const disk = new Map<string, string>();
  const resources = new WorkoutResources(
    {
      get: async (key: string) => disk.get(key) ?? null,
      set: async (key: string, value: string) => void disk.set(key, value),
      remove: async (key: string) => void disk.delete(key),
    },
    {
      origin: 'https://made-up.test',
      userId: 'one',
      timezone: 'Australia/Brisbane',
      get: async () => ({ programs: [structuredClone(server)] }),
      post: async (_path: string, body: any) => {
        if (body.editedFrom !== server.updatedAt) throw new ApiError(409, 'program_changed');
        server = { ...body.program, userId: 'one', updatedAt: program('', '', ++version).updatedAt };
        return { ok: true, program: structuredClone(server) };
      },
    },
    () => 1000,
    () => '10000000-0000-4000-8000-000000000050',
  );
  await resources.load(programSpec);
  const changes = resources.changes;
  const row = () => (changes.data(programSpec.path) as any).programs[0];
  state.resources = {
    connection: { origin: 'https://made-up.test', userId: 'one' },
    draft: async () => null,
    draftClearCount: () => 0,
    saveDraft: async () => {},
    clearDraft: async () => void cleared++,
    changes,
  };
  shown = row();
  // What the screen does: the editor is given the store's row whenever it changes.
  changes.subscribe(() => {
    if (changes.getSnapshot().programs && row() !== shown) {
      shown = row();
      void render();
    }
  });
  await render();
  // Changed somewhere this phone has not read.
  server = { ...program('Renamed elsewhere', 'Incline press', ++version), name: 'Renamed elsewhere' };
  const name = () => document.getElementById('name')!.textContent;
  const save = () =>
    dom.act(async () => {
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'Save program')!.click();
      await dom.wait(80);
    });
  await dom.act(async () => (globalThis as any).__type('Renamed here'));
  await save();
  assert.equal(closed, 0, 'the editor stays open');
  assert.equal(cleared, 0, 'the draft stays');
  assert.match(document.querySelector('p')!.textContent!, /changed elsewhere/);
  assert.equal(name(), 'Renamed here', 'the person’s edit is still shown');
  await dom.act(async () => {
    await changes.mergeRemote(programSpec.path, { programs: [structuredClone(server)] }, changes.revision(programSpec.path));
    await dom.wait(20);
  });
  assert.equal(name(), 'Renamed here', 'and after a refresh');
  await save();
  assert.equal(closed, 1);
  assert.equal(server.name, 'Renamed here');
  assert.equal(server.sessions[0].exercises[0].exerciseName, 'Incline press', 'over the current program');
});
