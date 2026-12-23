import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foodLine, preSessionFoodsSpec, preSessionNotes } from '../src/features/trials/data/pre-session-foods.ts';

// The words and the read of what you ate before a session, now a part of What to eat next (#4612; rendered in trials-eat-next-4612).
test('one program session by its id, held in memory only', () => {
  const spec = preSessionFoodsSpec('11111111-1111-4111-8111-111111111111');
  assert.equal(spec.cache(), false, 'held in memory, never saved');
  assert.deepEqual(spec.query, { sessionId: '11111111-1111-4111-8111-111111111111' });
});

test('the words: a portion under 10 g keeps its decimal, a whole one does not; the notes name each count', () => {
  const line = foodLine({ name: 'Test oats', brand: null, workouts: 1, minutesBefore: 125, proteinG: 4.5, carbsG: 30 }, 1, 0);
  assert.deepEqual(line.lines, ['Eaten before 1 of 1 workout', 'About 125 min before the start', '30 g carbohydrate · 4.5 g protein']);
  assert.equal(foodLine({ name: 'Test oats', brand: null, workouts: 2, minutesBefore: 125, proteinG: 4.5, carbsG: 30 }, 5, 0).lines[0], 'Eaten before 2 of 5 workouts');
  assert.deepEqual(preSessionNotes({ workouts: 5, withFood: 5, nothing: 0, unknown: 0, backfilledLogs: 0, foods: [] }), []);
});
