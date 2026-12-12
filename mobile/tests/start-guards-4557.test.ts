// #4557 fix round: guards for each rule of the Start retry, through the real journal store and resources.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { sessionPreparationSpec } from '../src/features/workouts/data/models.ts';
import { sessionId } from './logging-fixture.ts';
import { rig, heldRm, markedRm, rmOf } from './start-rig-4557.ts';

const spec = () => sessionPreparationSpec(sessionId);

test('#4557 the retry fires only for a missing starting estimates: another named read reads once, no copy', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  const before = r.reads();
  r.setLive(r.answer(markedRm, false, (x) => (x.degraded = ['activity week'])));
  const { workout } = await r.started();
  assert.equal(r.reads() - before, 1, 'no retry');
  assert.equal(rmOf(workout), markedRm, 'no copy');
});

test('#4557 marked then an unmarked retry with a good preview held: the retry\'s answer, never the copy', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  r.replies.push(r.answer(markedRm, true), r.answer(80, false));
  assert.equal(rmOf((await r.started()).workout), 80);
});

test('#4557 the retry asks for what the first read asked for, deload flag included', async (t) => {
  const plain = await rig(t);
  plain.replies.push(plain.answer(markedRm, true), plain.answer(markedRm, true));
  await plain.started();
  assert.equal(plain.queries.length, 2);
  assert.deepEqual(plain.queries[1], plain.queries[0]);
  assert.deepEqual(plain.queries[1], { tab: sessionId });

  const deload = await rig(t);
  deload.replies.push(deload.answer(markedRm, true), deload.answer(markedRm, true));
  await deload.started({ aiDeload: true });
  assert.deepEqual(deload.queries[1], deload.queries[0]);
  assert.deepEqual(deload.queries[1], { tab: sessionId, aiDeload: '1' });
});

// A second lift, cloned from the first, so matching by position and by id can be told apart.
const twoLifts = (x: any, rm: number, extra?: (second: any) => void) => {
  const second = JSON.parse(JSON.stringify(x.exercises[0]));
  second.sessionExerciseId = '10000000-0000-4000-8000-0000000000aa';
  second.name = 'Made-up row';
  second.estimated1rm = rm + 1;
  extra?.(second);
  x.exercises[0].estimated1rm = rm;
  x.exercises.push(second);
  x.session.exercises.push({ id: second.sessionExerciseId, exerciseName: second.name, position: 1 });
};
const rmsOf = (json: string | undefined | null) =>
  json ? (JSON.parse(json).exercises as any[]).map((e) => e.estimated1rm) : [];

test('#4557 a lift takes the copy by id, name and set count, never by position', async (t) => {
  const make = async (copy: (x: any) => void) => {
    const r = await rig(t);
    // held copy: lifts in the opposite order, with their own numbers
    await r.preview(r.answer(0, false, (x) => { twoLifts(x, 100); copy(x); }));
    r.replies.push(r.answer(0, true, (x) => twoLifts(x, 10)), r.answer(0, true, (x) => twoLifts(x, 10)));
    return rmsOf((await r.started()).workout);
  };
  assert.deepEqual(await make(() => {}), [100, 101], 'same lifts: both from the copy');
  assert.deepEqual(await make((x) => x.exercises.reverse()), [100, 101], 'reordered copy: still each by id');
  assert.deepEqual(await make((x) => (x.exercises[1].name = 'Renamed')), [100, 11], 'renamed: that lift stays live');
  assert.deepEqual(
    await make((x) => {
      x.exercises[1].sessionExerciseId = '10000000-0000-4000-8000-0000000000bb';
      x.session.exercises[1].id = '10000000-0000-4000-8000-0000000000bb';
    }),
    [100, 11],
    'another id with the same name: that lift stays live',
  );
  assert.deepEqual(
    await make((x) => x.exercises[1].progressionStyle.push({ pct: 80, reps: 4, restSec: 150, useFor1rm: true })),
    [100, 11],
    'set count differs: that lift stays live',
  );
});

test('#4557 Start with another session\'s preview held makes no use of it', async (t) => {
  const r = await rig(t);
  const other = sessionPreparationSpec('another-session');
  r.others.set('another-session', r.answer(heldRm, false));
  await r.resources.load(other, true);
  assert.notEqual(r.resources.heldGoodCopy(other), null, 'the other session\'s copy is held');
  r.replies.push(r.answer(markedRm, true), r.answer(markedRm, true));
  assert.equal(rmOf((await r.started()).workout), markedRm);
});

test('#4557 the deload read uses the deload preview and a normal read the normal one', async (t) => {
  const r = await rig(t);
  const deloadSpec = sessionPreparationSpec(sessionId, true);
  r.replies.push(r.answer(100, false));
  await r.resources.load(spec(), true);
  r.replies.push(r.answer(200, false));
  await r.resources.load(deloadSpec, true);
  r.replies.push(r.answer(markedRm, true), r.answer(markedRm, true));
  assert.equal(rmOf((await r.started()).workout), 100, 'normal start: the normal preview');
  const d = await rig(t);
  d.replies.push(d.answer(100, false));
  await d.resources.load(sessionPreparationSpec(sessionId), true);
  d.replies.push(d.answer(200, false));
  await d.resources.load(deloadSpec, true);
  d.replies.push(d.answer(markedRm, true), d.answer(markedRm, true));
  assert.equal(rmOf((await d.started({ aiDeload: true })).workout), 200, 'deload start: the deload preview');
});

test('#4557 heldGoodCopy: the person\'s own write ends it, a background one does not', async (t) => {
  for (const [label, end, ends] of [
    ['invalidate', (r: any) => r.resources.invalidate(['/api/workout-data']), true],
    ['replace', (r: any) => r.resources.replace(spec(), r.answer(heldRm, false)), true],
    ['forget', (r: any) => r.resources.forget(spec()), true],
    ['background invalidate', (r: any) => r.resources.invalidate(['/api/workout-data'], undefined, { background: true }), false],
  ] as const) {
    const r = await rig(t);
    await r.preview(r.answer(heldRm, false));
    assert.notEqual(r.resources.heldGoodCopy(spec()), null, `${label}: held first`);
    await end(r);
    if (ends) assert.equal(r.resources.heldGoodCopy(spec()), null, label);
    else assert.notEqual(r.resources.heldGoodCopy(spec()), null, label);
  }
});

test('#4557 heldGoodCopy: null with no good answer, for a marked copy, and for a clock set back', async (t) => {
  const none = await rig(t);
  assert.equal(none.resources.heldGoodCopy(spec()), null, 'never taken');
  const marked = await rig(t);
  await marked.preview(marked.answer(markedRm, true));
  assert.equal(marked.resources.heldGoodCopy(spec()), null, 'marked');
  const back = await rig(t);
  await back.preview(back.answer(heldRm, false));
  back.advance(-60_000);
  assert.equal(back.resources.heldGoodCopy(spec()), null, 'clock set back');
});

test('#4557 heldGoodCopy: used at exactly HELD_COPY_MS, not 1 ms past it', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  r.advance(HELD_COPY_MS);
  assert.notEqual(r.resources.heldGoodCopy(spec()), null);
  r.advance(1);
  assert.equal(r.resources.heldGoodCopy(spec()), null);
});

test('#4557 heldGoodCopy: a marked answer arriving later never replaces the held good copy', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  await r.preview(r.answer(markedRm, true));
  const held = r.resources.heldGoodCopy(spec()) as any;
  assert.ok(held && !held.degraded, 'still the good copy');
});

test('#4557 an expected failure of the retry (offline, too slow) adds no report; an unreadable answer does', async (t) => {
  const { mock } = await import('node:test');
  const { errorReporter } = await import('../src/core/reporting/index.ts');
  const spy = mock.method(errorReporter, 'report', () => {});
  t.after(() => spy.mock.restore());
  const offline = await rig(t);
  offline.replies.push(offline.answer(markedRm, true), new Error('offline'));
  await offline.started();
  const slow = await rig(t, 20);
  slow.replies.push(slow.answer(markedRm, true), 'never');
  await slow.started();
  assert.equal(spy.mock.callCount(), 0, 'handled, expected cases');
  const odd = await rig(t);
  odd.replies.push(odd.answer(markedRm, true), { not: 'a session answer' });
  const { workout } = await odd.started();
  assert.equal(rmOf(workout), markedRm, 'still starts on the first answer');
  assert.equal(spy.mock.callCount(), 1, 'a genuinely unexpected shape is reported');
});
