// #5090 review 2: "Full session" on Home only declines the lighter session the app offered. The session
// screen is then exactly what it is with no answer: what it shows and what Start is given. The REAL
// session screen, preparation and useBreakChoice. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exerciseId } from './logging-fixture.ts';
import { open, given, type Scene } from './after-break-screen-rig-5090.ts';

const plan = (deload: boolean, note: string) => ({
  state: {
    phase: deload ? 'deload' : 'accumulation', prescriptionStatus: 'auto_applied',
    prescription: { phase: deload ? 'deload' : 'accumulation',
      phaseAction: deload ? 'deload_recommended' : 'stay', deload, reasoning: 'Made-up.',
      estimatedSessionDurationMin: 40,
      exercises: [{ sessionExerciseId: exerciseId, name: 'Bench press', sets: 2, reps: 8, pct: 50,
        restSec: 90, deloaded: true, deloadNote: note }] },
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
const lift = (deload: boolean, note: string): Scene => ({ plan: plan(deload, note), rows: eased(note) });
const oneEased = lift(false, 'Deload — chest still sore');
const waiting = lift(true, 'Deload — sets have been feeling much harder lately');

type Mood = NonNullable<Scene['mood']>;
const sick: Mood = { bodyState: ['sick'], soreMuscles: [] };
const sore: Mood = { bodyState: [], soreMuscles: ['Chest'] };
const injured = [{ muscleName: 'Chest', resolvedDate: null }];

async function seen(t: any, choice: 'full' | undefined, scene: Scene, later?: Mood) {
  const screen = await open(t, choice, scene);
  if (later) await screen.logMood(later);
  return structuredClone({ label: given.label, options: given.options, disabled: given.disabled, html: screen.html() });
}

for (const [name, scene, later] of [
  ['one eased lift', oneEased],
  ['a waiting whole-session deload', waiting],
  ['soreness logged before', { ...waiting, mood: sore }],
  ['soreness logged after', waiting, sore],
  ['sickness logged before', { ...waiting, mood: sick }],
  ['sickness logged after', waiting, sick],
  ['an injury', { ...waiting, injuries: injured }],
  ['an injury on an eased lift', { ...oneEased, injuries: injured }],
] as [string, Scene, Mood?][]) {
  test(`${name}: "Full session" leaves the screen and Start as with no answer`, async (t) => {
    const without = await seen(t, undefined, scene, later);
    const full = await seen(t, 'full', scene, later);
    assert.ok(without.options, 'Start was drawn');
    assert.deepEqual(full, without);
  });
}

test('a waiting deload is still preselected after "Full session", and the screen can still change it', async (t) => {
  const screen = await open(t, 'full', waiting);
  assert.equal(given.label, 'Start deload');
  await screen.click('Train full instead');
  assert.equal(given.options.aiDeload, false);
  assert.equal(given.options.fullOverride, true);
});
