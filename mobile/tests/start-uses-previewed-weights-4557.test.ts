// #4557. Start builds on the weights the preview showed when the answer it reads is marked as missing
// its starting estimates. Through the real journal store and the real resource layer; made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { sessionPreparationSpec } from '../src/features/workouts/data/models.ts';
import { sessionId } from './logging-fixture.ts';
import { rig, heldRm, markedRm, rmOf } from './start-rig-4557.ts';

test('#4557 marked, then unmarked on the retry: the unmarked answer is used, two reads', async (t) => {
  const r = await rig(t);
  r.replies.push(r.answer(markedRm, true), r.answer(80, false));
  const { workout } = await r.started();
  assert.equal(r.reads(), 2);
  assert.equal(rmOf(workout), 80);
});

test('#4557 marked twice with a good preview held: Start builds on the preview weights', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  const before = r.reads();
  r.replies.push(r.answer(markedRm, true), r.answer(markedRm, true));
  const { workout } = await r.started();
  assert.equal(r.reads() - before, 2, 'one extra read at most');
  assert.equal(rmOf(workout), heldRm);
});

test('#4557 the lifts and set counts come from the live answer when the plan changed since the preview', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  // The live plan now has a different set count for the lift: the copy cannot be laid over it.
  const changed = (rm: number) =>
    r.answer(rm, true, (x) => {
      x.exercises[0].progressionStyle = [...x.exercises[0].progressionStyle, { pct: 80, reps: 4, restSec: 150, useFor1rm: true }];
    });
  const probe = JSON.parse(JSON.stringify(r.f.response));
  r.replies.push(changed(markedRm), changed(markedRm));
  const { workout } = await r.started();
  assert.equal(rmOf(workout), markedRm, 'a lift whose set count differs keeps the live answer');
  assert.equal(JSON.parse(workout!).exercises[0].sets.length, probe.exercises[0].progressionStyle.length + 1);
});

test('#4557 marked twice and nothing usable held: today\'s behaviour (the marked answer)', async (t) => {
  const none = await rig(t);
  none.replies.push(none.answer(markedRm, true), none.answer(markedRm, true));
  assert.equal(rmOf((await none.started()).workout), markedRm, 'no preview');

  const old = await rig(t);
  await old.preview(old.answer(heldRm, false));
  old.advance(HELD_COPY_MS + 1_000);
  old.replies.push(old.answer(markedRm, true), old.answer(markedRm, true));
  assert.equal(rmOf((await old.started()).workout), markedRm, 'expired preview');

  // Brisbane: the copy is taken at 23:50 and Start is pressed at 00:10, inside the half hour but a new day.
  const yesterday = await rig(t, 5_000, Date.parse('2026-12-10T13:50:00Z'));
  await yesterday.preview(yesterday.answer(heldRm, false));
  yesterday.advance(20 * 60_000);
  yesterday.replies.push(yesterday.answer(markedRm, true), yesterday.answer(markedRm, true));
  assert.equal(rmOf((await yesterday.started()).workout), markedRm, 'yesterday\'s preview');

  const marked = await rig(t);
  await marked.preview(marked.answer(markedRm, true));
  marked.replies.push(marked.answer(markedRm, true), marked.answer(markedRm, true));
  assert.equal(rmOf((await marked.started()).workout), markedRm, 'a marked preview is never a copy');
});

test('#4557 another session\'s preview is never used', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  // The held copy is keyed by session: asking for a different session finds nothing.
  assert.equal(r.resources.heldGoodCopy(sessionPreparationSpec('another-session')), null);
  assert.notEqual(r.resources.heldGoodCopy(sessionPreparationSpec(sessionId)), null);
});

test('#4557 an unmarked answer: exactly one read and the same workout as before', async (t) => {
  const r = await rig(t);
  await r.preview(r.answer(heldRm, false));
  const before = r.reads();
  r.setLive(r.answer(80, false));
  const { workout } = await r.started();
  assert.equal(r.reads() - before, 1);
  assert.equal(rmOf(workout), 80);
});

test('#4557 offline: the read fails once, no extra read, saved-session offer as today', async (t) => {
  const r = await rig(t);
  r.replies.push(new Error('offline'));
  const before = r.reads();
  const { id } = await r.started();
  assert.equal(id, null);
  assert.equal(r.reads() - before, 1);
});

test('#4557 a retry that throws falls through to the first answer', async (t) => {
  const r = await rig(t);
  r.replies.push(r.answer(markedRm, true), new Error('network down'));
  const { workout } = await r.started();
  assert.equal(r.reads(), 2);
  assert.equal(rmOf(workout), markedRm);
});

test('#4557 a slow retry does not hold Start past its short limit', async (t) => {
  const r = await rig(t, 20);
  r.replies.push(r.answer(markedRm, true), 'never');
  const began = Date.now();
  const { workout } = await r.started();
  assert.ok(Date.now() - began < 2_000, 'Start went on without the second read');
  assert.equal(rmOf(workout), markedRm);
});

test('#4557 an error reading the held copy never blocks Start', async (t) => {
  const r = await rig(t);
  (r.resources as any).heldGoodCopy = () => {
    throw new Error('broken');
  };
  r.replies.push(r.answer(markedRm, true), r.answer(markedRm, true));
  const { id, workout } = await r.started();
  assert.ok(id);
  assert.equal(rmOf(workout), markedRm);
});
