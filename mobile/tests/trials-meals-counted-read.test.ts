import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// The counted days serve two tabs of Meals and timing (#4612). With the real resource layer: whichever of them is
// open, a resume and a retry after a failure read the counted days again, and a closed tab's reads stay closed.
const stubs = here('./trials-meals-real-reads-stubs.ts');
const src = (f: string) => here(`../../src/features/${f}`);
const UI = ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider'];
const dom = await loadDom([
  { from: src('trials/screens/MealsAndTimingTrialScreen.tsx'), to: stubs, specifiers: [...UI, '../data/useTrials', '../components/TrialOff'] },
  { from: src('trials/components/MealSlotsTab.tsx'), to: stubs, specifiers: [...UI, '../data/protein-reads', '../data/useProteinThreshold', './SpokenRow', './SaveFailedNote', './StartAgain'] },
  { from: src('trials/components/MealDayTab.tsx'), to: stubs, specifiers: [...UI, './EatingWindowStrip', './GroupCard'] },
  { from: src('trials/components/MealTrainingTab.tsx'), to: stubs, specifiers: [...UI, './GroupCard'] },
  { from: src('workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { MealsAndTimingTrialScreen } = await import('../src/features/trials/screens/MealsAndTimingTrialScreen.tsx');

const settle = () => dom.act(async () => dom.wait(30));
const COUNTED = '/api/nutrition/counted-days';

async function open(countedAnswers: boolean) {
  const log: string[] = [];
  const disk = new Map<string, string>();
  const storage = {
    get: async (k: string) => disk.get(k) ?? null,
    set: async (k: string, v: string) => void disk.set(k, v),
    remove: async (k: string) => void disk.delete(k),
    keys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
  };
  const world = { countedAnswers };
  const connection = {
    origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
    get: async (path: string) => {
      log.push(path);
      if (path === COUNTED && world.countedAnswers) return [];
      throw new Error('down');
    },
    post: async () => { throw new Error('offline'); },
  };
  let now = Date.now();
  const resources = new WorkoutResources(storage as never, connection as never, () => now, () => '00000000-0000-4000-8000-000000000001');
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(WorkoutResourcesProvider as never, { resources }, dom.h(MealsAndTimingTrialScreen, { onBack: () => {} }))));
  await settle();
  /** What one resume, or one minute-timer retry, asks the server for, long enough after the last read to be stale. */
  const pass = async (run: 'refreshVisible' | 'retryFailed') => {
    log.length = 0;
    now += 10 * 60_000;
    await dom.act(async () => { await resources[run](); });
    await settle();
    return [...new Set(log)].sort();
  };
  const tab = async (name: string) => { await dom.click(name); await settle(); };
  return { log, pass, tab, world };
}
const DAY = [COUNTED, '/api/trials/eating-window'];
const reads = (asked: string[]) => ({ counted: asked.includes(COUNTED), eating: asked.includes('/api/trials/eating-window'), sessions: asked.includes('/api/trials/meal-sessions'), nutrient: asked.some((p) => p.includes('nutrient-days')) });

test('a resume reads the counted days on The day, before and after Training was opened', async () => {
  const w = await open(true);
  await w.tab('The day');
  for (const path of DAY) assert.ok((await w.pass('refreshVisible')).includes(path), path);
  await w.tab('Training');
  assert.ok((await w.pass('refreshVisible')).includes(COUNTED), 'Training reads them');
  await w.tab('The day');
  const asked = await w.pass('refreshVisible');
  assert.ok(asked.includes(COUNTED), asked.join(' '));
});

test('a retry after a failed read reads the counted days again on The day, after Training was opened', async () => {
  const w = await open(false);
  await w.tab('Training');
  await w.tab('The day');
  const asked = await w.pass('retryFailed');
  assert.ok(asked.includes(COUNTED), asked.join(' '));
});

test('only the open tab reads on a resume too', async () => {
  const w = await open(true);
  assert.deepEqual(reads(await w.pass('refreshVisible')), { counted: false, eating: false, sessions: false, nutrient: true });
  await w.tab('The day');
  await w.tab('Training');
  await w.tab('Meals');
  assert.deepEqual(reads(await w.pass('refreshVisible')), { counted: false, eating: false, sessions: false, nutrient: true });
  await w.tab('Training');
  assert.deepEqual(reads(await w.pass('refreshVisible')), { counted: true, eating: false, sessions: true, nutrient: false });
});

after(async () => { await dom.act(async () => dom.root.render(null)); });
