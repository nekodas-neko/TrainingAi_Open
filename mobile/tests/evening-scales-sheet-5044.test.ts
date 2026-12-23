// #5044: the evening sheet opens with five filled-in scales. Only a tapped one is an answer. The real
// sheet, draft hook, nutrition provider and store run.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { date, setup } from './nutrition-fixture-4427.ts';

const base = '../../src/features/nutrition/';
const stubs = here('./end-of-day-stubs-5044.ts');
const providerStubs = here('./nutrition-screen-stubs-4791.ts');
const file = (path: string) => here(base + path);
const dom = await loadDom([
  {
    from: file('components/EndOfDaySheet.tsx'), to: stubs,
    specifiers: [
      '../../../shared/theme/ThemeProvider', '../../../shared/ui', '../../health/components/HealthViewReady',
      '../../health/data/HealthDataProvider', '../../health/data/models', '../../health/screens/HealthDayScreen',
      '../../workouts/data/WorkoutDataProvider', './DayReviewDetails', './FoodLogger', './DayTotals',
      '../../account/api/client', '../../../core/reporting/index.ts',
    ],
  },
  {
    from: here('../../src/features/workouts/data/useWorkoutDraft.ts'), to: stubs,
    specifiers: ['./WorkoutDataProvider', '../../../core/reporting/index.ts'],
  },
  {
    from: file('data/NutritionProvider.tsx'), to: providerStubs,
    specifiers: [
      'expo-crypto', '../../../core/storage/StorageProvider', '../../account/AccountProvider',
      '../../workouts/data/useWorkoutDraft', '../../home/data/HomeProvider',
      '../../workouts/data/WorkoutDataProvider', '../../../core/sync/resume',
    ],
  },
  { from: file('data/reconnect.ts'), to: providerStubs, specifiers: ['../../../core/sync/resume'] },
]);
const { NutritionStoreProvider } = await import(file('data/NutritionProvider.tsx'));
const { EndOfDaySheet } = await import(file('components/EndOfDaySheet.tsx'));
const { drafts } = await import('./fixtures/end-of-day-stubs-5044.ts');

const past = '2026-10-10';
const draftKey = `evening-checkin:${past}`;
const scaleKeys = ['physicalTiredness', 'mentalDrain', 'barelyMoved', 'hydration', 'lateHeavyMeal'];
const document = () => (globalThis as unknown as { document: any }).document;
const buttons = () => [...document().querySelectorAll('button')] as any[];
const shown = (label: string) =>
  Number(buttons().find((b) => b.textContent.startsWith(label + ' ') && b.getAttribute('aria-pressed') === 'true')
    ?.textContent.slice(label.length + 1));
const stores: { cancel(): void }[] = [];

/** Opens the sheet for a past day whose saved check-in is `row`, on the wrap-up step. */
async function open(row: Record<string, unknown> | null, draft?: unknown, held?: Promise<void>) {
  await dom.act(async () => dom.root.render(null));
  drafts.clear();
  if (draft) drafts.set(draftKey, draft);
  const t = setup();
  stores.push(t.store);
  const get = t.connection.get;
  let server = row;
  t.connection.get = async (path, query) => {
    if (!path.endsWith('day-checkin')) return get(path, query);
    await held;
    return server;
  };
  const pushed: Record<string, unknown>[] = [];
  const post = t.connection.post;
  t.connection.post = async (path, body) => {
    const ops = (body as { mutations?: { domain: string; payload: Record<string, unknown> }[] }).mutations ?? [];
    for (const op of ops.filter((o) => o.domain === 'day_checkins')) {
      pushed.push(op.payload);
      // What the server stores: the list is no column, and a scale left out of it is null.
      const { eveningAnswered, ...stored } = op.payload;
      server = stored;
      if (Array.isArray(eveningAnswered)) {
        for (const key of scaleKeys) if (!eveningAnswered.includes(key)) stored[key] = null;
      }
    }
    return post(path, body);
  };
  await t.open();
  const read = t.store.refresh('checkin', past);
  if (!held) await read;
  await dom.act(async () => {
    dom.root.render(
      dom.h(NutritionStoreProvider, { store: t.store, today: date, timezone: 'Australia/Brisbane' },
        dom.h(EndOfDaySheet, { date: past, onClose: () => {} })),
    );
    await dom.wait(50);
  });
  while (buttons().some((b) => b.textContent === 'Next')) await dom.click('Next');
  const save = async () => {
    await dom.click('Save');
    await dom.act(async () => {
      await t.store.sync();
      await t.settle();
      await dom.wait(50);
    });
    assert.equal(pushed.length, 1);
    return pushed[0];
  };
  return { ...t, save, pushed };
}

test('tapping one scale queues exactly that one as answered, and a stored null confirms the save', async () => {
  const sheet = await open(null);
  await dom.click('Hydration 3'); // the value already shown is still a tap
  const payload = await sheet.save();
  assert.deepEqual(payload.eveningAnswered, ['hydration']);
  assert.equal(payload.hydration, 3);
  assert.equal(sheet.store.getSnapshot().operations.length, 0, 'the read-back accepts the stored nulls');
});

test('an untouched sheet queues an empty list', async () => {
  const sheet = await open(null);
  assert.deepEqual((await sheet.save()).eveningAnswered, []);
});

test('reopening is per scale: saved answers stay answered when another is changed', async () => {
  const sheet = await open({
    physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: 1, lateHeavyMeal: null,
    soreMuscles: [], journal: null,
  });
  assert.equal(shown('Mental drain'), 5);
  assert.equal(shown('Hydration'), 1);
  assert.equal(shown('Movement'), 3, 'a null shows the pre-filled value');
  await dom.click('Movement 4');
  const payload = await sheet.save();
  assert.deepEqual([...(payload.eveningAnswered as string[])].sort(), ['barelyMoved', 'hydration', 'mentalDrain']);
  assert.equal(payload.mentalDrain, 5);
});

const earlierDraft = (edited: boolean) => ({
  seeded: true,
  scales: { physicalTiredness: 2, mentalDrain: 2, barelyMoved: 2, hydration: 2, lateHeavyMeal: 2 },
  soreMuscles: [],
  journal: '',
  edited,
});

test('an earlier build’s unedited draft is filled again, with nothing answered', async () => {
  const sheet = await open(null, earlierDraft(false));
  assert.equal(shown('Mental drain'), 3);
  assert.deepEqual((await sheet.save()).eveningAnswered, []);
});

test('a tap on an earlier build’s unedited draft before the saved day arrives is one answer', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const sheet = await open({
    physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: 1, lateHeavyMeal: null,
    soreMuscles: ['chest'], journal: 'A note',
  }, earlierDraft(false), held);
  await dom.click('Hydration 4');
  await dom.act(async () => { release(); await dom.wait(50); });
  const payload = await sheet.save();
  assert.deepEqual([...((payload.eveningAnswered ?? ['all five']) as string[])].sort(), ['hydration', 'mentalDrain']);
  assert.equal(payload.hydration, 4);
  assert.equal(payload.mentalDrain, 5);
  assert.deepEqual(payload.soreMuscles, ['chest']);
  assert.equal(payload.journal, 'A note');
});

// #5088. The #5094 build kept a tap made before the saved day loaded with everything else blank.
const tappedBeforeLoad = {
  seeded: false,
  scales: { physicalTiredness: 3, mentalDrain: 3, barelyMoved: 3, hydration: 4, lateHeavyMeal: 3 },
  answered: ['hydration'],
  soreMuscles: [],
  journal: '',
  edited: true,
};
const savedDay = {
  physicalTiredness: null, mentalDrain: 5, barelyMoved: null, hydration: 1, lateHeavyMeal: null,
  soreMuscles: ['chest'], journal: 'A note',
};

for (const late of [false, true]) {
  test(`a tap kept from before the saved day loaded does not lose its journal (${late ? 'it loads after opening' : 'loaded already'})`, async () => {
    let release = () => {};
    const held = late ? new Promise<void>((resolve) => { release = resolve; }) : undefined;
    const sheet = await open(savedDay, tappedBeforeLoad, held);
    await dom.act(async () => { release(); await dom.wait(50); });
    const payload = await sheet.save();
    assert.equal(payload.journal, 'A note');
    assert.deepEqual(payload.soreMuscles, ['chest']);
    assert.equal(payload.hydration, 4);
    assert.equal(payload.mentalDrain, 5);
    assert.deepEqual([...(payload.eveningAnswered as string[])].sort(), ['hydration', 'mentalDrain']);
  });
}

test('an earlier build’s edited draft keeps its values and saves them all, as that build would', async () => {
  const sheet = await open(null, earlierDraft(true));
  assert.equal(shown('Mental drain'), 2);
  await dom.click('Hydration 4');
  const payload = await sheet.save();
  assert.equal('eveningAnswered' in payload, false);
  assert.equal(payload.mentalDrain, 2);
  assert.equal(payload.hydration, 4);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
  for (const store of stores) store.cancel();
});
