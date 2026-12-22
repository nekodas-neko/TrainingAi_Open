import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refuseSecondActiveInjury, secondActiveInjuryMessage } from '../src/features/workouts/data/injury-area-guard.ts';
import { undoError } from '../src/features/coach/data/models.ts';
import { ApiError } from '../src/features/account/api/client.ts';

// #4453: the phone refuses a save that would leave two active injuries for one area, before its local write.
const row = (id: string, muscleName: string, resolvedDate: string | null = null) => ({ id, muscleName, resolvedDate });
const MESSAGE = 'You already have an active injury for Hip flexors. Edit that one, or mark it recovered first.';

test('renaming an injury into an area that has another active one is refused with the sentence', () => {
  const knee = row('a', 'knee');
  const all = [knee, row('b', 'Hip flexors')];
  assert.throws(() => refuseSecondActiveInjury(all, { id: 'a', muscleName: 'hip  FLEXORS', current: knee }), { message: MESSAGE });
});

test('saving a recovered injury, which reopens it, into an area that has an active one is refused', () => {
  const old = row('a', 'hip flexors', '2026-11-05');
  const all = [old, row('b', 'Hip flexors')];
  assert.throws(() => refuseSecondActiveInjury(all, { id: 'a', muscleName: 'hip flexors', current: old }), { message: MESSAGE });
});

test('logging a new injury into an area that has an active one is refused', () => {
  assert.throws(() => refuseSecondActiveInjury([row('b', 'Hip flexors')], { id: 'new', muscleName: 'hip flexors' }), { message: MESSAGE });
});

test('an edit that keeps the area key still saves, even beside an older row of that area', () => {
  const a = row('a', 'Hip flexors');
  const all = [a, row('b', 'hip flexors')];
  assert.doesNotThrow(() => refuseSecondActiveInjury(all, { id: 'a', muscleName: ' HIP  flexors ', current: a }));
});

test('a rename into a free area, a recovered area, a deleted injury, or a new injury of a free area saves', () => {
  const knee = row('a', 'knee');
  const gone = { id: 'd', muscleName: 'calves', resolvedDate: null, deletedAt: '2026-11-01T00:00:00Z' };
  const all = [knee, row('b', 'hip flexors', '2026-11-02'), gone];
  assert.doesNotThrow(() => refuseSecondActiveInjury(all, { id: 'a', muscleName: 'hip flexors', current: knee }));
  assert.doesNotThrow(() => refuseSecondActiveInjury(all, { id: 'a', muscleName: 'calves', current: knee }));
  assert.doesNotThrow(() => refuseSecondActiveInjury(all, { id: 'new', muscleName: 'glutes' }));
});

test('the editor asks before it saves: the sentence for a taken area, nothing for a save that may go ahead', () => {
  const knee = row('a', 'knee');
  const all = [knee, row('b', 'Hip flexors')];
  assert.equal(secondActiveInjuryMessage(all, { id: 'a', muscleName: 'hip flexors', current: knee }), MESSAGE);
  assert.equal(secondActiveInjuryMessage(all, { id: 'new', muscleName: 'Hip Flexors' }), MESSAGE);
  assert.equal(secondActiveInjuryMessage(all, { id: 'a', muscleName: 'Knee', current: knee }), null);
  assert.equal(secondActiveInjuryMessage(all, { id: 'new', muscleName: 'calves' }), null);
});

test('a refused Undo shows the server\'s own sentence, not the text about a suggestion', () => {
  const refused = new ApiError(400, undefined, undefined, '/api/coach/apply/x/undo', true, MESSAGE);
  assert.equal(undoError(refused), MESSAGE);
  // A 400 that is not ours, and every other failure, keep the general text.
  assert.equal(undoError(new ApiError(400)), 'Coach could not use this suggestion. Ask for a fresh one.');
  assert.match(undoError(new ApiError(429)), /busy/);
});
