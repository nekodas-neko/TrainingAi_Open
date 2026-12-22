import assert from 'node:assert/strict';
import test from 'node:test';
import { activateProgramAction } from '../src/features/programs/activation.ts';
import type { SavedProgram } from '../src/features/workouts/data/models.ts';

const make = (id: string, isActive: boolean) => ({ id, name: `Program ${id}`, isActive }) as SavedProgram;

test('undo puts the previously active program back', async () => {
  const saved: SavedProgram[] = [];
  const action = activateProgramAction([make('a', true), make('b', false)], make('b', false), async (p) => {
    saved.push(p);
  });
  await action.apply();
  await action.revert();
  assert.deepEqual(saved.map((p) => [p.id, p.isActive]), [['b', true], ['a', true]]);
  assert.equal(action.label, 'Program b is now active');
});

test('with nothing active before, undo turns the new one off', async () => {
  const saved: SavedProgram[] = [];
  const action = activateProgramAction([make('b', false)], make('b', false), async (p) => {
    saved.push(p);
  });
  await action.revert();
  assert.deepEqual(saved.map((p) => [p.id, p.isActive]), [['b', false]]);
});
