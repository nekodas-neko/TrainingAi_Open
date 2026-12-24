import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { CREW_NOTE, NO_CREW_LINE, NO_SHARED_LIFT_LINE, crewCounts, crewIntro, crewLine, crewRows } from '../src/features/trials/data/crew-totals.ts';
import { friendLiftsSpec } from '../src/features/trials/data/friend-compare.ts';
import { friendsSpec } from '../src/features/social/data/models.ts';
import { librarySpec, recordsSpec } from '../src/features/workouts/data/models.ts';
import { options } from './fixtures/trials-crew-stubs.ts';
import { reads, refreshed, pull } from './fixtures/trials-resource-stubs.ts';

// Crew totals. Made-up lifts, people and figures; the clock is held at local midday of the fixture day before every test (#4855, #4901).
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LIBRARY = [
  { id: 'sq', name: 'Squat', exerciseType: 'weighted' },
  { id: 'bp', name: 'Bench press', exerciseType: 'weighted' },
  { id: 'pl', name: 'Pound lift', exerciseType: 'weighted' },
  { id: 'pu', name: 'Pull-up', exerciseType: 'bodyweight' },
  { id: 'old', name: 'Merged lift', exerciseType: 'weighted', mergedInto: 'sq' },
  { id: 'dl', name: 'Deadlift', exerciseType: 'weighted' },
];
const rec = (exerciseId: string | null, estimated1rm: number) => ({ exerciseId, exerciseName: exerciseId ?? 'own', estimated1rm, achievedAt: '2026-12-01T00:00:00.000Z' });
const MINE = [rec('sq', 140), rec('sq', 120), rec('bp', 90), rec('pu', 15), rec('old', 100), rec('dl', 150)];
const SAM = { lifts: [rec('sq', 160), rec('bp', 100), rec('pu', 20), rec('pl', 100), rec(null, 200)] };
const PRIYA = { lifts: [rec('sq', 105), rec('dl', 0)] };

test('a full history: each weighted lift adds everyone’s best estimate, beside your own, A to Z', () => {
  const rows = crewRows(LIBRARY, MINE, [SAM, PRIYA]);
  assert.deepEqual(rows.map((r) => [r.exercise, r.totalKg, r.people, r.mineKg]), [
    ['Bench press', 190, 2, 90],
    ['Squat', 405, 3, 140],
  ]);
  assert.equal(crewLine(rows[1], 'kg'), 'Squat: crew total 405 kg from 3 people. You 140 kg.');
});

test('a bodyweight lift, a merged entry, a lift only one person has and an unusable estimate are left out', () => {
  const ids = crewRows(LIBRARY, MINE, [SAM, PRIYA]).map((r) => r.id);
  assert.ok(!ids.includes('pu') && !ids.includes('old') && !ids.includes('pl') && !ids.includes('dl'));
  assert.deepEqual(crewRows(LIBRARY, MINE, [{ lifts: [rec(null, 300)] }]), [], 'a friend’s lift with no library id is never matched');
});

test('a lift the friends have and you do not is a total with "no record" beside it, and a short or empty history is none', () => {
  const rows = crewRows(LIBRARY, [], [SAM, { lifts: [rec('bp', 80)] }]);
  assert.equal(rows[0].mineKg, null);
  assert.equal(crewLine(rows[0], 'kg'), 'Bench press: crew total 180 kg from 2 people. You have no record.');
  assert.deepEqual(crewRows(LIBRARY, MINE, []), []);
  assert.deepEqual(crewRows([], MINE, [SAM]), []);
});

test('a pound lift reads in pounds, and no wording ranks or judges', () => {
  const [row] = crewRows(LIBRARY, [rec('pl', 100)], [SAM]);
  assert.match(crewLine(row, 'lb'), /^Pound lift: crew total 440.9 lb from 2 people\./);
  const words = [NO_CREW_LINE, NO_SHARED_LIFT_LINE, crewLine(row, 'kg'), crewIntro(2, 1)].join(' ');
  assert.doesNotMatch(words, /rank|best of|strongest|beat|behind|ahead|leader|winner|%/i);
  assert.match(CREW_NOTE, /a sum, not a ranking/);
});

test('the friends are counted as sharing, with none to show, or failed', () => {
  assert.deepEqual(crewCounts([SAM, PRIYA, { lifts: [] }, { lifts: [rec(null, 50)] }, 'failed', null]), { sharing: 2, none: 2, failed: 1 });
  assert.equal(crewIntro(2, 0), 'You and 2 friends who share lifts.');
  assert.equal(crewIntro(1, 2), 'You and 1 friend who share lifts. 2 friends left out: no lifts to show yet.');
});

const stubs = here('./trials-crew-stubs.ts');
const COMMON = [
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../workouts/WorkoutProvider',
  '../../workouts/logging/WorkoutJournalProvider',
    '../data/useTrialResource',
    './InlineRetry',
];
const dom = await loadDom([{ from: here('../../src/features/trials/components/CrewTotalsSection.tsx'), to: stubs, specifiers: COMMON }]);
const { CrewTotalsSection } = await import('../src/features/trials/components/CrewTotalsSection.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-stop]')].map((node) => node.getAttribute('aria-label'));
let refreshToken = 0;
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(CrewTotalsSection, { refreshToken })));
  await dom.act(async () => dom.wait(10));
};
const friend = (n: number, name: string, status = 'accepted') => ({ id: U(200 + n), status, otherUser: { id: U(n), displayName: name, name: null, avatar: null } });
const own = (friends: unknown[]) => {
  reads.set(recordsSpec.path, { data: { records: MINE } });
  reads.set(librarySpec.path, { data: { exercises: LIBRARY } });
  reads.set(friendsSpec.path, { data: { friendships: friends } });
};
const theirs = (n: number, read: object) => reads.set(friendLiftsSpec(U(n)).path, read);

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 16, 12, 0, 0).getTime() });
  reads.clear();
  options.clear();
  refreshed.length = 0;
  pull.current = null;
});
afterEach(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('rendered: the totals, one TalkBack stop per lift, every friend read dropped on leaving, nobody’s own figure listed', async () => {
  own([friend(2, 'Sam Test'), friend(3, 'Priya Test'), friend(4, 'Pending Test', 'pending')]);
  theirs(2, { data: SAM });
  theirs(3, { data: PRIYA });
  await mount();
  assert.match(text(), /You and 2 friends who share lifts\./);
  assert.deepEqual(stops(), ['Bench press: crew total 190 kg from 2 people. You 90 kg.', 'Squat: crew total 405 kg from 3 people. You 140 kg.']);
  for (const figure of ['160', '105', '100 kg']) assert.ok(!text().includes(figure), `${figure} is a friend’s figure and is not listed`);
  assert.ok(!reads.has(friendLiftsSpec(U(4)).path) && !options.has(friendLiftsSpec(U(4)).path), 'a pending friend is not read');
  for (const n of [2, 3]) assert.equal(options.get(friendLiftsSpec(U(n)).path)?.dropOnLeave, true, 'read through the shared drop-on-leave option');
});

test('rendered: a friend who shares nothing is left out and said; a failed read has its own named Retry; no friends says so', async () => {
  own([friend(2, 'Sam Test'), friend(3, 'Priya Test')]);
  theirs(2, { data: SAM });
  theirs(3, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load Priya Test’s lifts\./);
  await dom.act(async () => (doc().querySelector('button[aria-label="Retry Priya Test’s lifts"]') as HTMLButtonElement).click());
  assert.deepEqual(refreshed, [friendLiftsSpec(U(3)).path]);
  theirs(3, { data: { lifts: [] } });
  await mount();
  assert.match(text(), /You and 1 friend who share lifts\. 1 friend left out: no lifts to show yet\./);
  assert.match(text(), /Bench press: crew total 190 kg/);
  own([]);
  await mount();
  assert.ok(text().includes(NO_CREW_LINE));
});

test('rendered: a removed friend counts as nothing to show, no shared lift says so, a failed own read shows the failed-read card', async () => {
  own([friend(2, 'Sam Test')]);
  theirs(2, { notFound: true });
  await mount();
  assert.ok(text().includes(NO_SHARED_LIFT_LINE));
  assert.doesNotMatch(text(), /Couldn’t load Sam/);
  reads.set(recordsSpec.path, { error: 'down' });
  await mount();
  assert.match(text(), /Couldn’t load your lifts and friends/);
  await dom.click('Retry');
  assert.ok(refreshed.includes(recordsSpec.path) && refreshed.includes(librarySpec.path) && refreshed.includes(friendsSpec.path));
});

test('rendered: a pull to refresh reads each friend’s lifts again, not only the lists', async () => {
  own([friend(2, 'Sam Test'), friend(3, 'Priya Test')]);
  theirs(2, { data: SAM });
  theirs(3, { data: PRIYA });
  await mount();
  assert.equal(refreshed.length, 0, 'the first visit reads once and asks for no second read');
  refreshToken += 1;
  await mount();
  for (const path of [recordsSpec.path, librarySpec.path, friendsSpec.path, friendLiftsSpec(U(2)).path, friendLiftsSpec(U(3)).path]) assert.ok(refreshed.includes(path), `${path} is read again`);
});

test('it saves nothing, and the section never saves a friend’s figure', () => {
  const screen = readFileSync(new URL('../src/features/trials/components/CrewTotalsSection.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useTrialResource\(friendLiftsSpec\(friend\.id\), 'on', CREW_FRIEND_LIFTS_OPTIONS\)/);
  assert.doesNotMatch(screen, /useTrialStored|storage\.|dropUnread/);
});

test('#5113: no total is listed until every friend has answered or failed, and a refresh keeps the finished rows', async () => {
  own([friend(2, 'Sam Test'), friend(3, 'Priya Test')]);
  // Friends are read in name order, so Priya is read first and Sam only after.
  theirs(3, { data: PRIYA });
  await mount();
  assert.match(text(), /Reading your friends’ lifts…/);
  assert.deepEqual(stops(), [], 'a part of the total is not shown as the total');
  theirs(2, { error: 'down' });
  await mount();
  assert.equal(stops().length, 1, 'a failed friend is an answer');
  reads.delete(friendLiftsSpec(U(2)).path);
  refreshToken += 1;
  await mount();
  assert.equal(stops().length, 1);
  assert.doesNotMatch(text(), /Reading your friends’ lifts…/);
});
