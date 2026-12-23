import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestForId, plannedExerciseId, plannedIdsFromRead, tonightRows, tonightSessionSpec, type FriendFigures } from '../src/features/trials/data/tonight-lifts.ts';
import { friendLiftsSpec } from '../src/features/trials/data/friend-compare.ts';

const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SQUAT = UUID(901);
const BENCH = UUID(902);
const OTHER_SQUAT = UUID(903); // a different exercise that happens to share a name with a library one
const library = [
  { id: SQUAT, name: 'Back Squat' },
  { id: BENCH, name: 'Bench Press' },
  { id: UUID(904), name: 'Row' },
  { id: UUID(905), name: 'Row' },
];
const rec = (exerciseId: string | null, kg: number, name = 'x') => ({ exerciseId, exerciseName: name, estimated1rm: kg, achievedAt: '2026-12-01T00:00:00.000Z' });
const friend = (n: number, name: string, lifts: ReturnType<typeof rec>[]): FriendFigures => ({ friendId: UUID(n), name, lifts });

test('your figure and each friend’s are matched on the library id; a friend with no record on it is left out', () => {
  const rows = tonightRows(['Back Squat', 'Bench Press'], library, [rec(SQUAT, 142), rec(BENCH, 95)], [
    friend(1, 'Sam Test', [rec(SQUAT, 160), rec(BENCH, 92)]),
    friend(2, 'Priya Test', [rec(SQUAT, 105)]),
    friend(3, 'Jo Test', []),
  ]);
  assert.deepEqual(rows, [
    { exercise: 'Back Squat', exerciseType: null, mineKg: 142, friends: [{ name: 'Sam Test', kg: 160 }, { name: 'Priya Test', kg: 105 }] },
    { exercise: 'Bench Press', exerciseType: null, mineKg: 95, friends: [{ name: 'Sam Test', kg: 92 }] },
  ]);
});

test('two exercises with the same name and different ids do not match', () => {
  const rows = tonightRows(['Back Squat'], library, [rec(SQUAT, 140, 'Back Squat')], [friend(1, 'Sam Test', [rec(OTHER_SQUAT, 200, 'Back Squat')])]);
  assert.deepEqual(rows, [{ exercise: 'Back Squat', exerciseType: null, mineKg: 140, friends: [] }]);
});

test('a null or missing id never matches, even on the same name', () => {
  const rows = tonightRows(['Back Squat'], library, [rec(SQUAT, 140)], [friend(1, 'Sam Test', [rec(null, 200, 'Back Squat'), { estimated1rm: 190 } as never])]);
  assert.deepEqual(rows[0].friends, []);
  assert.equal(bestForId([rec(null, 200)], SQUAT), null);
});

test('an exercise nobody has a figure for is not a row, and a planned name that is not one library entry has no id', () => {
  assert.deepEqual(tonightRows(['Back Squat'], library, [], []), []);
  assert.equal(plannedExerciseId('Row', library), null, 'two entries share the name: not guessed');
  assert.equal(plannedExerciseId('Unknown lift', library), null);
  assert.equal(plannedExerciseId('  back   squat ', library), SQUAT);
  assert.equal(plannedExerciseId('Back Squat', [{ id: SQUAT, name: 'Back Squat', mergedInto: BENCH }]), null);
});

test('a friend lift without an id (an older server) still parses, and one with a null id parses', () => {
  const schema = friendLiftsSpec(UUID(1)).schema;
  assert.equal(schema.safeParse({ lifts: [{ exerciseName: 'A', estimated1rm: 1, achievedAt: 'x' }] }).success, true);
  assert.equal(schema.safeParse({ lifts: [{ exerciseId: null, exerciseName: 'A', estimated1rm: 1, achievedAt: 'x' }] }).success, true);
  assert.equal(friendLiftsSpec(UUID(1)).cache(), false);
  // It shares the app's next-session entry, so it sets no cache of its own (#4834).
  assert.equal('cache' in tonightSessionSpec, false);
  assert.equal(tonightSessionSpec.path, '/api/next-session');
});

// ── #4835: a planned exercise is matched by its own id from the program's exercise ids, names only as the fallback ──
const ids = (...entries: (string | null)[]) => ({ sessions: [{ position: 2, exercises: entries.map((exerciseId, position) => ({ position, exerciseId })) }] });
const night = (names: string[]) => ({ programId: 'prog-1', position: 2, exercises: names.map((exerciseName, position) => ({ exerciseName, position })) });

test('#4835: a planned exercise whose name matches a different library entry is matched by its real id', () => {
  // The library has a "Back Squat" (SQUAT), but the plan's "Back Squat" is the exercise OTHER_SQUAT.
  const planned = night(['Back Squat']);
  const resolved = plannedIdsFromRead(planned, ids(OTHER_SQUAT));
  assert.deepEqual(resolved, [OTHER_SQUAT]);
  const friends = [friend(1, 'Sam Test', [rec(OTHER_SQUAT, 200), rec(SQUAT, 160)])];
  const mine = [rec(SQUAT, 140), rec(OTHER_SQUAT, 120)];
  assert.deepEqual(tonightRows(['Back Squat'], library, mine, friends, resolved), [{ exercise: 'Back Squat', exerciseType: null, mineKg: 120, friends: [{ name: 'Sam Test', kg: 200 }] }]);
  // Without the ids the old name fallback resolves it to the library's Back Squat, the other exercise.
  assert.deepEqual(tonightRows(['Back Squat'], library, mine, friends), [{ exercise: 'Back Squat', exerciseType: null, mineKg: 140, friends: [{ name: 'Sam Test', kg: 160 }] }]);
});

test('#4835: an exercise the read gives no id (custom) is left out, never guessed from its name', () => {
  const resolved = plannedIdsFromRead(night(['Back Squat', 'Bench Press']), ids(null, BENCH));
  assert.deepEqual(resolved, [null, BENCH]);
  const rows = tonightRows(['Back Squat', 'Bench Press'], library, [rec(SQUAT, 140), rec(BENCH, 95)], [], resolved);
  assert.deepEqual(rows.map((row) => row.exercise), ['Bench Press']);
});

test('#4835: ids that cannot be trusted give no list, so the names are used', () => {
  const planned = night(['Back Squat', 'Bench Press']);
  assert.equal(plannedIdsFromRead(planned, null), null);
  assert.equal(plannedIdsFromRead(planned, ids(SQUAT)), null, 'a different number of exercises on the server');
  assert.equal(plannedIdsFromRead({ ...planned, position: 7 }, ids(SQUAT, BENCH)), null, 'no such session in the answer');
  assert.equal(plannedIdsFromRead({ programId: 'prog-1', exercises: planned.exercises }, ids(SQUAT, BENCH)), null, 'an older server sends no session position');
  assert.equal(plannedIdsFromRead({ ...planned, exercises: [{ exerciseName: 'Back Squat' }, { exerciseName: 'Bench Press' }] }, ids(SQUAT, BENCH)), null, 'no exercise positions');
});

// ── #4846: the next-session answer leaves out exercises the plan drops that cycle; the rest are matched by position ──
test('#4846: a session with one exercise dropped for the cycle still matches the rest by position', () => {
  const dropped = { programId: 'prog-1', position: 2, exercises: [{ exerciseName: 'Back Squat', position: 0 }, { exerciseName: 'Row', position: 2 }] };
  // The program read still lists the dropped exercise at position 1.
  assert.deepEqual(plannedIdsFromRead(dropped, ids(SQUAT, BENCH, UUID(904))), [SQUAT, UUID(904)]);
  // A planned position the read does not have still falls back to names.
  assert.equal(plannedIdsFromRead(dropped, ids(SQUAT, BENCH)), null);
});
