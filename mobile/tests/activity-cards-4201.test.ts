import assert from 'node:assert/strict';
import test from 'node:test';
import { activityCards, doneScreenInputs } from '../src/features/activities/data/activity-cards.ts';
import { activitySummary, stepTargetProgress } from '../src/features/activities/data/activity-summary.ts';
import { CadenceLog } from '../src/features/activities/data/walk-pace.ts';

const start = Date.parse('2030-01-02T02:00:00Z');
const activeSec = 1800;
const session = { startMs: start, endMs: start + activeSec * 1000, activeSec };
const profile = { heightCm: 170, maxHr: 180, restingHr: 60, ageYears: 30, weightKg: 70, sex: 'male' };
const tz = 'Australia/Brisbane';

function strapLog(spm = 110) {
  const log = new CadenceLog(start);
  log.restore(Array.from({ length: activeSec }, (_, t) => [t, spm] as [number, number]));
  return log;
}
const hrWindow = {
  avgHr: 130,
  maxHr: 160,
  readings: Array.from({ length: 90 }, (_, i) => ({
    timestamp: new Date(start + i * 20_000).toISOString(),
    bpm: 110 + (i % 50),
  })),
};
const build = (over: Record<string, unknown> = {}, prof: Record<string, unknown> = profile) => {
  const summary = activitySummary({ session, profile: prof, ...over });
  return activityCards({ typeLabel: 'Treadmill', timezone: tz, summary, session, savedSteps: null, ...over });
};

test('the header names the type, the local day and the time range', () => {
  const cards = build();
  assert.equal(cards.title, 'Treadmill');
  assert.match(cards.when, /12:00 pm – 12:30 pm$/); // 02:00Z is noon in Brisbane
});

test('with no data at all only the time tile is left: no steps card hero, no HR, no step rate', () => {
  const cards = build();
  assert.equal(cards.steps, null);
  assert.equal(cards.heartRate, null);
  assert.equal(cards.stepRate, null);
  assert.deepEqual(cards.tiles.map((t) => t.label), ['Time']);
  assert.equal(cards.tiles[0].value, '30 min');
  for (const tile of cards.tiles) assert.ok(tile.value !== '' && tile.value !== '—');
});

test('no HR card without heart rate; a cadence log alone still gives steps, distance, pace and step rate', () => {
  const cards = build({ cadence: strapLog() });
  assert.equal(cards.heartRate, null);
  assert.equal(cards.steps!.source, 'from your strap');
  assert.deepEqual(cards.tiles.map((t) => t.label), ['Time', 'Distance (est.)', 'Pace (est.)']);
  assert.ok(cards.stepRate!.avgSpm > 100);
});

test('a typed distance drops the "est." labels and the steps are marked as estimated from it', () => {
  const summary = activitySummary({ session, profile, typedDistanceKm: 3 });
  const cards = activityCards({ typeLabel: 'Treadmill', timezone: tz, summary, session, savedSteps: 4200 });
  assert.deepEqual(cards.tiles.map((t) => t.label), ['Time', 'Distance', 'Pace']);
  assert.equal(cards.steps!.value, '4,200');
  assert.equal(cards.steps!.source, 'est. from distance');
});

test('the step-target line and bar appear only with a target', () => {
  const summary = activitySummary({ session, profile, healthConnectSteps: 2000 });
  const base = { typeLabel: 'Treadmill', timezone: tz, summary, session, savedSteps: null };
  assert.equal(activityCards(base).steps!.target, null);
  assert.equal(activityCards({ ...base, stepTargetPerDay: 0 }).steps!.target, null);
  const target = activityCards({ ...base, stepTargetPerDay: 8000 }).steps!.target!;
  assert.equal(target.pct, 0.25);
  assert.equal(target.line, "This session: 25% of today's 8,000-step target");
});

test('the HR card shows average, max, calories, the chart on zone bands, and zone minutes', () => {
  const hr = build({ hr: hrWindow }).heartRate!;
  assert.deepEqual(hr.tiles.map((t) => t.label), ['Average', 'Max', 'Calories (est.)']);
  assert.equal(hr.chart!.axisLabels[0], '0');
  assert.ok(hr.chart!.bands.length > 0);
  assert.ok(hr.chart!.bands.every((b) => b.from >= hr.chart!.domain[0] && b.to <= hr.chart!.domain[1]));
  assert.ok(hr.zones!.every((z) => z.seconds > 0 && z.label === (z.minutes < 1 ? '<1 min' : `${z.minutes} min`)));
});

test('zone legend minutes never add up to more than the active time', () => {
  const hr = build({ hr: hrWindow }).heartRate!;
  const total = hr.zones!.reduce((sum, z) => sum + z.minutes, 0);
  assert.ok(total > 0 && total <= activeSec / 60);
});

test('only zones with time are listed', () => {
  const flat = { avgHr: 100, maxHr: 101, readings: Array.from({ length: 60 }, (_, i) => ({
    timestamp: new Date(start + i * 20_000).toISOString(), bpm: 100 })) };
  const hr = build({ hr: flat }).heartRate!;
  assert.equal(hr.zones!.length, 1);
});

test('no Calories tile without weight, age or sex; the other HR tiles stay', () => {
  for (const missing of ['weightKg', 'ageYears', 'sex']) {
    const hr = build({ hr: hrWindow }, { ...profile, [missing]: null }).heartRate!;
    assert.deepEqual(hr.tiles.map((t) => t.label), ['Average', 'Max'], missing);
  }
});

test('without zones (no max or resting HR) the chart has no bands and there is no legend', () => {
  const hr = build({ hr: hrWindow }, { ...profile, maxHr: null }).heartRate!;
  assert.equal(hr.chart!.bands.length, 0);
  assert.equal(hr.zones, null);
});

test('a GPS route replaces the estimate and is not marked est.', () => {
  const summary = activitySummary({ session, profile, healthConnectSteps: 3000 });
  const cards = activityCards({
    typeLabel: 'Walk', timezone: tz, summary, session, savedSteps: null,
    route: { distanceKm: 2.5, avgPaceSecPerKm: 720 },
  });
  assert.deepEqual(cards.tiles.map((t) => [t.label, t.value]), [['Time', '30 min'], ['Distance', '2.50'], ['Pace', '12:00']]);
});

test('stepTargetProgress is the one formula both views use', () => {
  assert.deepEqual(stepTargetProgress(2000, 8000), { target: 8000, pct: 0.25 });
  assert.equal(stepTargetProgress(9000, 8000)!.pct, 1);
  assert.equal(stepTargetProgress(2000, 0), null);
  assert.equal(stepTargetProgress(null, 8000), null);
});

test('the Time tile reads like the rest of the app: "45 min", "1h 02m", with no h:mm unit (#4350)', () => {
  const timeTile = (activeSec: number) =>
    activityCards({
      typeLabel: 'Walk', timezone: tz, savedSteps: null,
      summary: activitySummary({ session: { ...session, activeSec }, profile, healthConnectSteps: 3000 }),
      session: { ...session, activeSec },
    }).tiles.find((t) => t.label === 'Time');
  assert.deepEqual(timeTile(2700), { label: 'Time', value: '45 min' });
  assert.deepEqual(timeTile(3725), { label: 'Time', value: '1h 02m' });
});

test('a zone under a minute is listed as "<1 min", and the Time tile says so under a minute', () => {
  const short = { session: { startMs: start, endMs: start + 45_000, activeSec: 45 } };
  const flat = { avgHr: 100, maxHr: 101, readings: Array.from({ length: 3 }, (_, i) => ({
    timestamp: new Date(start + i * 15_000).toISOString(), bpm: 100 })) };
  const summary = activitySummary({ ...short, profile, hr: flat });
  const cards = activityCards({ typeLabel: 'Walk', timezone: tz, summary, ...short, savedSteps: null });
  assert.equal(cards.tiles[0].value, '<1 min');
  assert.deepEqual(cards.heartRate!.zones!.map((z) => z.label), ['<1 min']);
  assert.ok(cards.heartRate!.zones!.reduce((sum, z) => sum + z.seconds, 0) <= 45);
});

// The screen's wiring: cached profile, weight and plan in; summary and cards out.
const user = { sex: 'male', dateOfBirth: '1990-06-15', heightCm: 170 };
const now = new Date('2030-01-02T02:00:00Z');
function screen(over: Parameters<typeof doneScreenInputs>[0]) {
  const inputs = doneScreenInputs(over);
  const summary = activitySummary({
    session, hr: hrWindow, healthConnectSteps: 2000,
    profile: { ...inputs.profile, maxHr: 180, restingHr: 60 },
  });
  return activityCards({
    typeLabel: 'Treadmill', timezone: tz, summary, session, savedSteps: null,
    stepTargetPerDay: inputs.stepTargetPerDay,
  });
}
const plan = { walking: { targets: { stepsPerDay: 8000 } } };
const hrLabels = (c: ReturnType<typeof screen>) => c.heartRate!.tiles.map((t) => t.label);

test('screen wiring: weight, birth date and sex together give Calories', () => {
  assert.deepEqual(doneScreenInputs({ profile: { user }, latestWeightKg: 70, now }).profile,
    { heightCm: 170, sex: 'male', ageYears: 39, weightKg: 70 });
  assert.deepEqual(hrLabels(screen({ profile: { user }, latestWeightKg: 70, now })), ['Average', 'Max', 'Calories (est.)']);
});

test('screen wiring: no cached weight gives no Calories', () => {
  assert.deepEqual(hrLabels(screen({ profile: { user }, latestWeightKg: null, now })), ['Average', 'Max']);
  assert.deepEqual(hrLabels(screen({ profile: { user }, now })), ['Average', 'Max']);
});

test('screen wiring: no date of birth gives no Calories', () => {
  const noDob = { user: { ...user, dateOfBirth: null } };
  assert.deepEqual(hrLabels(screen({ profile: noDob, latestWeightKg: 70, now })), ['Average', 'Max']);
});

test('screen wiring: a cached plan target gives the target line, no cache gives none', () => {
  const withPlan = screen({ profile: { user }, latestWeightKg: 70, plan, now });
  assert.equal(withPlan.steps!.target!.line, "This session: 25% of today's 8,000-step target");
  assert.equal(screen({ profile: { user }, latestWeightKg: 70, plan: null, now }).steps!.target, null);
  assert.equal(screen({ profile: { user }, latestWeightKg: 70, plan: { walking: null }, now }).steps!.target, null);
});
