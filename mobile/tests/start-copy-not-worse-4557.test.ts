// #4557, review round 2. The preview's good copy is up to half an hour old, and the read that was lost
// only lowers or removes the starting estimate of a lift with no real record. So the copy may give back
// that estimate and the sets worked out from it, and nothing else: wherever the live answer is newer
// (another plan, a deload, a higher estimate, last time's weights), Start must be exactly what it is
// with no preview held. Through the real journal store and resource layer; made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { rig, heldRm, markedRm } from './start-rig-4557.ts';

type Answer = any;
type T = { after: (f: () => void) => void };

/** What Start builds from this marked answer with no preview held: today's behaviour. */
async function plain(t: T, live: (r: Awaited<ReturnType<typeof rig>>) => Answer) {
  const r = await rig(t);
  r.replies.push(live(r), live(r));
  return (await r.started()).workout;
}
/** What Start builds from the same marked answer with this good preview held. */
async function withPreview(t: T, copy: (r: Awaited<ReturnType<typeof rig>>) => Answer, live: (r: Awaited<ReturnType<typeof rig>>) => Answer) {
  const r = await rig(t);
  await r.preview(copy(r));
  r.replies.push(live(r), live(r));
  return (await r.started()).workout;
}
const first = (json: string | undefined) => JSON.parse(json!).exercises[0];

test('#4557 the copy gives back the estimate and its sets, and nothing else of the lift', async (t) => {
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.exercises[0].lastSetWeights = [61, 62]; x.exercises[0].instructions = 'live note'; });
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.exercises[0].lastSetWeights = [11, 12]; x.exercises[0].instructions = 'old note'; });
  const today = first(await plain(t, live));
  const started = first(await withPreview(t, copy, live));
  assert.equal(started.estimated1rm, heldRm, 'the estimate the lost read removed comes back');
  const good = first(await plain(t, (r) => r.answer(heldRm, true, (x: Answer) => { x.exercises[0].lastSetWeights = [61, 62]; x.exercises[0].instructions = 'live note'; })));
  assert.deepEqual(started, good, 'everything else is the live answer: the same as a live answer that had the estimate');
  assert.notDeepEqual(started, today);
});

test('#4557 a plan made after the preview is never overlaid with the old plan\'s sets', async (t) => {
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.prescriptionGeneratedAt = '2026-12-10T01:30:00.000Z'; x.exercises[0].progressionStyle[0].pct = 55; });
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.prescriptionGeneratedAt = '2026-12-10T00:30:00.000Z'; });
  assert.equal(await withPreview(t, copy, live), await plain(t, live));
});

test('#4557 a preview of a plan still pending is never used once the plan has landed', async (t) => {
  const live = (r: any) => r.answer(markedRm, true);
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.aiPrescriptionPending = true; });
  assert.equal(await withPreview(t, copy, live), await plain(t, live));
});

test('#4557 a deload the copy does not know of stays a deload', async (t) => {
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.exercises[0].deloaded = true; x.exercises[0].progressionStyle[0].pct = 50; });
  const copy = (r: any) => r.answer(heldRm, false);
  assert.equal(await withPreview(t, copy, live), await plain(t, live));
});

test('#4557 a lift the live answer has a higher or equal estimate for keeps the live answer whole', async (t) => {
  // A real record arrived since the preview: the live estimate is higher than the copy's.
  const higher = (r: any) => r.answer(heldRm + 15, true, (x: Answer) => { x.exercises[0].lastSetWeights = [90]; });
  assert.equal(await withPreview(t, (r) => r.answer(heldRm, false), higher), await plain(t, higher));
  // A lift with a real record reads the same in both; the live plan for it is newer.
  const same = (r: any) => r.answer(heldRm, true, (x: Answer) => { x.exercises[0].progressionStyle[0].pct = 77; });
  assert.equal(await withPreview(t, (r) => r.answer(heldRm, false), same), await plain(t, same));
});

test('#4557 the sets worked out from the estimate come from the copy with it (a bodyweight lift\'s reps)', async (t) => {
  // The server rescales a bodyweight lift's reps by the same basis the lost read removed.
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.exercises[0].progressionStyle[0].reps = 3; });
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.exercises[0].progressionStyle[0].reps = 9; });
  const started = first(await withPreview(t, copy, live));
  const good = first(await plain(t, (r) => r.answer(heldRm, true, (x: Answer) => { x.exercises[0].progressionStyle[0].reps = 9; })));
  assert.deepEqual(started.sets, good.sets);
  assert.notDeepEqual(started.sets, first(await plain(t, live)).sets);
});

test('#4557 a lift with no live estimate at all gets the copy\'s back; a copy with none gives nothing', async (t) => {
  const none = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.exercises[0].estimated1rm = null; });
  assert.equal(first(await withPreview(t, (r) => r.answer(heldRm, false), none)).estimated1rm, heldRm);
  const live = (r: any) => r.answer(markedRm, true);
  const empty = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.exercises[0].estimated1rm = null; });
  assert.equal(await withPreview(t, empty, live), await plain(t, live));
});

test('#4557 the same plan stamp in another phase is another plan', async (t) => {
  const stamp = '2026-12-10T00:30:00.000Z';
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.prescriptionGeneratedAt = stamp; x.prescriptionPhase = 'intensification'; });
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.prescriptionGeneratedAt = stamp; x.prescriptionPhase = 'accumulation'; });
  assert.equal(await withPreview(t, copy, live), await plain(t, live));
  // The same stamp and phase is the same plan: the estimate comes back.
  const same = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.prescriptionGeneratedAt = stamp; x.prescriptionPhase = 'intensification'; });
  assert.equal(first(await withPreview(t, same, live)).estimated1rm, heldRm);
});

test('#4557 everything about the session itself stays the live answer', async (t) => {
  const live = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.sessionName = 'Live name'; });
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => { x.sessionName = 'Copy name'; });
  const started = JSON.parse((await withPreview(t, copy, live))!);
  const today = JSON.parse((await plain(t, live))!);
  assert.equal(started.exercises[0].estimated1rm, heldRm);
  assert.deepEqual({ ...started, exercises: [] }, { ...today, exercises: [] });
});

test('#4557 the one-shot step the copy\'s sets carry comes with them, so the log says it was used', async (t) => {
  const at = '2026-12-09T22:00:00.000Z';
  const live = (r: any) => r.answer(markedRm, true);
  const copy = (r: any) => r.answer(heldRm, false, (x: Answer) => {
    x.exercises[0].liftPreference = { ...(x.exercises[0].liftPreference ?? {}), oneShotSetAt: at };
    x.exercises[0].progressionStyle[0].pct = x.exercises[0].progressionStyle[0].pct + 5;
  });
  const started = first(await withPreview(t, copy, live));
  assert.equal(started.estimated1rm, heldRm);
  assert.equal(started.liftOneShotSetAt, at);
  // A copy with no one-shot never clears one the live answer carries.
  const liveShot = (r: any) => r.answer(markedRm, true, (x: Answer) => { x.exercises[0].liftPreference = { ...(x.exercises[0].liftPreference ?? {}), oneShotSetAt: at }; });
  assert.equal(first(await withPreview(t, (r) => r.answer(heldRm, false), liveShot)).liftOneShotSetAt, at);
});

test('#4557 a deloaded lift takes the copy\'s pre-deload sets with its estimate, and a copy without them clears none', async (t) => {
  // Starting a deloaded lift at full puts its pre-deload sets back; the server restates those against
  // the same estimate the lost read removed.
  const deload = (rm: number, marked: boolean, prePct: number | null) => (r: any) => r.answer(rm, marked, (x: Answer) => {
    x.exercises[0].deloaded = true;
    if (prePct !== null) x.exercises[0].preDeloadStyle = [{ pct: prePct, reps: 5, restSec: 150, useFor1rm: true }];
  });
  const fullStart = async (copy: (r: any) => Answer, live: (r: any) => Answer) => {
    const r = await rig(t);
    await r.preview(copy(r));
    r.replies.push(live(r), live(r));
    return first((await r.started({ fullOverride: true } as never)).workout);
  };
  const started = await fullStart(deload(heldRm, false, 80), deload(markedRm, true, 60));
  assert.equal(started.estimated1rm, heldRm);
  assert.equal(started.sets[0].planned.percent, 80, 'the copy\'s pre-deload sets, restated against the good estimate');
  const kept = await fullStart(deload(heldRm, false, null), deload(markedRm, true, 60));
  assert.equal(kept.estimated1rm, heldRm);
  assert.equal(kept.sets[0].planned.percent, 60, 'a copy with none leaves the live answer\'s');
});

test('#4557 editing or deleting a History entry ends the hold on the session preview', async () => {
  const provider = await readFile(new URL('../src/features/workouts/data/HistoryQueueProvider.tsx', import.meta.url), 'utf8');
  const list = provider.slice(provider.indexOf('resources?.invalidate(['), provider.indexOf(']);', provider.indexOf('resources?.invalidate([')));
  assert.match(list, /'\/api\/workout-data'/);
});
