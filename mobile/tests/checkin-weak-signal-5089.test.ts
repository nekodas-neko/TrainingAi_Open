import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5089: on a weak signal the morning check-in could not be saved until both server reads answered.
// Save is usable at once and queues at the press: it carries only what the person gave, so it cannot
// write over a saved answer it has not read (#5104). The real sheet and draft hook run here. Every
// value is made up.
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
  morningScaleOptions: `() => [1, 2, 3, 4, 5].map((value) => ({ value }))`,
  overlayCheckin: `(base, queued) => queued.reduce((row, op) => ({ ...row, ...op.payload }), base ?? null)`,
  Skeleton: `() => React.createElement('i', { className: 'skeleton' })`,
  Card: `({ children }) => React.createElement('section', null, children)`,
  AppText: `({ children }) => React.createElement('span', null, children)`,
  ChipPicker: `({ label, value, options, onChange }) => React.createElement('div', null, React.createElement('b', null, label), (options || []).map((o) => React.createElement('button', { key: o.value, className: 'chip', onClick: () => onChange(value === o.value ? null : o.value) }, String(o.value))))`,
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
  const loading = { data: null, loading: true, refreshing: false, error: null, refresh: () => {} };
  g.__reads = { saved: loading, verdict: loading };
};
const render = () =>
  dom.act(async () => {
    dom.root.render(dom.h(MorningCheckinSheet, { onClose: () => {} }));
    await dom.wait(10);
  });
const close = () => dom.act(async () => dom.root.render(null));
const open = async () => {
  await close();
  await render();
};
const read = (data: unknown, more: object = {}) => ({
  data, loading: false, refreshing: false, error: null, refresh: () => {}, ...more,
});
const landed = async (row: object | null = null) => {
  g.__reads = {
    saved: read(row),
    verdict: read({
      verdict: { verdict: 'poor', date: '2030-01-02', triggered: [], components: {}, bands: {} },
    }),
  };
  await render();
};
const page = () => g.document.getElementById('root') as HTMLElement;
const button = (title: string) =>
  [...page().querySelectorAll('button')].find((b) => b.textContent === title)!;
const tap = (title: string) => dom.act(async () => void button(title).click());
const save = async () => {
  assert.equal(button('Save').disabled, false, 'Save waits only for the draft');
  await tap('Save');
};
after(close);

const answered = { sleepQualityFeel: 2, sleepQualityFeelTouched: true, illnessContext: 'alcohol' };
/** A save nobody answered anything on: the phase and the flag that says the sheet was submitted. */
const nothingGiven = { phase: 'morning', sleepQualityFeelTouched: false };

test('Save queues at the press while the reads are slow, and carries no answer', async () => {
  setUp();
  await open();
  assert.equal(page().querySelectorAll('.skeleton').length, 1, 'only the sleep card waits');
  assert.match(page().textContent!, /Anything affecting today\?/);
  await save();
  assert.deepEqual(saves[0].row, nothingGiven);
  assert.equal(saves[0].response, undefined);
});

test('a second press does not queue a second save', async () => {
  setUp();
  await open();
  await dom.act(async () => {
    button('Save').click();
    button('Save').click();
  });
  assert.equal(saves.length, 1);
});

test('a save pressed before the read says nothing about the saved answers', async () => {
  for (const data of [null, answered]) {
    setUp();
    await open();
    if (data) await landed(data);
    await save();
    assert.deepEqual(saves[0].row, nothingGiven, data ? 'read and left alone' : 'not read');
  }
});

test('an answer given before the read lands is the one sent, and alone', async () => {
  setUp();
  await open();
  await tap('sick');
  await save();
  assert.deepEqual(saves[0].row, { ...nothingGiven, illnessContext: 'sick' });
});

test('tapping an illness on and off again is no answer when none was saved', async () => {
  setUp();
  await open();
  await tap('sick');
  await tap('sick');
  await save();
  assert.deepEqual(saves[0].row, nothingGiven);
});

test('taking back a saved answer clears it', async () => {
  setUp({ '2030-01-02': answered });
  // This phone's own night, so the sleep card shows.
  g.__health.sleep = [{ date: '2030-01-02', localOnly: true, durationHours: 7 }];
  await open();
  await landed(answered);
  await tap('alcohol');
  await tap('2');
  await save();
  assert.deepEqual(saves[0].row, { ...nothingGiven, sleepQualityFeel: null, illnessContext: null });
});

test('a tap on the value already shown survives the saved day changing', async () => {
  setUp({ '2030-01-02': answered });
  await open();
  await tap('alcohol');
  await tap('alcohol');
  g.__health = { ...g.__health, checkins: { '2030-01-02': { ...answered, illnessContext: 'sick' } } };
  await render();
  await save();
  assert.equal(saves[0].row.illnessContext, 'alcohol');
});

test('closing the sheet straight after Save keeps the queued save', async () => {
  setUp();
  await open();
  await tap('sick');
  await save();
  await close();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].row.illnessContext, 'sick');
});

test('once the reads land, the verdict on screen is answered but not sent as the person’s', async () => {
  setUp();
  await open();
  await landed();
  assert.equal(page().querySelectorAll('.skeleton').length, 0);
  await save();
  assert.equal('sleepQualityFeel' in saves[0].row, false);
});
