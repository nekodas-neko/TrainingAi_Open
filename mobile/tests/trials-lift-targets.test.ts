import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  LIFT_TARGETS_KEY,
  emptyTargets,
  friendBestKg,
  parseTargets,
  progressLine,
  readTargets,
  saveTargets,
  targetCaption,
  targetKgFromInput,
  targetRows,
  withTarget,
  withoutTarget,
} from '../src/features/trials/data/lift-targets.ts';
import { forgetTrialViews, TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { liftBests } from '../src/features/trials/data/record-age.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { SAVES_NOTHING_NOTE } from '../src/features/trials/data/trial-switch.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TODAY = '2026-12-16';
const FRIEND = '4f7a1d52-8c0e-4b1a-9d3e-2a6b5c7d8e9f';
const records = [
  { exerciseName: 'Back Squat', estimated1rm: 142, achievedAt: '2026-12-04T02:00:00.000Z' },
  { exerciseName: 'Bench Press', estimated1rm: 100, achievedAt: '2026-11-01T02:00:00.000Z' },
  { exerciseName: 'Leg Extension', estimated1rm: 80, achievedAt: '2026-12-10T02:00:00.000Z' },
];
const bests = liftBests(records, 'Australia/Sydney');
const rowOf = (targets: ReturnType<typeof emptyTargets>, lift: string, friendKg: number | null = null) =>
  targetRows(bests, targets, () => friendKg).find((r) => r.lift === lift)!;

test('a full history: the gap, the days since the last record, and Reached at or above the target', () => {
  const to = rowOf({ squat: { kind: 'weight', kg: 150 } }, 'squat');
  assert.equal(to.status, 'to-go');
  assert.equal(to.toGoKg, 8);
  const line = progressLine(to, 'kg', TODAY);
  assert.equal(line.text, 'Squat: 142 of 150 kg, 8 kg to go, last record 12 days ago');
  assert.equal(line.label, 'Squat: 142 kg of target 150 kg, 8 kg to go, last record 12 days ago');
  assert.equal(rowOf({ squat: { kind: 'weight', kg: 142 } }, 'squat').status, 'reached', 'at the target counts');
  assert.match(progressLine(rowOf({ squat: { kind: 'weight', kg: 140 } }, 'squat'), 'kg', TODAY).text, /Reached/);
  assert.equal(targetCaption(to, 'kg'), 'Target 150 kg');
});

test('pounds: the same target in the lift’s own unit, nothing else changes', () => {
  const row = rowOf({ squat: { kind: 'weight', kg: 150 } }, 'squat');
  assert.equal(progressLine(row, 'lb', TODAY).text, 'Squat: 313.1 of 330.7 lb, 17.6 lb to go, last record 12 days ago');
  assert.equal(targetKgFromInput('330,7', 'lb'), 150);
});

test('a short history: a lift with no record shows its target and no gap; an empty one shows none', () => {
  const row = rowOf({ deadlift: { kind: 'weight', kg: 200 } }, 'deadlift');
  assert.equal(row.status, 'no-record');
  assert.equal(progressLine(row, 'kg', TODAY).text, 'Deadlift: no record yet, target 200 kg');
  const none = targetRows([], emptyTargets(), () => null);
  assert.equal(none.length, 5, 'every main lift has a row');
  assert.ok(none.every((r) => r.status === 'none' && r.best === null));
  assert.equal(progressLine(none[0], 'kg', TODAY).text, 'Squat: no record yet, no target set');
  assert.equal(progressLine(rowOf({}, 'bench-press'), 'kg', TODAY).text, 'Bench press: 100 kg now, no target set');
});

test('lifts are matched by the shared main-lift key: an accessory with a similar name is not the lift', () => {
  assert.equal(bests.find((b) => b.lift === 'squat')?.oneRmKg, 142);
  assert.equal(bests.length, 2, 'Leg Extension is no main lift');
  assert.equal(friendBestKg('squat', [{ exerciseName: 'Front Squat', estimated1rm: 200 }, { exerciseName: 'barbell  back squat', estimated1rm: 160 }]), 160);
  assert.equal(friendBestKg('squat', [{ exerciseName: 'Squat', estimated1rm: Number.NaN }, { exerciseName: 'Squat', estimated1rm: 0 }]), null);
  assert.equal(friendBestKg('squat', undefined), null);
});

test('a friend target follows their current best, and says so when it cannot be read', () => {
  const target = { squat: { kind: 'friend' as const, friendId: FRIEND, friendName: 'Sam' } };
  const row = rowOf(target, 'squat', 160);
  assert.equal(row.targetKg, 160);
  assert.equal(targetCaption(row, 'kg'), 'Matching Sam’s squat: 160 kg');
  assert.equal(progressLine(row, 'kg', TODAY).text, 'Squat: 142 of 160 kg, 18 kg to go, last record 12 days ago');
  const gone = rowOf(target, 'squat', null);
  assert.equal(gone.status, 'unavailable');
  assert.match(targetCaption(gone, 'kg')!, /could not be read/);
  assert.doesNotMatch(progressLine(gone, 'kg', TODAY).text, /to go|Reached/);
});

test('what is typed must be a positive number in range; bad stored values are dropped one at a time', () => {
  assert.equal(targetKgFromInput('150', 'kg'), 150);
  for (const bad of ['', '0', '-5', 'abc', '1000.5', '1,500', '1e3']) assert.equal(targetKgFromInput(bad, 'kg'), null, bad);
  const stored = JSON.stringify({
    squat: { kind: 'weight', kg: 150 },
    'bench-press': { kind: 'weight', kg: -1 },
    deadlift: { kind: 'friend', friendId: 'not-an-id', friendName: 'Sam' },
    'overhead-press': { kind: 'friend', friendId: FRIEND, friendName: 'Sam' },
    hack: { kind: 'weight', kg: 5 },
  });
  assert.deepEqual(parseTargets(stored), { squat: { kind: 'weight', kg: 150 }, 'overhead-press': { kind: 'friend', friendId: FRIEND, friendName: 'Sam' } });
  for (const raw of [null, '', 'nope', '[]', '7']) assert.deepEqual(parseTargets(raw), {});
  assert.deepEqual(withoutTarget(withTarget({}, 'squat', { kind: 'weight', kg: 1 }), 'squat'), {});
});

test('targets are kept per account, and switching the Trial off keeps them while forgetting its views', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const local = await createLocalStorage(db.database);
  const one = local.account('https://example.com', 'one');
  const two = local.account('https://example.com', 'two');
  await saveTargets(one, { squat: { kind: 'weight', kg: 150 } });
  assert.deepEqual(await readTargets(one), { squat: { kind: 'weight', kg: 150 } });
  assert.deepEqual(await readTargets(two), {}, 'another account sees none');
  // The switch-off path: the Trial's views go; the typed targets stay.
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views: unknown[]) => void forgotten.push(...views) } as never, 'lift-targets');
  assert.deepEqual(TRIAL_VIEWS['lift-targets'](), []);
  assert.deepEqual(await readTargets(one), { squat: { kind: 'weight', kg: 150 } }, 'still there after the Trial is switched off');
  const hook = readFileSync(new URL('../src/features/trials/data/useTrials.ts', import.meta.url), 'utf8');
  assert.deepEqual([...hook.matchAll(/\.remove\(([A-Z_]+)\)/g)].map((m) => m[1]), [], 'the switch removes nothing the person typed (#4824)');
  assert.ok(LIFT_TARGETS_KEY.startsWith('trials.'));
});

test('the screen says where targets live, the hub says they stay, and nothing is sent', () => {
  const screen = readFileSync(new URL('../src/features/trials/screens/LiftTargetsTrialScreen.tsx', import.meta.url), 'utf8');
  const data = readFileSync(new URL('../src/features/trials/data/lift-targets.ts', import.meta.url), 'utf8');
  assert.match(data, /kept on this phone only[\s\S]*lost if the app is reinstalled/);
  assert.match(screen, /TARGETS_LOCAL_NOTE/);
  assert.doesNotMatch(screen + data, /\.(post|put|patch)\(|fetch\(/, 'a target is never sent');
  assert.match(screen, /useTrialResource\(friendLiftsSpec\(friendId\), gate, \{ dropOnLeave: true \}\)/, 'the friend read goes through the Trial gate');
  assert.match(screen, /friends\.some\(\(friend\) => friend\.id === target\.friendId\)/, 'and is made only for a friend who is still accepted');
  assert.equal(switchOffNoteFor('lift-targets'), 'Turning this off keeps the targets you set on this phone.');
  assert.equal(switchOffNoteFor('record-age'), SAVES_NOTHING_NOTE);
  assert.match(screen, /accessible accessibilityLabel=\{`\$\{line\.label\}/);
});

test('a target typed in pounds equal to the best reads Reached, not "0 lb to go" (#4794)', () => {
  const lbBests = liftBests([{ exerciseName: 'Back Squat', estimated1rm: 68.0388555, achievedAt: '2026-12-04T02:00:00.000Z' }], 'Australia/Sydney');
  const kg = targetKgFromInput('150', 'lb')!;
  const row = targetRows(lbBests, { squat: { kind: 'weight', kg } }, () => null).find((r) => r.lift === 'squat')!;
  assert.equal(row.status, 'reached');
  assert.match(progressLine(row, 'lb', TODAY).text, /Reached/);
  // A real gap still shows: half a kilo short is not reached.
  const short = targetRows(lbBests, { squat: { kind: 'weight', kg: kg + 0.5 } }, () => null).find((r) => r.lift === 'squat')!;
  assert.equal(short.status, 'to-go');
});

test('while a friend’s number is being read the card says so, and a failed read never shows an old number (#4794)', () => {
  const row = rowOf({ squat: { kind: 'friend', friendId: FRIEND, friendName: 'Sam' } }, 'squat', null);
  assert.equal(row.status, 'unavailable');
  assert.equal(progressLine(row, 'kg', TODAY, true).text, 'Squat: reading the friend’s number');
  assert.equal(targetCaption(row, 'kg', true), 'Matching Sam’s squat: reading their number');
  assert.match(progressLine(row, 'kg', TODAY).text, /could not be read/);
  const screen = readFileSync(new URL('../src/features/trials/screens/LiftTargetsTrialScreen.tsx', import.meta.url), 'utf8');
  // A failed read (any error, not only a 404) passes no lifts, so no stale number reaches the card.
  assert.match(screen, /const failed = theirs\.notFound \|\| theirs\.error !== null;/);
  assert.match(screen, /const lifts = failed \? null : \(theirs\.data\?\.lifts \?\? null\);/);
});
