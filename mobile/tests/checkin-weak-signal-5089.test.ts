import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5089: on a weak signal the morning check-in could not be saved until both server reads answered.
// The real sheet and draft hook run here; only the sleep card waits. Every value is made up.
const sheet = here('../../src/features/health/components/MorningCheckinSheet.tsx');
const hook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const real = (from: string) =>
  from === 'react' ||
  from.startsWith('@trainingai/shared/') ||
  ['zod', '../../workouts/data/useWorkoutDraft', '../../workouts/data/draft-rules.ts'].includes(from);
const special: Record<string, string> = {
  useHealthData: `() => globalThis.__health`,
  useWorkoutResource: `(spec) => globalThis.__reads[spec]`,
  checkinSpec: `() => 'saved'`,
  verdictSpec: `() => 'verdict'`,
  carriedVsNormal: `() => ({})`,
  Skeleton: `() => React.createElement('i', { className: 'skeleton' })`,
  AppText: `({ children }) => React.createElement('span', null, children)`,
  ChipPicker: `({ label }) => React.createElement('b', null, label)`,
  Sheet: `({ children, footer }) => React.createElement('main', null, children, footer)`,
  AppButton: `({ title, onPress, disabled }) => React.createElement('button', { disabled: !!disabled, onClick: onPress }, title)`,
  deviceHealthName: `'Device health'`,
};
const names = new Map<string, Set<string>>();
for (const [, clause, from] of readFileSync(fileURLToPath(sheet), 'utf8').matchAll(
  /^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)';/gm,
)) {
  if (real(from)) continue;
  const set = names.get(`${sheet}|${from}`) ?? new Set<string>();
  for (const part of clause.split(',').map((x) => x.trim()).filter(Boolean))
    if (!part.startsWith('type ')) set.add(part.split(/\s+as\s+/)[0]);
  names.set(`${sheet}|${from}`, set);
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
    const exported = [...names.get(decodeURIComponent(url.slice(5)))!];
    const source = [
      `const React = globalThis.__react;`,
      ...exported.map((n) => `export const ${n} = ${special[n] ?? (/^[A-Z]/.test(n) ? '() => null' : '() => []')};`),
    ].join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});
const { MorningCheckinSheet } = await import(sheet);
const { state } = await import('./fixtures/workout-draft-stubs.ts');
state.resources = {
  connection: { origin: 'https://made-up.test', userId: 'made-up-user' },
  draft: async () => null,
  draftClearCount: () => 0,
  saveDraft: async () => {},
  clearDraft: async () => {},
};

const saves: { row: any; response: unknown }[] = [];
const g = globalThis as any;
const setUp = (rows: Record<string, unknown> = {}) => {
  saves.length = 0;
  g.__health = {
    today: '2030-01-02',
    operations: [],
    checkins: rows,
    sleep: [],
    ready: true,
    store: {
      saveCheckin: async (_day: string, row: unknown, response: unknown) =>
        void saves.push({ row, response }),
    },
  };
  const loading = { data: null, loading: true, error: null, refresh: () => {} };
  g.__reads = { saved: loading, verdict: loading };
};
const render = () =>
  dom.act(async () => {
    dom.root.render(dom.h(MorningCheckinSheet, { onClose: () => {} }));
    await dom.wait(10);
  });
const open = async () => {
  await dom.act(async () => dom.root.render(null));
  await render();
};
const landed = async () => {
  g.__reads = {
    saved: { data: null, loading: false, error: null, refresh: () => {} },
    verdict: {
      data: { verdict: { verdict: 'poor', date: '2030-01-02', triggered: [], components: {}, bands: {} } },
      loading: false,
      error: null,
      refresh: () => {},
    },
  };
  await render();
};
const page = () => g.document.getElementById('root') as HTMLElement;
const save = async () => {
  const button = page().querySelector('button')!;
  assert.equal(button.disabled, false, 'Save waits only for the draft');
  await dom.act(async () => void button.click());
};
after(() => dom.act(async () => dom.root.render(null)));

test('Save works while the reads are slow, and records no sleep answer that was not shown', async () => {
  setUp();
  await open();
  assert.equal(page().querySelectorAll('.skeleton').length, 1, 'only the sleep card waits');
  assert.match(page().textContent!, /Anything affecting today\?/);
  await save();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].row.sleepQualityFeelTouched, false);
  assert.equal(saves[0].row.sleepQualityFeel, 3, 'the neutral stand-in, not the unread verdict');
  assert.equal(saves[0].response, undefined);
  await landed();
  assert.equal(saves.length, 1, 'a read that lands later writes nothing');
});

test('an answer already saved for today is carried, not replaced', async () => {
  setUp({ '2030-01-02': { sleepQualityFeel: 2, sleepQualityFeelTouched: false } });
  await open();
  await save();
  assert.equal(saves[0].row.sleepQualityFeel, 2);
  assert.equal(saves[0].row.sleepQualityFeelTouched, false);
});

test('once the reads land, the verdict on screen is what is saved', async () => {
  setUp();
  await open();
  await landed();
  assert.equal(page().querySelectorAll('.skeleton').length, 0);
  await save();
  assert.notEqual(saves[0].row.sleepQualityFeel, 3);
});
