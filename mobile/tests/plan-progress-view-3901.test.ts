import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adherenceTiles,
  effortView,
  holdLastGood,
  liftRows,
  phaseStrip,
  pinOffset,
  pinPosition,
  planProgressOf,
  planProgressQuery,
  planProgressResponse,
  planProgressSpec,
  recapCardView,
  recapRows,
  screenBody,
  timelineView,
} from '../src/features/health/data/plan-progress-view.ts';

// Made-up lifts and numbers (the repository is public).
const timeline = (over: Record<string, unknown> = {}) => ({
  phases: [
    { phase: 'accumulation', windowWeeks: 4, state: 'current' },
    { phase: 'intensification', windowWeeks: 3, state: 'upcoming' },
    { phase: 'realisation', windowWeeks: 2, state: 'upcoming' },
    { phase: 'deload', windowWeeks: 1, state: 'upcoming' },
  ],
  currentPhase: 'accumulation',
  phaseStartedAt: '2026-06-01T00:00:00.000Z',
  weekNumber: 2,
  trainingWeeksDone: 1,
  windowWeeks: 4,
  overrunWeeks: 0,
  nextPhase: 'intensification',
  nextPhaseDue: '2026-06-29',
  ...over,
});
const session = (id: string, repShare: number | null, against = repShare != null && repShare < 1 ? 'short' : 'met') => ({
  workoutSessionId: id,
  day: '2026-06-02',
  planned: { kg: 80, reps: 8 },
  done: { kg: 80, reps: 8 },
  repShare,
  against,
  notComparedWhy: null,
});
const fixture = (over: Record<string, unknown> = {}) => ({
  programId: 'p1',
  progress: {
    timeline: timeline(),
    adherence: {
      sessions: { done: 3, planned: 4 },
      thisWeek: { done: 1, planned: 2 },
      weeks: [],
      repsHitShare: 0.93,
      restKeptShare: 0.5,
      effortByWeek: [
        { weekStart: '2026-06-01', easier: 1, asExpected: 3, harder: 0 },
        { weekStart: '2026-06-08', easier: 0, asExpected: 1, harder: 1 },
      ],
    },
    lifts: [
      {
        exerciseName: 'Test Press',
        role: 'primary',
        sessions: [session('a', 1), session('b', 0.75), session('c', 1), session('d', 1)],
        status: 'on-plan',
        verdict: 'on_plan',
        e1rm: { points: [], trend: null, changeKg: null },
      },
      {
        exerciseName: 'Test Row',
        role: 'secondary',
        sessions: [session('e', null)],
        status: 'holding',
        verdict: null,
        e1rm: { points: [], trend: null, changeKg: null },
      },
    ],
    nextTime: [
      { exerciseName: 'Test Press', direction: 'up', fromKg: 80, toKg: 82.5, sets: 3 as number | null, reps: 8 as number | null, why: 'more_load' as string | null, reason: 'You beat the plan, so the bar goes up' },
      { exerciseName: 'Test Row', direction: 'hold', fromKg: 60, toKg: 60, sets: null as number | null, reps: null as number | null, why: 'felt_hard' as string | null, reason: 'It felt hard, so the weight holds' },
      { exerciseName: 'Test Squat', direction: 'up', fromKg: 100, toKg: 102.5, sets: null as number | null, reps: null as number | null, why: null as string | null, reason: 'The plan moves the bar up' },
    ],
    ...over,
  },
});
const parse = (x: unknown) => planProgressResponse.parse(x);

test('the schema parses a fixture of the route response, extra fields and all', () => {
  const data = parse(fixture());
  assert.equal(data.progress?.timeline?.currentPhase, 'accumulation');
  assert.equal(data.progress?.lifts.length, 2);
  assert.equal(data.progress?.nextTime[0].toKg, 82.5);
});

test('progress: null parses and shows nothing on either surface', () => {
  const data = parse({ progress: null });
  assert.equal(planProgressOf(data), null);
  assert.equal(recapCardView(data), null);
  assert.equal(planProgressOf(undefined), null);
  assert.equal(recapCardView(undefined), null);
  const noTimeline = parse(fixture({ timeline: null }));
  assert.equal(planProgressOf(noTimeline), null);
  assert.equal(recapCardView(noTimeline), null);
});

test('the strip segments are the phase windows, drawn to scale', () => {
  const t = parse(fixture()).progress!.timeline!;
  const strip = phaseStrip(t);
  assert.deepEqual(strip.map((s) => s.label), ['Accum. · 4 wk', 'Intens. · 3', 'Realise · 2', 'Deload']);
  const total = 10;
  assert.deepEqual(strip.map((s) => s.fraction), [4 / total, 3 / total, 2 / total, 1 / total]);
  assert.ok(Math.abs(strip.reduce((n, s) => n + s.fraction, 0) - 1) < 1e-12);
  // The current segment is filled to its share of the window: week 2 of 4.
  assert.deepEqual(strip.map((s) => s.fill), [0.5, 0, 0, 0]);
  assert.equal(pinPosition(t), (4 / total) * 0.5);
});

test('the built-in 6/5/2/1 windows scale the same way, and a past phase is full', () => {
  const t = parse(
    fixture({
      timeline: timeline({
        phases: [
          { phase: 'accumulation', windowWeeks: 6, state: 'past' },
          { phase: 'intensification', windowWeeks: 5, state: 'current' },
          { phase: 'realisation', windowWeeks: 2, state: 'upcoming' },
          { phase: 'deload', windowWeeks: 1, state: 'upcoming' },
        ],
        currentPhase: 'intensification', windowWeeks: 5, weekNumber: 5, nextPhase: 'realisation',
      }),
    }),
  ).progress!.timeline!;
  const strip = phaseStrip(t);
  assert.deepEqual(strip.map((s) => s.fraction), [6 / 14, 5 / 14, 2 / 14, 1 / 14]);
  assert.deepEqual(strip.map((s) => s.fill), [1, 1, 0, 0]);
});

test('the heading, eyebrow, badge and next-phase line', () => {
  const view = timelineView(parse(fixture()).progress!.timeline!);
  assert.equal(view.heading, 'Accum. · week 2 of 4');
  assert.equal(view.eyebrow, 'Accum. · started 1 June');
  assert.equal(view.totalWeeksBadge, '10 wk');
  assert.equal(view.nextLine.map((r) => r.text).join(''), 'Intens. starts 29 June. The phase moves on by itself.');
  assert.deepEqual(view.nextLine.filter((r) => r.bold).map((r) => r.text), ['29 June']);
  assert.equal(view.overrun, null);
});

test('an overrun shows its badge and line, with the current segment full', () => {
  const t = parse(fixture({ timeline: timeline({ weekNumber: 5, overrunWeeks: 1 }) })).progress!.timeline!;
  const view = timelineView(t);
  assert.equal(view.overrun?.badge, 'Over by 1 week');
  assert.equal(view.overrun?.line, 'Accum. has run 5 weeks of 4. The next plan moves to Intens.');
  assert.equal(phaseStrip(t)[0].fill, 1);
  const two = timelineView(parse(fixture({ timeline: timeline({ weekNumber: 6, overrunWeeks: 2 }) })).progress!.timeline!);
  assert.equal(two.overrun?.badge, 'Over by 2 weeks');
});

test('the three tiles read the route and show a dash for a missing share', () => {
  const a = parse(fixture()).progress!.adherence;
  assert.deepEqual(adherenceTiles(a), [
    { value: '3 of 4', label: 'Sessions', caption: 'planned so far' },
    { value: '93%', label: 'Reps hit', caption: 'of planned' },
    { value: '50%', label: 'Rest kept', caption: 'full rest taken' },
  ]);
  const none = adherenceTiles({ ...a, repsHitShare: null, restKeptShare: null });
  assert.equal(none[1].value, '–');
  assert.equal(none[2].value, '–');
});

test('a lift row: its next bar, its columns by share of reps, its status word', () => {
  const rows = liftRows(parse(fixture()).progress!);
  assert.equal(rows[0].name, 'Test Press');
  assert.equal(rows[0].next, 'Next: 3 × 8 @ 82.5 kg');
  assert.deepEqual(rows[0].columns.map((c) => [c.fill, c.kind]), [[1, 'done'], [0.75, 'missed'], [1, 'done'], [1, 'done']]);
  assert.deepEqual(rows[0].status, { word: 'On plan', icon: 'check' });
  assert.deepEqual(rows[1].status, { word: 'Holding', icon: 'minus' });
  // No plan to compare: an empty column, not a full one.
  assert.deepEqual(rows[1].columns.map((c) => [c.fill, c.kind]), [[0, 'done']]);
});

test('in a deload phase the columns take the deload tone, and a miss still reads as missed', () => {
  const data = parse(
    fixture({
      timeline: timeline({ currentPhase: 'deload', phases: timeline().phases.map((p) => ({ ...p, state: p.phase === 'deload' ? 'current' : 'past' })) }),
    }),
  ).progress!;
  const kinds = liftRows(data)[0].columns.map((c) => c.kind);
  assert.deepEqual(kinds, ['deload', 'missed', 'deload', 'deload']);
});

test('a pound lift reads in pounds', () => {
  const rows = liftRows(parse(fixture()).progress!, (name) => (name === 'Test Press' ? 'lb' : 'kg'));
  assert.equal(rows[0].next, 'Next: 3 × 8 @ 182.5 lb');
  assert.equal(rows[1].next, 'Next: 60 kg');
});

test('the effort bar totals the tapped answers', () => {
  const view = effortView(parse(fixture()).progress!.adherence.effortByWeek);
  assert.equal(view.total, 6);
  assert.deepEqual(view.parts.map((p) => [p.label, p.count]), [['Easier', 1], ['As expected', 4], ['Harder', 1]]);
  assert.equal(effortView([]).total, 0);
});

test('the recap lists every lift that changes, and a hold only with its reason', () => {
  const rows = recapRows(parse(fixture()).progress!);
  assert.deepEqual(rows, [
    { name: 'Test Press', direction: 'up', change: '82.5 kg next time', reason: 'You beat the plan, so the bar goes up' },
    { name: 'Test Row', direction: 'hold', change: 'Same weight', reason: 'It felt hard, so the weight holds' },
    { name: 'Test Squat', direction: 'up', change: '102.5 kg next time', reason: 'The plan moves the bar up' },
  ]);
  const card = recapCardView(parse(fixture()));
  assert.equal(card?.eyebrow, 'Plan progress');
  assert.equal(card?.heading, 'Accum. · week 2 of 4');
  assert.equal(card?.strip.length, 4);
});

test('a hold with no reason is left out, and an up or down move with no reason is shown', () => {
  const data = fixture();
  data.progress.nextTime = [
    { exerciseName: 'Test Press', direction: 'hold', fromKg: 80, toKg: 80, sets: null, reps: null, why: null, reason: 'The plan holds the bar' },
    { exerciseName: 'Test Squat', direction: 'up', fromKg: 100, toKg: 102.5, sets: null as number | null, reps: null as number | null, why: null as string | null, reason: 'The plan moves the bar up' },
    { exerciseName: 'Test Row', direction: 'down', fromKg: 60, toKg: 57.5, sets: null, reps: null, why: null, reason: 'The plan brings the bar down' },
  ];
  const rows = recapRows(parse(data).progress!);
  assert.deepEqual(rows.map((r) => [r.name, r.direction, r.reason]), [
    ['Test Squat', 'up', 'The plan moves the bar up'],
    ['Test Row', 'down', 'The plan brings the bar down'],
  ]);
});

test('the recap shows nothing when every lift only holds with no reason, or there is no change data', () => {
  const stay = fixture();
  stay.progress.nextTime = stay.progress.nextTime.map((c) => ({ ...c, direction: 'hold' as const, why: null }));
  assert.equal(recapCardView(parse(stay)), null);
  assert.equal(recapCardView(parse(fixture({ nextTime: [] }))), null);
});

test('the requests send only all and next, and never anything else', () => {
  assert.deepEqual(planProgressQuery({}), {});
  assert.deepEqual(planProgressQuery({ next: true }), { next: '1' });
  assert.deepEqual(planProgressQuery({ all: true, next: true }), { all: '1', next: '1' });
  assert.deepEqual(planProgressQuery({ all: false, next: true }), { next: '1' });
  for (const opts of [{}, { next: true }, { all: true }, { all: true, next: true }]) {
    const spec = planProgressSpec(opts);
    assert.equal(spec.path, '/api/ai-periodization/plan-progress');
    for (const key of Object.keys(spec.query)) assert.ok(['all', 'next'].includes(key), key);
  }
  assert.equal(planProgressSpec({ all: true }).query.all, '1');
  assert.equal(planProgressSpec({ next: true }).query.all, undefined);
});

test('a key change with null data keeps the last good answer on show and reads busy', () => {
  const good = parse(fixture());
  assert.deepEqual(holdLastGood(null, good), { shown: good, stale: true });
  assert.deepEqual(holdLastGood(undefined, good), { shown: good, stale: true });
  assert.deepEqual(holdLastGood(good, null), { shown: good, stale: false });
  assert.deepEqual(holdLastGood(null, null), { shown: null, stale: false });
  assert.notEqual(planProgressOf(holdLastGood(null, good).shown), null);
});

test('the started date is the local day, not the UTC slice', () => {
  const t = parse(fixture({ timeline: timeline({ phaseStartedAt: '2026-05-31T22:00:00.000Z' }) })).progress!.timeline!;
  // 22:00 UTC on 31 May is 08:00 on 1 June in Sydney, and still 31 May in UTC.
  assert.equal(timelineView(t, 'Australia/Sydney').eyebrow, 'Accum. · started 1 June');
  assert.equal(timelineView(t, 'UTC').eyebrow, 'Accum. · started 31 May');
  // The next-phase date is already a local day string and passes through untouched.
  assert.equal(timelineView(t, 'Australia/Sydney').nextLine[1].text, '29 June');
});

test('plan progress opened from the recap is its own entry on the stack, marked fromRecap', async () => {
  const stack = await import('../src/app/navigation/stack.ts');
  let nav = stack.push(stack.initialNavigation, { screen: 'workout-log', workoutId: 'w1' });
  nav = stack.push(nav, { screen: 'plan-progress', fromRecap: true });
  const top = stack.top(nav);
  assert.equal(top?.screen, 'plan-progress');
  assert.equal(top?.screen === 'plan-progress' && top.fromRecap, true);
  nav = stack.push(stack.initialNavigation, { screen: 'plan-progress' });
  const health = stack.top(nav);
  assert.equal(health?.screen === 'plan-progress' && !!health.fromRecap, false);
});

test('the screen body: an error with nothing saved, no plan, and a baseline each read as themselves', () => {
  assert.equal(screenBody(null, 'Could not load'), 'error');
  assert.equal(screenBody(null, null), 'waiting');
  assert.equal(screenBody(parse({ progress: null }), null), 'no-plan');
  assert.equal(screenBody(parse(fixture({ timeline: null })), null), 'baseline');
  assert.equal(screenBody(parse(fixture()), null), 'plan');
  // A saved answer wins over a refresh error: the screen keeps showing what it has.
  assert.equal(screenBody(parse(fixture()), 'Could not load'), 'plan');
});

test('a column is missed by the route\'s against field, not by its share', () => {
  const data = fixture();
  data.progress.lifts[0].sessions = [session('a', 0.9, 'met'), session('b', 1, 'short')];
  const cols = liftRows(parse(data).progress!)[0].columns;
  assert.deepEqual(cols.map((c) => c.kind), ['done', 'missed']);
});

test('the pin counts the gaps between segments it has crossed', () => {
  // 4 segments, 2 px gaps, 306 px wide: 300 px of segments. Pin at 0.4 sits in the second (index 1).
  assert.equal(pinOffset(306, 2, 4, 1, 0.4), 300 * 0.4 + 2);
  assert.equal(pinOffset(306, 2, 4, 0, 0), 0);
  assert.equal(pinOffset(306, 2, 4, 3, 1), 304);
  assert.equal(pinOffset(0, 2, 4, 0, 0.5), 0);
});

test('a lift whose stored plan has no sets or reps keeps the load-only line', () => {
  const data = parse(fixture()).progress!;
  data.nextTime = data.nextTime.map((c) => ({ ...c, sets: 3, reps: null }));
  assert.equal(liftRows(data)[0].next, 'Next: 82.5 kg');
});

test('the recap card and the lift row print the same pounds weight (#4249)', () => {
  const data = fixture();
  data.progress.nextTime = [
    { exerciseName: 'Test Press', direction: 'up', fromKg: 9, toKg: 10, sets: null, reps: null, why: null, reason: 'The plan moves the bar up' },
  ];
  const unitOf = () => 'lb' as const;
  const progress = parse(data).progress!;
  const row = liftRows(progress, unitOf).find((r) => r.name === 'Test Press')!;
  // 10 kg is 22.05 lb: the workout opens at the next 2.5 lb step, 22.5 lb.
  assert.equal(row.next, 'Next: 22.5 lb');
  assert.equal(recapRows(progress, unitOf)[0].change, '22.5 lb next time');
});
