import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  MILESTONES_SEEN_KEY,
  advanceSeen,
  awayText,
  emptySeen,
  milestoneLine,
  milestoneRows,
  milestoneSpoken,
  parseSeen,
  passedLines,
  progressFor,
  stepsAround,
  type BoardEntry,
} from '../src/features/trials/data/milestones.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const entry = (userId: string, name: string, sessions: number, kg: number, isSelf = false): BoardEntry => ({
  userId,
  displayName: name,
  isSelf,
  allTimeSessions: sessions,
  allTimeVolumeKg: kg,
});

test('the steps: 100, 250, 500, 1,000, then every 500, at and around each one', () => {
  const cases: [number, number, number][] = [
    [0, 0, 100],
    [1, 0, 100],
    [99, 0, 100],
    [100, 100, 250],
    [101, 100, 250],
    [249, 100, 250],
    [250, 250, 500],
    [499, 250, 500],
    [500, 500, 1000],
    [999, 500, 1000],
    [1000, 1000, 1500],
    [1499, 1000, 1500],
    [1500, 1500, 2000],
    [2499.5, 2000, 2500],
    [10_000, 10_000, 10_500],
  ];
  for (const [value, previous, next] of cases) assert.deepEqual(stepsAround(value), { previous, next }, String(value));
  assert.deepEqual(stepsAround(-5), { previous: 0, next: 100 });
  assert.deepEqual(stepsAround(Number.NaN), { previous: 0, next: 100 });
});

test('sessions and tonnes lifted share the steps; the weight is held in kilograms', () => {
  assert.deepEqual(progressFor('sessions', 246), { measure: 'sessions', next: 250, away: 4, remaining: 4 / 150 });
  const volume = progressFor('volume', 498_800);
  assert.equal(volume.next, 500);
  assert.ok(Math.abs(volume.away - 1200) < 1e-6, 'a thousand two hundred kilograms to go');
  assert.equal(progressFor('volume', 0).next, 100);
  assert.equal(progressFor('volume', 100_000).next, 250, 'exactly 100 t has passed 100 t');
  assert.equal(progressFor('sessions', 0).away, 100);
});

test('the words: "4 workouts to 250", "1.2 t to 500 t", one workout, and the big steps', () => {
  assert.equal(awayText(progressFor('sessions', 246)), '4 workouts to 250');
  assert.equal(awayText(progressFor('sessions', 249)), '1 workout to 250');
  assert.equal(awayText(progressFor('volume', 498_800)), '1.2 t to 500 t');
  assert.equal(awayText(progressFor('volume', 499_900)), '100 kg to 500 t');
  assert.equal(awayText(progressFor('volume', 1_000_000)), '500 t to 1,500 t');
});

test('a full list is sorted by who is closest, you are named "You", and each row speaks both figures', () => {
  const rows = milestoneRows([
    entry('a', 'Sam Test', 246, 10_000),
    entry('me', 'Me', 120, 400_000, true),
    entry('b', 'Priya Test', 30, 498_800),
    entry('c', 'Lee Test', 50, 20_000),
  ]);
  assert.deepEqual(rows.map((r) => r.userId), ['b', 'a', 'me', 'c']);
  assert.equal(milestoneLine(rows[0]), 'Priya Test: 1.2 t to 500 t');
  assert.equal(milestoneLine(rows[1]), 'Sam Test: 4 workouts to 250');
  assert.equal(rows[2].name, 'You');
  assert.equal(
    milestoneSpoken(rows[1]),
    'Sam Test. Lifetime workouts: 4 workouts to 250. Lifetime weight lifted: 90 t to 100 t.',
  );
});

test('a short list, an empty one, a tie and a nameless friend', () => {
  assert.deepEqual(milestoneRows([]), []);
  const one = milestoneRows([entry('a', 'Sam Test', 0, 0)]);
  assert.equal(milestoneLine(one[0]), 'Sam Test: 100 workouts to 100');
  const tie = milestoneRows([entry('b', 'Zed Test', 90, 0), entry('a', 'Amy Test', 90, 0), entry('c', ' ', 90, 0)]);
  assert.deepEqual(tie.map((r) => r.name), ['A friend', 'Amy Test', 'Zed Test']);
});

test('what was seen: the first look records no pass, a crossing records one, and it lasts 7 local days', () => {
  const first = advanceSeen(emptySeen(), [entry('a', 'Sam Test', 249, 1000)], '2026-12-10');
  assert.deepEqual(first.passed, [], 'nothing to compare with');
  assert.deepEqual(first.totals, { a: { sessions: 249, kg: 1000 } });
  const crossed = advanceSeen(first, [entry('a', 'Sam Test', 250, 1000)], '2026-12-12');
  assert.deepEqual(crossed.passed, [{ userId: 'a', measure: 'sessions', step: 250, day: '2026-12-12' }]);
  const again = advanceSeen(crossed, [entry('a', 'Sam Test', 251, 1000)], '2026-12-13');
  assert.equal(again.passed.length, 1, 'the same number is not recorded twice');
  assert.equal(advanceSeen(again, [entry('a', 'Sam Test', 251, 1000)], '2026-12-18').passed.length, 1, 'day 6 still shows');
  assert.equal(advanceSeen(again, [entry('a', 'Sam Test', 251, 1000)], '2026-12-19').passed.length, 0, 'day 7 is gone');
});

test('a jump over two steps records the highest, a drop records none, weight counts in tonnes, and a new friend has no past', () => {
  const before = { totals: { a: { sessions: 90, kg: 99_000 }, b: { sessions: 300, kg: 0 } }, passed: [], day: '2026-12-10' };
  const after = advanceSeen(
    before,
    [entry('a', 'Sam Test', 260, 101_000), entry('b', 'Lee Test', 250, 0), entry('new', 'Nia Test', 500, 0)],
    '2026-12-12',
  );
  assert.deepEqual(after.passed, [
    { userId: 'a', measure: 'sessions', step: 250, day: '2026-12-12' },
    { userId: 'a', measure: 'volume', step: 100, day: '2026-12-12' },
  ]);
  assert.deepEqual(after.totals.b, { sessions: 250, kg: 0 }, 'a total that fell is simply the new total');
  assert.ok(after.totals.new, 'a friend added since is remembered from now');
});

test('a friend who is gone is forgotten, and a pass is not shown for someone no longer on the board', () => {
  const seen = { totals: { a: { sessions: 10, kg: 0 }, gone: { sessions: 1, kg: 0 } }, passed: [{ userId: 'gone', measure: 'sessions' as const, step: 100, day: '2026-12-12' }] };
  const next = advanceSeen(seen, [entry('a', 'Sam Test', 11, 0)], '2026-12-13');
  assert.deepEqual(Object.keys(next.totals), ['a']);
  assert.deepEqual(passedLines(seen, [entry('a', 'Sam Test', 11, 0)], '2026-12-13'), []);
});

test('passed lines say who, what and when, newest first', () => {
  const seen = {
    totals: {},
    passed: [
      { userId: 'a', measure: 'sessions' as const, step: 250, day: '2026-12-12' },
      { userId: 'me', measure: 'volume' as const, step: 500, day: '2026-12-15' },
      { userId: 'a', measure: 'volume' as const, step: 100, day: '2026-12-14' },
    ],
  };
  const lines = passedLines(seen, [entry('a', 'Sam Test', 0, 0), entry('me', 'Me', 0, 0, true)], '2026-12-15').map((l) => l.text);
  assert.deepEqual(lines, ['You passed 500 t lifted, today', 'Sam Test passed 100 t lifted, yesterday', 'Sam Test passed 250 workouts, 3 days ago']);
});

test('a damaged saved value reads as nothing seen', () => {
  for (const raw of [null, '', 'nope', '[]', '{"totals":1,"passed":[]}', '{"totals":{},"passed":[{"userId":"a"}]}']) {
    assert.deepEqual(parseSeen(raw), emptySeen(), String(raw));
  }
  const good = { totals: { a: { sessions: 1, kg: 2 } }, passed: [] };
  assert.deepEqual(parseSeen(JSON.stringify(good)), good);
});

const dir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(dir, path), 'utf8');

test('it is a Trial in the hub that reads one view, and its saved totals stay when it is switched off', () => {
  const trial = trialById('friends-milestones');
  assert.equal(trial?.screen, 'more-trial-friends-milestones');
  assert.deepEqual(TRIAL_VIEWS['friends-milestones'](), []);
  assert.match(switchOffNoteFor('friends-milestones'), /keeps the totals/);
  const screen = read('screens/FriendsMilestonesTrialScreen.tsx');
  assert.match(screen, /useTrialResource\(leaderboardSpec, gate\)/);
  assert.match(screen, /if \(gate !== 'on' \|\| !entries/, 'it remembers nothing while off');
  assert.equal(MILESTONES_SEEN_KEY, 'trials.friends-milestones-seen.v1');
  assert.match(read('../../app/trial-screens.ts'), /'more-trial-friends-milestones': \(\) =>/);
  for (const file of ['data/milestones.ts', 'screens/FriendsMilestonesTrialScreen.tsx']) {
    assert.doesNotMatch(read(file), /\.write\(|\.post\(|\bfetch\(/, `${file} sends nothing`);
  }
});

test('totals last seen more than a week ago record no pass: it cannot be dated (#4798)', () => {
  const old = { totals: { a: { sessions: 240, kg: 0 } }, passed: [], day: '2026-09-10' };
  const now = advanceSeen(old, [entry('a', 'Sam Test', 270, 0)], '2026-12-12');
  assert.deepEqual(now.passed, [], 'three months later, 250 is not "passed today"');
  assert.equal(now.day, '2026-12-12');
  const week = { totals: { a: { sessions: 240, kg: 0 } }, passed: [], day: '2026-12-05' };
  assert.deepEqual(advanceSeen(week, [entry('a', 'Sam Test', 250, 0)], '2026-12-12').passed, [], 'seven days is too long');
  const six = { totals: { a: { sessions: 240, kg: 0 } }, passed: [], day: '2026-12-06' };
  assert.equal(advanceSeen(six, [entry('a', 'Sam Test', 250, 0)], '2026-12-12').passed.length, 1, 'six days still counts');
  assert.deepEqual(advanceSeen({ totals: { a: { sessions: 240, kg: 0 } }, passed: [] }, [entry('a', 'Sam Test', 250, 0)], '2026-12-12').passed, [], 'no day kept: no pass');
});

test('a whole gap drops its decimal, a part gap keeps it (#4799)', () => {
  assert.equal(awayText(progressFor('volume', 0)), '100 t to 100 t');
  assert.equal(awayText(progressFor('volume', 100_000)), '150 t to 250 t');
  assert.equal(awayText(progressFor('volume', 100_050)), '149.9 t to 250 t');
  assert.equal(awayText(progressFor('volume', 498_800)), '1.2 t to 500 t');
});

test('the caption says the list is ranked by how much of the stretch is left (#4799)', () => {
  const source = readFileSync(new URL('../src/features/trials/screens/FriendsMilestonesTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /ranked by how much of the stretch to that number is still left/);
});
