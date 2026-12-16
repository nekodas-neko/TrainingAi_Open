import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the Plate loader and Warm-up ladder key their record rows by exercise id, falling back to the name (#4813)', () => {
  for (const file of ['PlateLoaderTrialScreen', 'WarmUpLadderTrialScreen']) {
    const text = source(`../src/features/trials/screens/${file}.tsx`);
    assert.match(text, /key=\{lift\.exerciseId \?\? lift\.exerciseName\}/, file);
    assert.doesNotMatch(text, /key=\{lift\.exerciseName\}/, file);
  }
});

test('the Strength screen finds a record’s library entry, and keys its row, by exercise id when present (#4813)', () => {
  const text = source('../src/features/progress/StrengthScreen.tsx');
  assert.match(text, /record\.exerciseId \? exercise\.id === record\.exerciseId : exercise\.name === record\.exerciseName/);
  assert.match(text, /key=\{record\.exerciseId \?\? record\.exerciseName\}/);
  assert.doesNotMatch(text, /key=\{record\.exerciseName\}/);
});

test('an answer with no exerciseId (an older server) still parses against recordsSpec (#4813)', async () => {
  const { recordsSpec } = await import('../src/features/workouts/data/models.ts');
  const old = { records: [{ exerciseName: 'Squat', estimated1rm: 120, achievedAt: '2026-11-02T02:00:00.000Z' }] };
  const parsed = recordsSpec.schema.parse(old);
  assert.equal(parsed.records[0].exerciseId, undefined);
  const withNull = recordsSpec.schema.parse({ records: [{ ...old.records[0], exerciseId: null }] });
  assert.equal(withNull.records[0].exerciseId, null);
  const withId = recordsSpec.schema.parse({ records: [{ ...old.records[0], exerciseId: 'ex-1' }] });
  assert.equal(withId.records[0].exerciseId, 'ex-1');
});

test('a renamed exercise keeps its record in the lift bests, shown under the stored name with its id (#4813)', async () => {
  const { liftBests } = await import('../src/features/trials/data/record-age.ts');
  // The exercise is now called something else in the library; the record still carries its old name.
  const [best] = liftBests([{ exerciseId: 'ex-9', exerciseName: 'Back Squat', estimated1rm: 130, achievedAt: '2026-11-02T02:00:00.000Z' }], 'Australia/Brisbane');
  assert.equal(best.lift, 'squat');
  assert.equal(best.exerciseId, 'ex-9');
  assert.equal(best.exerciseName, 'Back Squat');
});

test('a renamed exercise keeps its record in Before your records, shown under the stored name with its id (#4813)', async () => {
  const { beforeRecords } = await import('../src/features/trials/data/before-records.ts');
  const rows = beforeRecords(
    [{ exerciseId: 'ex-9', exerciseName: 'Old Press Name', estimated1rm: 80, achievedAt: '2026-12-04T02:00:00.000Z' }],
    '2026-12-14',
    'Australia/Brisbane',
    { nights: [], counted: [], vitals: [], lifts: [] },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].exerciseId, 'ex-9');
  assert.equal(rows[0].exerciseName, 'Old Press Name');
});
