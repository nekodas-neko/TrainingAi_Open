// #5090: after 14 local days without a completed workout, Home's card for today asks whether the
// session should be the lighter one. Made-up days, sessions and lifts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import {
  breakChoiceOf,
  breakDays,
  lastTrainedDay,
  type BreakPromptInput,
  type LastWorkoutInput,
} from '../src/features/home/data/after-break.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const card = here('../../src/features/home/components/HomeRecommendation.tsx');
const hook = here('../../src/features/home/data/useAfterBreak.ts');
const choiceHook = here('../../src/features/home/data/useBreakChoice.ts');
const stubs = here('./after-break-stubs-5090.ts');
const dom = await loadDom([
  {
    from: card,
    to: stubs,
    specifiers: [
      'react-native', '../../../shared/ui', '../../../shared/ui/Pressable', './DeloadStrip',
      './ChangeTodayButton', '../data/HomeProvider', '../../workouts/WorkoutProvider',
      '../../workouts/data/WorkoutDataProvider', '../../workouts/logging/WorkoutJournalProvider',
      '../../health/data/HealthDataProvider', '../../../shared/theme/ThemeProvider',
      '../../../shared/theme/accent-heading', '../../workouts/components/SessionGlyph',
      '../../../core/reporting/index.ts',
    ],
  },
  {
    from: here('../../src/features/workouts/components/useStartedWith.ts'),
    to: stubs,
    specifiers: ['../logging/WorkoutJournalProvider'],
  },
  {
    from: hook,
    to: stubs,
    specifiers: [
      '../../workouts/data/WorkoutDataProvider', '../../workouts/WorkoutProvider',
      '../../workouts/logging/WorkoutJournalProvider', '../../health/data/HealthDataProvider',
    ],
  },
  {
    from: choiceHook,
    to: stubs,
    specifiers: [
      '../../workouts/logging/WorkoutJournalProvider', '../../health/data/HealthDataProvider',
      './HomeProvider', '../../workouts/WorkoutProvider', '../../workouts/data/WorkoutDataProvider',
    ],
  },
]);
const { HomeRecommendation } = await import(card);
const { useBreakChoice } = await import(choiceHook);
const { world } = await import(stubs);

const today = '2026-03-25';
const lastDay: LastWorkoutInput = {
  today,
  timezone: 'Australia/Brisbane',
  calendars: [{}, { '2026/02/20': ['Legs'] }],
  startedDays: { '2026/02/20': ['Legs'] },
  sessionDays: [],
  workouts: [],
};

test('the last completed workout: calendars, the program, the phone, and no guess', () => {
  assert.equal(lastTrainedDay(lastDay), '2026-02-20');
  assert.equal(
    lastTrainedDay({ ...lastDay, workouts: [{ status: 'completed', completedAt: Date.parse('2026-03-01T02:00:00Z') }] }),
    '2026-03-01',
  );
  assert.equal(
    lastTrainedDay({ ...lastDay, workouts: [{ status: 'active', completedAt: null }] }),
    '2026-02-20',
  );
  assert.equal(lastTrainedDay({ ...lastDay, calendars: [{}, {}], sessionDays: ['2025-11-03'],
    startedDays: {} }), '2025-11-03', 'older than the calendars, from the program');
  assert.equal(lastTrainedDay({ ...lastDay, calendars: [{}, {}], sessionDays: ['2025-11-03'],
    startedDays: { '2026/01/10': ['Arms'] } }), null, 'trained since, on a day nothing vouches for');
  assert.equal(lastTrainedDay({ ...lastDay, calendars: [{}, undefined] }), null);
  assert.equal(lastTrainedDay({ ...lastDay, startedDays: undefined }), null);
  assert.equal(lastTrainedDay({ ...lastDay, calendars: [{}, {}], startedDays: {} }), null, 'never trained');
});

const lift = { id: 'a', name: 'Lift', muscles: ['chest'], deloaded: false };
const session = {
  id: 's1', name: 'Push', position: 0, durationMinutes: 40, exercises: [lift], phase: 'Accumulation',
  phaseDetail: null, planPhase: 'accumulation', isBaseline: false, lastTrained: '2026-03-02',
};
const prompt = (over: Partial<BreakPromptInput> = {}, sessionOver: object = {}): BreakPromptInput => ({
  model: { kind: 'session', action: 'start', session: { ...session, ...sessionOver } } as never,
  lastDay: '2026-03-02',
  today,
  sick: false,
  alreadyChanged: false,
  injuries: [],
  ...over,
});

test('14 days or more, and only when the card says nothing else', () => {
  assert.equal(breakDays(prompt()), 23);
  assert.equal(breakDays(prompt({ lastDay: '2026-03-11' })), 14);
  assert.equal(breakDays(prompt({ lastDay: '2026-03-12' })), null);
  assert.equal(breakDays(prompt({ lastDay: null })), null);
  assert.equal(breakDays(prompt({ sick: true })), null);
  assert.equal(breakDays(prompt({ alreadyChanged: true })), null);
  assert.equal(breakDays(prompt({ injuries: undefined })), null);
  const injury = { muscleName: 'Chest', resolvedDate: null } as never;
  assert.equal(breakDays(prompt({ injuries: [injury] })), null);
  assert.equal(breakDays(prompt({}, { isBaseline: true })), null);
  assert.equal(breakDays(prompt({}, { planPhase: 'deload' })), null);
  assert.equal(breakDays(prompt({}, { phaseDetail: 'Deload week' })), null);
  assert.equal(breakDays(prompt({}, { exercises: [{ ...lift, deloaded: true }] })), null);
  for (const action of ['deload', 'completed', 'resume']) {
    const model = { kind: 'session', action, session } as never;
    assert.equal(breakDays(prompt({ model })), null, action);
  }
});

const disk = new Map<string, string>();
const storage = {
  get: async (key: string) => disk.get(key) ?? null,
  set: async (key: string, value: string) => void disk.set(key, value),
  remove: async (key: string) => void disk.delete(key),
};
async function restart() {
  const offline = async () => { throw new TypeError('offline'); };
  world.store = new HomeStore(
    storage as never,
    { origin: 'https://example.com', userId: 'u1', timezone: null, get: offline, post: offline, patch: offline } as never,
    () => '10000000-0000-4000-8000-000000000001',
  );
  await world.store.initialize();
}
function setUp() {
  disk.clear();
  world.today = today;
  world.workouts = [];
  world.catalog = {
    program: { id: 'p1', phaseMode: 'ai_dynamic', sessions: [session] },
    recommendation: { sessionId: 's1', isRestDay: false, reason: 'Next in order' },
  };
  world.resources = {
    '/api/calendar-data:3': { completedDays: { '2026/03/02': ['Push'] } },
    '/api/calendar-data:2': { completedDays: {} },
    '/api/streak-data': { trainedDays: {} },
    '/api/injuries': [],
  };
}

const started: string[] = [];
let choice: ReturnType<typeof useBreakChoice>;
function Probe() {
  choice = useBreakChoice();
  return null;
}
async function show() {
  await dom.act(async () =>
    dom.root.render(dom.h('div', { key: Math.random() },
      dom.h(HomeRecommendation, {
        trained: [], onStart: (id: string) => started.push(id), onResume() {}, onReadiness() {},
        openPrograms() {}, openExplanation() {},
      }),
      dom.h(Probe, {}))));
}
const text = () => document.getElementById('root')!.textContent ?? '';
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent);
const mood = { id: 'm1', userId: 'u1', logDate: today, energyLevel: 'good', soreMuscles: [], bodyState: [] };

async function open() {
  await restart();
  (world.store as unknown as { publish(p: object): void }).publish({ moods: { [today]: mood } });
  await show();
}

test('the card asks, nothing changes until a tap, and the answer survives a restart offline', async () => {
  setUp();
  await open();
  assert.ok(text().includes(
    "You haven't trained for 23 days. A lighter first session helps you ease back in."));
  assert.deepEqual(buttons(), ['Lighter session', 'Full session']);
  assert.equal(choice.lighter, false);
  assert.deepEqual(started, []);

  await dom.click('Lighter session');
  assert.deepEqual(started.splice(0), ['s1']);
  assert.equal(choice.lighter, true);

  await open();
  assert.deepEqual(buttons(), ['Start lighter session']);
  assert.ok(!text().includes("haven't trained"));
  assert.equal(choice.lighter, true);

  // Changing one's mind on the session screen is kept too.
  await dom.act(async () => choice.change(false));
  await open();
  assert.deepEqual(buttons(), ['Start workout']);
  assert.equal(choice.lighter, false);
});

test('Full session starts the normal one', async () => {
  setUp();
  await open();
  await dom.click('Full session');
  assert.deepEqual(started.splice(0), ['s1']);
  assert.equal(choice.lighter, false);
  assert.equal(breakChoiceOf(world.store.getSnapshot().markers, today), 'full');
});

test('after the first completed workout both the question and the choice are gone', async () => {
  setUp();
  await open();
  await dom.click('Lighter session');
  started.length = 0;
  world.workouts = [{ status: 'completed', completedAt: Date.parse(`${today}T02:00:00Z`) }];
  await open();
  assert.equal(choice.lighter, false);
  assert.ok(!text().includes("haven't trained"));
});

test('a workout finished on the web or another phone today ends the choice too', async () => {
  for (const learn of [
    () => (world.resources['/api/calendar-data:3'] = { completedDays: { [today.replace(/-/g, '/')]: ['Arms'] } }),
    () => (world.catalog.program.sessions = [{ ...session, lastTrained: today }]),
  ]) {
    setUp();
    await open();
    await dom.click('Lighter session');
    started.length = 0;
    learn();
    await open();
    assert.equal(choice.lighter, false);
    assert.deepEqual(buttons(), ['Start workout']);
  }
});

test('a deload already waiting in today\'s plan is not asked about', async () => {
  const plan = (over: object) => ({
    state: { phase: 'deload', prescriptionStatus: 'pending', prescription: { deload: true }, ...over },
  });
  for (const [name, saved, asks] of [
    ['offered, not applied', plan({}), false],
    ['applied', plan({ prescriptionStatus: 'auto_applied' }), false],
    ['aged out', plan({ prescriptionExpiresAt: '2000-01-01T00:00:00Z' }), true],
    ['already run', plan({ prescriptionStatus: 'consumed' }), true],
    ['not a deload', plan({ prescription: { deload: false } }), true],
    ['not known', undefined, true],
  ] as const) {
    setUp();
    world.resources['/api/ai-periodization/session/s1'] = saved;
    await open();
    assert.deepEqual(
      buttons(), asks ? ['Lighter session', 'Full session'] : ['Start workout'], name);
  }
});

test('no Deload choice on this kind of program, or no readable last workout: nothing is asked', async () => {
  setUp();
  world.catalog.program.phaseMode = 'automatic';
  await open();
  assert.deepEqual(buttons(), ['Start workout']);
  setUp();
  delete world.resources['/api/calendar-data:2'];
  await open();
  assert.deepEqual(buttons(), ['Start workout']);
});

// #5321, with #5315's rule: a workout with logged sets that was never finished was trained on the day
// it started. The server's streak read holds only days with logged sets. One unfinished on this phone
// is the active workout, and the card then offers to resume it and asks nothing.
test('an unfinished workout the server holds with sets counts from the day it started', async () => {
  for (const [day, days] of [['2026/03/20', null], ['2026/03/05', 20]] as const) {
    setUp();
    world.resources['/api/streak-data'] = { trainedDays: { [day]: ['Push'] } };
    await open();
    if (days === null) assert.ok(!text().includes("haven't trained"), text());
    else assert.ok(text().includes(`You haven't trained for ${days} days.`), text());
  }
});
