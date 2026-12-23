import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

// #5089: the footer's buttons take each other's place, so a second tap started the next set, logged
// it, or finished the workout. The real screen, set button and journal run here; only Date is held.
const screen = here('../../src/features/workouts/screens/GuidedWorkoutScreen.tsx');
const actions = here('../../src/features/workouts/components/SetEntry.tsx');
// Kept real: the workout logic and the two files under test. Every other import is a stand-in.
const real = (from: string) =>
  from === 'react' ||
  from.startsWith('@trainingai/shared/') ||
  (from.startsWith('../logging/') && !from.endsWith('Provider')) ||
  from === '../components/SetEntry' ||
  from === '../components/use-settled-press' ||
  from === './use-settled-press';
const special: Record<string, string> = {
  useJournalSelector: `(select) => React.useSyncExternalStore(globalThis.__store.subscribe, () => select(globalThis.__store.getSnapshot(), globalThis.__store))`,
  useTheme: `() => ({ theme: anything, textScale: 1 })`,
  useWorkoutResource: `() => ({ data: null })`,
  useWorkoutPip: `() => null`,
  usePipSourceRect: `() => ({})`,
  useOnScreen: `() => false`,
  useVoiceEngine: `() => null`,
  AccessibilityInfo: `{ announceForAccessibility() {} }`,
  canPauseWorkout: `() => false`,
  AppButton: `({ title, onPress, disabled, busy }) => React.createElement('button', { disabled: !!(disabled || busy), onClick: onPress }, title)`,
  WorkoutLayout: `({ children, footer }) => React.createElement('main', null, children, React.createElement('footer', null, footer))`,
};
const names = new Map<string, Set<string>>();
for (const file of [screen, actions]) {
  const source = readFileSync(fileURLToPath(file), 'utf8');
  for (const [, clause, from] of source.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)';/gm)) {
    if (real(from)) continue;
    const set = names.get(`${file}|${from}`) ?? new Set<string>();
    for (const part of clause.split(',').map((x) => x.trim()).filter(Boolean))
      if (!part.startsWith('type ')) set.add(part.split(/\s+as\s+/)[0]);
    names.set(`${file}|${from}`, set);
  }
}
const dom = await loadDom([]);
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
      `const anything = new Proxy(function () {}, { get: (_t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : anything, apply: () => anything });`,
      `const draw = (props) => props?.children ?? null;`,
      ...exported.map((n) => `export const ${n} = ${special[n] ?? (/^[A-Z]/.test(n) ? 'draw' : '() => null')};`),
    ].join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});
const { GuidedWorkoutScreen } = await import(screen);

let now = 1_800_000_000_000;
mock.timers.enable({ apis: ['Date'], now });
const later = (ms: number) => mock.timers.setTime((now += ms));
const memory = new Map<string, string>();
const storage = {
  get: async (key: string) => memory.get(key) ?? null,
  set: async (key: string, value: string) => void memory.set(key, value),
  remove: async (key: string) => void memory.delete(key),
};
const f = loggingFixture();
const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => Date.now());
(globalThis as any).__store = store;
const workout = () => store.getSnapshot().data.workouts[0];
const sets = () => workout().exercises.find((x) => x.id === exerciseId)!.sets;
function Screen() {
  const open = (globalThis as any).__react.useSyncExternalStore(store.subscribe, workout);
  return dom.h(GuidedWorkoutScreen, { workout: open, closeWorkout: () => {} }) as never;
}
const settle = () => dom.act(async () => dom.wait(20));
const footer = () =>
  [...(globalThis as any).document.querySelectorAll('footer button')] as HTMLButtonElement[];
// The button on the right of the footer, or the only one: where the thumb lands each time.
const main = () => footer().at(-1)!;
const tap = async () => {
  await dom.act(async () => void main().click());
  await settle();
};
after(async () => {
  mock.timers.reset();
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});

test('a second tap just after the button changes does nothing; one at a normal pace works', async () => {
  await store.initialize();
  await store.start(f.session, programId);
  await store.beginExercises(workout().id);
  await dom.act(async () => dom.root.render(dom.h(Screen)));
  await settle();
  assert.equal(main().textContent, 'Start Set 1');
  await tap();
  assert.equal(main().textContent, 'Log Set 1');
  later(250);
  await tap();
  assert.equal(sets()[0].completedAt, null, 'a double tap on Start does not log the set');
  later(30_000);
  await tap();
  assert.notEqual(sets()[0].completedAt, null);
  assert.equal(main().textContent, 'Start Set 2');
  assert.equal(main().disabled, false, 'the button is not greyed out while it settles');
  later(250);
  await tap();
  assert.equal(workout().runningSet, null, 'a double tap on Log does not start the next set');
  later(600);
  await tap();
  assert.equal(workout().runningSet?.setId, sets()[1].id);
});

test('logging the last set, a second tap does not finish or leave the summary', async () => {
  const exercises = workout().exercises.length;
  assert.equal(exercises, 1, 'the fixture has one exercise, so the next button completes');
  for (let at = 1; at < sets().length; at++) {
    if (workout().runningSet === null) {
      later(30_000);
      await tap();
    }
    later(30_000);
    await tap();
  }
  assert.equal(main().textContent, 'Complete Workout');
  later(250);
  await tap();
  assert.equal(workout().status, 'active');
  later(600);
  await tap();
  assert.notEqual(workout().status, 'active');
});
