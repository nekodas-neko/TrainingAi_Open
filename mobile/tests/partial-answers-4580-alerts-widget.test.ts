// #4580 item 1. A readiness or Body Battery answer the server marked as missing a read can read lower than
// the truth. The health alerts must not post from it or record it as sent, and the widget must not be fed
// its figures. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HEALTH_ALERTS_FIRED_KEY, runHealthAlerts, type HealthAlertsRun } from '../src/features/health/data/health-alerts.ts';
import { batterySpec, readinessSpec } from '../src/features/health/data/models.ts';
import { energyForWidget, heldWrap, type HeldEnergy } from '../src/features/widgets/energy-hold.ts';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';

const today = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z');
const lowGood = { label: 'Low', score: 31, hasSufficientData: true };
const lowMarked = { ...lowGood, degraded: ['sleep'] };
const fever = { illnessFlag: 'fever', label: 'Moderate', hasSufficientData: true, degraded: ['sleep'] };
const calm = { stress: { current: 0, highMinutes: 0 } };
const stressed = { stress: { current: -1, highMinutes: 200 } };

function fixture() {
  const store = new Map<string, string>();
  const posted: string[] = [];
  const run = (sources: HealthAlertsRun['sources']) =>
    runHealthAlerts({
      storage: { get: async (k) => store.get(k) ?? null, set: async (k, v) => void store.set(k, v) },
      enabled: true,
      permission: true,
      today,
      sources,
      post: async (type) => {
        posted.push(type);
        return true;
      },
    });
  return { store, posted, run };
}

test('#4580 alerts: a marked readiness answer posts nothing and records nothing, and a good one later the same day alerts', async () => {
  const f = fixture();
  assert.deepEqual(await f.run({ readiness: lowMarked, battery: calm }), { status: 'checked', fired: [] });
  assert.deepEqual(f.posted, []);
  assert.equal(f.store.get(HEALTH_ALERTS_FIRED_KEY), undefined, 'nothing recorded as fired');
  assert.deepEqual(await f.run({ readiness: lowGood, battery: calm }), { status: 'checked', fired: ['readiness'] });
  assert.deepEqual(await f.run({ readiness: lowGood, battery: calm }), { status: 'checked', fired: [] });
  assert.deepEqual(f.posted, ['readiness'], 'once');
});

test('#4580 alerts: a marked illness answer does not post a fever, and neither answer marked is no data', async () => {
  const f = fixture();
  assert.deepEqual(await f.run({ readiness: fever, battery: null }), { status: 'no-data' });
  assert.deepEqual(await f.run({ readiness: fever, battery: { ...stressed, degraded: ['hr'] } as never }), { status: 'no-data' });
  assert.deepEqual(f.posted, []);
});

test('#4580 alerts: a marked battery answer posts no stress alert and holds low readiness back until a good one', async () => {
  const f = fixture();
  const markedStress = { ...stressed, degraded: ['hr'] };
  assert.deepEqual(await f.run({ readiness: lowGood, battery: markedStress }), { status: 'checked', fired: [] });
  assert.deepEqual(f.posted, []);
  assert.equal(f.store.get(HEALTH_ALERTS_FIRED_KEY), undefined);
  // The good battery shows stress, which replaces low readiness, as it always did.
  assert.deepEqual(await f.run({ readiness: lowGood, battery: stressed }), { status: 'checked', fired: ['stress'] });
});

test('#4580 alerts: a marked readiness answer does not stop a good battery answer alerting', async () => {
  const f = fixture();
  assert.deepEqual(await f.run({ readiness: lowMarked, battery: stressed }), { status: 'checked', fired: ['stress'] });
});

test('#4580 alerts: unmarked answers behave as before', async () => {
  const f = fixture();
  assert.deepEqual(await f.run({ readiness: lowGood, battery: calm }), { status: 'checked', fired: ['readiness'] });
  const g = fixture();
  assert.deepEqual(await g.run({ readiness: null, battery: calm }), { status: 'checked', fired: [] });
});

// The widget: what it is fed from a readiness / battery answer.
type Held<T> = HeldEnergy<{ date: string; answer: T }>;
const readiness = (score: number, degraded?: string[]) =>
  readinessSpec(today).schema.parse({ readinessDisplayScore: score, hasSufficientData: true, ...(degraded ? { degraded } : {}) });
const battery = (current: number, degraded?: string[]) =>
  batterySpec(today).schema.parse({
    current, label: 'Ok', trend: 'steady', anchor: 50, anchorSource: 'sleep', anchorProvisional: false,
    charged: 0, drained: 0, hasData: true, series: [], ...(degraded ? { degraded } : {}),
  });
const fed = <T extends object>(held: Held<T>, answer: T | null, at: number | null, now = noon) =>
  energyForWidget(held, heldWrap(answer, today), at, today, now);

test('#4580 widget: a marked readiness or battery answer is not what the widget is fed; the last good one is', () => {
  const good = readiness(72);
  const first = fed<ReturnType<typeof readiness>>(null, good, noon);
  assert.equal(first.use?.answer, good);
  const marked = readiness(40, ['sleep']);
  const second = fed(first.held, marked, null, noon + 5 * 60_000);
  assert.equal(second.use?.answer, good);
  const goodBattery = battery(80);
  const heldBattery = fed<ReturnType<typeof battery>>(null, goodBattery, noon);
  assert.equal(fed(heldBattery.held, battery(30, ['hr']), null, noon + 60_000).use?.answer, goodBattery);
});

test('#4580 widget: with nothing held, or past half an hour, a marked answer is not held (the hook then passes it through)', () => {
  const marked = readiness(40, ['sleep']);
  assert.equal(fed<ReturnType<typeof readiness>>(null, marked, null).use, null);
  const held: Held<ReturnType<typeof readiness>> = { good: { date: today, answer: readiness(72) } as never, date: today, at: noon };
  assert.equal(fed(held, marked, null, noon + HELD_COPY_MS + 1).use, null);
});

test('#4580 widget: an unmarked answer is fed as before', () => {
  const next = readiness(65);
  assert.equal(fed<ReturnType<typeof readiness>>(null, next, noon).use?.answer, next);
});

// The hook, rendered; and the widget root's wiring (the repo reads WidgetSync's source for this, as home-widgets.test.ts does).
import { readFile } from 'node:fs/promises';
import { here, loadDom } from './fixtures/dom-harness.ts';

const dom = await loadDom([]);
const { useHeldAnswer } = await import(here('../../src/features/widgets/use-held-energy.ts'));
let given: unknown[] = [];
let mount = 0;
function Probe({ data, at }: { data: object | null; at: number | null }) {
  given.push(useHeldAnswer(data, at, today));
  return null;
}
const render = (data: object | null, at: number | null) => dom.act(async () => dom.root.render(dom.h(Probe, { key: mount, data, at })));

test('#4580 widget hook: a marked answer gives back the good one while it is held', async () => {
  given = [];
  const good = battery(80);
  await render(good, Date.now());
  assert.equal(given.at(-1), good);
  await render(battery(20, ['hr']), null);
  assert.equal(given.at(-1), good);
  const fresh = battery(60);
  await render(fresh, Date.now());
  assert.equal(given.at(-1), fresh);
});

test('#4580 widget hook: with nothing held a marked answer is passed through, never nothing', async () => {
  // Given nothing, the native widget drops all four scores and asks the person to open the app.
  given = [];
  mount++; // a fresh hook, holding nothing
  const marked = readiness(20, ['sleep']);
  await render(marked, null);
  assert.equal(given.at(-1), marked);
  await render(null, null);
  assert.equal(given.at(-1), null, 'no answer at all is still no data');
});

test('#4580 widget hook: past the half hour the marked answer is passed through', async () => {
  given = [];
  mount++;
  const good = battery(80);
  await render(good, Date.now() - HELD_COPY_MS - 60_000); // a good answer the server gave over half an hour ago
  assert.equal(given.at(-1), good);
  const marked = battery(20, ['hr']);
  await render(marked, null);
  assert.equal(given.at(-1), marked);
});

test('#4580 evening check-in: a marked Body Battery answer seeds nothing', async () => {
  const { eveningBatteryLabel } = await import('../src/features/nutrition/data/evening-battery-label.ts');
  assert.equal(eveningBatteryLabel({ hasData: true, label: 'Low' }), 'Low');
  assert.equal(eveningBatteryLabel({ hasData: true, label: 'Low', degraded: ['workouts'] }), null);
  assert.equal(eveningBatteryLabel({ hasData: true, label: 'Low', degraded: [] }), 'Low');
  assert.equal(eveningBatteryLabel({ hasData: false, label: 'Low' }), null);
  assert.equal(eveningBatteryLabel(null), null);
  const sheet = await readFile(new URL('../src/features/nutrition/components/EndOfDaySheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /batteryLabel: eveningBatteryLabel\(battery\.data\)/);
  assert.doesNotMatch(sheet, /battery\.data\.label as/);
});

test('#4580 widget: the snapshot is built from the held readiness and battery, never the raw answers', async () => {
  const source = await readFile(new URL('../src/features/widgets/WidgetSync.tsx', import.meta.url), 'utf8');
  assert.match(source, /useHeldAnswer\(readinessState\.data,/);
  assert.match(source, /useHeldAnswer\(batteryState\.data,/);
  assert.doesNotMatch(source, /readinessState\.data \?|battery: batteryState/);
  assert.match(source, /battery: batteryData,/);
  assert.match(source, /readiness: readinessData,/);
  // #4952: the chips are built in build-snapshot.ts, at the debounced write, from that held answer.
  const built = await readFile(new URL('../src/features/widgets/build-snapshot.ts', import.meta.url), 'utf8');
  assert.match(built, /homeScoreChips\(input\.readiness,/);
});

// The held-answer timer would keep the runner alive; unmount ends it.
test('#4580 widget hook: unmounted', async () => {
  await dom.act(async () => dom.root.render(null));
});

test('#4580 home: the readiness question is not put on a marked answer\'s score', async () => {
  const source = await readFile(new URL('../src/features/home/data/useReadinessQuestion.ts', import.meta.url), 'utf8');
  assert.match(source, /isMarked\(readiness\.data\) \? null : currentReadinessScore\(readiness\.data, health\.today\)/);
});
