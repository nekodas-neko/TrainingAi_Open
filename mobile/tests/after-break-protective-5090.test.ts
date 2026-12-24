// #5090 review 2: "Full session" means only "not the lighter session, and not a whole-session deload
// already waiting". It never undoes a cut made for soreness, injury or sickness. The REAL session
// screen, preparation and useBreakChoice over a real HomeStore and real resources. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exerciseId } from './logging-fixture.ts';
import { open, given, type Scene } from './after-break-screen-rig-5090.ts';

const plan = (deload: boolean, note?: string) => ({
  state: {
    phase: deload ? 'deload' : 'accumulation', prescriptionStatus: 'auto_applied',
    prescription: { phase: deload ? 'deload' : 'accumulation',
      phaseAction: deload ? 'deload_recommended' : 'stay', deload, reasoning: 'Made-up.',
      estimatedSessionDurationMin: 40,
      exercises: [{ sessionExerciseId: exerciseId, name: 'Bench press', sets: 2, reps: 8, pct: 50,
        restSec: 90, ...(note && { deloaded: true, deloadNote: note }) }] },
  },
});
/** The lift as it arrives: eased, with its full numbers kept. */
const eased = (note: string) => (response: any) => {
  const row = response.exercises[0];
  row.deloaded = true;
  row.deloadNote = note;
  row.preDeloadStyle = row.progressionStyle;
  row.preDeloadSets = 2;
  row.progressionStyle = [{ pct: 50, reps: 8, restSec: 90, useFor1rm: false }];
};
/** What Start would be given: is the lift still eased? */
const stillEased = () => !given.options.fullOverride &&
  !given.options.revertedExerciseIds.includes(exerciseId);

const full = async (t: any, scene: Scene) => open(t, 'full', scene);

test('a waiting whole-session deload is still turned off', async (t) => {
  const note = 'Deload — sets have been feeling much harder lately';
  await full(t, { plan: plan(true, note), rows: eased(note) });
  assert.equal(given.label, 'Start workout');
  assert.equal(given.options.aiDeload, false);
  assert.equal(given.options.fullOverride, false);
  assert.deepEqual(given.options.revertedExerciseIds, [exerciseId]);
});

test('one lift eased for soreness in an ordinary plan stays eased', async (t) => {
  const note = 'Deload — chest still sore';
  await full(t, { plan: plan(false, note), rows: eased(note) });
  assert.ok(stillEased());
});

// The server's note for a sick check-in (`emergencyDeloadTrigger`).
const illness = 'Deload — you reported feeling unwell';
for (const [name, note] of [
  ['sickness', illness],
  ['the illness radar', 'Deload — illness radar: fever'],
  ['soreness', 'Deload — most of this session\'s muscles are still sore (chest)'],
] as const) {
  test(`a whole-session deload made for ${name} stays`, async (t) => {
    await full(t, { plan: plan(true, note), rows: eased(note) });
    assert.ok(stillEased());
    assert.equal(given.label, 'Start deload');
  });
}

const general = 'Deload — prescribed by your plan';
for (const [name, scene] of [
  ['sickness', { mood: { bodyState: ['sick'], soreMuscles: [] } }],
  ['soreness', { mood: { bodyState: [], soreMuscles: ['Chest'] } }],
  ['an injury', { injuries: [{ muscleName: 'Chest', resolvedDate: null }] }],
] as [string, Scene][]) {
  test(`${name} logged after "Full session" keeps the lift eased`, async (t) => {
    await full(t, { plan: plan(true, general), rows: eased(general), ...scene });
    assert.ok(stillEased());
  });
}

test('the screen\'s own control still trains everything full, as before', async (t) => {
  const note = 'Deload — you reported feeling unwell';
  const { click } = await full(t, { plan: plan(true, note), rows: eased(note) });
  await click('Train full instead');
  assert.equal(given.options.aiDeload, false);
  assert.equal(given.options.fullOverride, true);
});
