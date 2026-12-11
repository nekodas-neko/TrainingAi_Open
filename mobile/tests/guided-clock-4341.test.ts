import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { mock, test, after, afterEach } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4341: the guided walk and fitness test, pinned by a fake-timer run of the real screen: what is
// shown at each moment, when the walk or test ends and what duration is saved. The clock moving out
// of the screen must leave all of it exactly as it was.
const screen = here('../../src/features/activities/screens/GuidedActivityScreen.tsx');
const stubs = here('./guided-screen-stubs.ts');
const dom = await loadDom([
  {
    from: screen,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../../shared/attempt-write',
      '../data/guided-write',
      '../data/ActivityProvider',
      '../../health/data/HealthDataProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutAction',
      '../components/WalkPacingCard',
      '../components/LiveStrapBpm',
      '../data/useRouteRecording',
    ],
  },
]);
const { GuidedActivityScreen } = await import(screen);
const { sim, setSession, renders, bodyFigures, savedProfiles } = await import('./fixtures/guided-screen-stubs.ts');
const { walkPlan, testDuration } = await import('../src/features/activities/data/guidance.ts');

const T0 = Date.UTC(2026, 2, 2, 2, 0, 0);
const rootEl = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
const shown = () => {
  const ring = rootEl().querySelector('[data-ui=TimerRing]')?.textContent;
  const texts = [...rootEl().querySelectorAll('span')].map((s) => s.textContent);
  // Counting down: the big number. Under way: the block or phase heading and the ring. Done: the lot.
  return ring ? `${texts[0]} | ${ring} | ${texts.slice(1).join(' / ')}` : texts.join(' / ');
};
const base = {
  id: '40000000-0000-4000-8000-000000000001',
  type: { id: 'walk', label: 'Walk' },
  pausedMs: 0,
  pauseStartMs: null,
  pausedRanges: [],
  distance: '',
  endMs: null,
};
// Sample every 250 ms and record each moment the screen's text changes, with the ms since T0.
async function run(totalMs: number) {
  const trace: [number, string][] = [];
  let last = '';
  for (let at = 0; at <= totalMs; at += 250) {
    if (at > 0) await dom.act(async () => void mock.timers.tick(250));
    const text = shown();
    if (text !== last) {
      trace.push([at, text]);
      last = text;
    }
  }
  return trace;
}

const walkConfig = {
  sets: 2,
  fastSec: 3,
  slowSec: 2,
  warmupSec: 0,
  cooldownSec: 0,
  treadmill: true,
  fastCadenceSpm: 120,
  slowCadenceSpm: 95,
};
test('walk: block changes, the end moment and the saved duration', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  sim.calls.length = 0;
  sim.total = walkPlan(walkConfig).totalSec;
  assert.equal(sim.total, 10);
  setSession({
    ...base,
    mode: 'active',
    startMs: T0,
    guidance: { kind: 'walk', config: walkConfig, saved: false },
  });
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  const trace = await run(12_000);
  assert.deepEqual(trace, [[0, "Slow · set 1/2 | 0:02 This block | Walk at an easy, comfortable pace. / 0:00 elapsed · 0:10 total"], [1000, "Slow · set 1/2 | 0:01 This block | Walk at an easy, comfortable pace. / 0:01 elapsed · 0:10 total"], [2000, "Fast · set 1/2 | 0:03 This block | Walk briskly for this block. / 0:02 elapsed · 0:10 total"], [3000, "Fast · set 1/2 | 0:02 This block | Walk briskly for this block. / 0:03 elapsed · 0:10 total"], [4000, "Fast · set 1/2 | 0:01 This block | Walk briskly for this block. / 0:04 elapsed · 0:10 total"], [5000, "Slow · set 2/2 | 0:02 This block | Walk at an easy, comfortable pace. / 0:05 elapsed · 0:10 total"], [6000, "Slow · set 2/2 | 0:01 This block | Walk at an easy, comfortable pace. / 0:06 elapsed · 0:10 total"], [7000, "Fast · set 2/2 | 0:03 This block | Walk briskly for this block. / 0:07 elapsed · 0:10 total"], [8000, "Fast · set 2/2 | 0:02 This block | Walk briskly for this block. / 0:08 elapsed · 0:10 total"], [9000, "Fast · set 2/2 | 0:01 This block | Walk briskly for this block. / 0:09 elapsed · 0:10 total"], [10000, "Interval walk / Per interval / Set 1 · Slow / 0:02 / Set 1 · Fast / 0:03 / Set 2 · Slow / 0:02 / Set 2 · Fast / 0:03 / Saving on this phone…"]]);
  assert.deepEqual(sim.calls.map((c) => [c.name, c.at - T0]), [["finishGuided", 10000], ["saveWalk:10000", 10000]], 'ends on the whole second the plan ends, saving exactly the plan');
});

test('fitness test: the countdown, the phases, the end and the saved duration', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  sim.calls.length = 0;
  sim.total = testDuration('resting_hrr');
  setSession({
    ...base,
    type: { id: 'walk', label: 'Walk' },
    mode: 'pre',
    startMs: null,
    guidance: { kind: 'test', protocol: 'resting_hrr', activityId: base.id, countdownUntil: T0 + 3000 },
  });
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  const trace = await run(3000 + 185_000);
  assert.deepEqual(trace.filter((_, i) => i < 6 || i % 20 === 0), [[0, "3 / Get ready"], [1000, "2 / Get ready"], [2000, "1 / Get ready"], [3000, "Rest | 3:00 Remaining | Sit still and relax — reading your resting heart rate. / 0:00 elapsed · 3:00 total"], [4000, "Rest | 2:59 Remaining | Sit still and relax — reading your resting heart rate. / 0:01 elapsed · 3:00 total"], [5000, "Rest | 2:58 Remaining | Sit still and relax — reading your resting heart rate. / 0:02 elapsed · 3:00 total"], [20000, "Rest | 2:43 Remaining | Sit still and relax — reading your resting heart rate. / 0:17 elapsed · 3:00 total"], [40000, "Rest | 2:23 Remaining | Sit still and relax — reading your resting heart rate. / 0:37 elapsed · 3:00 total"], [60000, "Rest | 2:03 Remaining | Sit still and relax — reading your resting heart rate. / 0:57 elapsed · 3:00 total"], [80000, "Go hard | 1:43 Remaining | Push hard now — get your heart rate as high as you can. / 1:17 elapsed · 3:00 total"], [100000, "Go hard | 1:23 Remaining | Push hard now — get your heart rate as high as you can. / 1:37 elapsed · 3:00 total"], [120000, "Go hard | 1:03 Remaining | Push hard now — get your heart rate as high as you can. / 1:57 elapsed · 3:00 total"], [140000, "Recover | 0:43 Remaining | Stop and rest completely — stay still, measuring your 1-min recovery. / 2:17 elapsed · 3:00 total"], [160000, "Recover | 0:23 Remaining | Stop and rest completely — stay still, measuring your 1-min recovery. / 2:37 elapsed · 3:00 total"], [180000, "Recover | 0:03 Remaining | Stop and rest completely — stay still, measuring your 1-min recovery. / 2:57 elapsed · 3:00 total"]]);
  assert.equal(trace.length, 184);
  assert.deepEqual(trace.slice(-3), [[181000, "Recover | 0:02 Remaining | Stop and rest completely — stay still, measuring your 1-min recovery. / 2:58 elapsed · 3:00 total"], [182000, "Recover | 0:01 Remaining | Stop and rest completely — stay still, measuring your 1-min recovery. / 2:59 elapsed · 3:00 total"], [183000, "Resting HR + Recovery / Read from your strap or ring. Enter a reading only to replace it."]]);
  assert.deepEqual(sim.calls.map((c) => [c.name, c.at - T0]), [["begin", 3000], ["finishGuided", 183000]], 'begins at the countdown end, finishes when the last second passes');
  // Every one of the screen's changes, in order, so no second moves.
  assert.equal(createHash('sha256').update(JSON.stringify(trace)).digest('hex'), 'a5da76b677ad6575f3180b0ea4b8c5181ab95d0f03e73ab7fbbcf5e6e0d29123');
});
test('one second of a walk renders the screen body at most once', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  sim.total = walkPlan(walkConfig).totalSec;
  setSession({
    ...base,
    mode: 'active',
    startMs: T0,
    guidance: { kind: 'walk', config: walkConfig, saved: false },
  });
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  const before = renders.page;
  for (let i = 0; i < 4; i++) await dom.act(async () => void mock.timers.tick(250));
  assert.ok(renders.page - before <= 1, `the screen body rendered ${renders.page - before} times`);
  assert.match(shown(), /0:01 elapsed/, 'and the clock still moved');
});

// What the exit sheet says is read when it is opened, not from the screen's last render: the clock
// child ticks without re-rendering the screen, so a value computed at render would still be 0:00.
const sheet = () => rootEl().querySelector('[data-ui=Sheet]');
const sheetTitle = () => sheet()?.getAttribute('data-title');
const longWalk = { ...walkConfig, sets: 10, fastSec: 60, slowSec: 60 };
async function exitAfter(ms: number) {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  sim.total = walkPlan(longWalk).totalSec;
  setSession({ ...base, mode: 'active', startMs: T0, guidance: { kind: 'walk', config: longWalk, saved: false } });
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  await dom.act(async () => void mock.timers.tick(ms));
  // Not `dom.click`: its wait uses the faked setTimeout.
  const button = [...rootEl().querySelectorAll('button')].find((b) => b.textContent === 'Exit walk')!;
  await dom.act(async () => void button.click());
}
test('exit sheet at 5:00 reads the time it is opened: "Exit this walk?", 5:00 and Save walk', async () => {
  await exitAfter(300_000);
  assert.equal(sheetTitle(), 'Exit this walk?');
  assert.match(sheet()!.textContent!, /You have walked 5:00\. Save it to your history, or discard it\./);
  assert.ok([...sheet()!.querySelectorAll('button')].some((b) => b.textContent === 'Save walk'));
});
test('exit sheet at 0:30 says it is too short, with no Save walk', async () => {
  await exitAfter(30_000);
  assert.equal(sheetTitle(), 'Discard this walk?');
  assert.match(sheet()!.textContent!, /You have walked 0:30\. This is too short to record\./);
  assert.ok(![...sheet()!.querySelectorAll('button')].some((b) => b.textContent === 'Save walk'));
});

// A test whose `begin` takes 3 ms starts on 3003, not 3000. The clock restarts when the mode changes,
// so its ticks fall on 3003 + n x 250 as they did on `main` (where the screen's interval was keyed on
// the mode): "Rest 2:59" first shows at 4003 and the test ends at 183003. A clock left running from
// the countdown ticks on 3000 + n x 250 and would show them at 4250 and 183250.
test('fitness test: the first tick after the countdown lands as it did on main', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  sim.calls.length = 0;
  sim.beginMs = 3;
  sim.total = testDuration('resting_hrr');
  setSession({
    ...base,
    mode: 'pre',
    startMs: null,
    guidance: { kind: 'test', protocol: 'resting_hrr', activityId: base.id, countdownUntil: T0 + 3000 },
  });
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  const step = async (ms: number) => {
    for (let i = 0; i < ms; i++) await dom.act(async () => void mock.timers.tick(1));
  };
  await dom.act(async () => void mock.timers.tick(3000));
  const appears = async (text: RegExp, from: number, to: number) => {
    for (let at = from; at <= to; at++) {
      if (text.test(shown())) return at;
      await step(1);
    }
    return null;
  };
  assert.deepEqual(sim.calls.map((c) => [c.name, c.at - T0]), [['begin', 3003]]);
  assert.equal(await appears(/0:01 elapsed/, 3003, 4500), 4003);
  await dom.act(async () => void mock.timers.tick(182_000 - 4003 - 1));
  await step(1_300);
  assert.deepEqual(
    sim.calls.map((c) => [c.name, c.at - T0]),
    [['begin', 3003], ['finishGuided', 183003]],
  );
  sim.beginMs = 0;
});

// The profile a test is scored with is rebuilt only when what it reads changes. The provider's body
// object is new on every render, so an unrelated re-render must not rebuild it.
test('test profile: the same figures keep it, a changed weight rebuilds it', async () => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: T0 });
  savedProfiles.length = 0;
  bodyFigures.weightKg = 80;
  const done = (notes: string) => ({
    ...base,
    mode: 'done',
    startMs: T0,
    endMs: T0 + 180_000,
    notes,
    guidance: { kind: 'test', protocol: 'resting_hrr', activityId: base.id, countdownUntil: T0 },
  });
  setSession(done('a'));
  await dom.act(async () => dom.root.render(dom.h(GuidedActivityScreen, { onBack() {}, onSaved() {} })));
  const save = async () => {
    const button = [...rootEl().querySelectorAll('button')].find((b) => b.textContent === 'Save test result')!;
    await dom.act(async () => void button.click());
  };
  await save();
  await dom.act(async () => setSession(done('b')));
  await save();
  assert.equal(savedProfiles[1], savedProfiles[0], 'a re-render with the same figures keeps the profile');
  bodyFigures.weightKg = 81;
  await dom.act(async () => setSession(done('c')));
  await save();
  assert.notEqual(savedProfiles[2], savedProfiles[1]);
  assert.equal((savedProfiles[2] as { weightKg: number }).weightKg, 81);
});

afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
after(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
