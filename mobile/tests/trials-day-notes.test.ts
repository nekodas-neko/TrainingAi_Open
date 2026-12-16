import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { localClockTimeToDate, shiftDateStr } from '@trainingai/shared/date-utils';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  ENTRIES_MAX,
  entryLimitError,
  NOTES_DAYS,
  NOTES_KEY,
  NOTE_MAX_CHARS,
  TAGS_MAX,
  TAG_MAX_CHARS,
  addTag,
  cleanTag,
  daysTagged,
  emptyNotes,
  notesCountLine,
  parseNotes,
  readNotes,
  removeTag,
  saveNotes,
  setDayEntry,
  setSessionEntry,
  tagComparisons,
  tagLines,
  type NotesState,
} from '../src/features/trials/data/day-notes.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { WEEKLY_TARGETS_KEY, saveWeeklyTargets } from '../src/features/trials/data/weekly-targets.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { sqliteFixture } from './storage-fixture.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-15';
const FIRST = shiftDateStr(TODAY, -NOTES_DAYS);
const days = Array.from({ length: NOTES_DAYS }, (_, i) => shiftDateStr(FIRST, i)); // FIRST … yesterday

/** The night that begins on the evening of `day`. Tagged days sleep 41 minutes less, with a higher heart rate and lower HRV. */
const night = (day: string, tagged: boolean, extra: Record<string, unknown> = {}) => ({
  date: shiftDateStr(day, 1),
  durationHours: tagged ? 379 / 60 : 7,
  sleepStart: localClockTimeToDate(day, '22:30', TZ)!.toISOString(),
  lowestHeartRate: tagged ? 56 : 52,
  averageHrvMs: tagged ? 40 : 50,
  ...extra,
});
const stateWith = (tag: string, tagged: readonly string[]): NotesState => {
  let state = addTag(emptyNotes(), tag).state;
  for (const day of tagged) state = setDayEntry(state, day, '', [tag]);
  return state;
};
const nightsFor = (tagged: ReadonlySet<string>) => days.map((day) => night(day, tagged.has(day)));
const six = days.slice(10, 16);

test('a full history: a tag compares its days with the others, with both counts', () => {
  const state = stateWith('Travelling', six);
  const lifts = days.filter((_, i) => i % 2 === 0).map((day) => ({ date: day, strengthPct: six.includes(day) ? 95 : 100 }));
  const [c] = tagComparisons(state, lifts, nightsFor(new Set(six)), TODAY, TZ);
  assert.equal(c.taggedDays, 6);
  assert.equal(c.otherDays, 50);
  const lines = tagLines(c);
  assert.equal(lines.title, 'Travelling, 6 days');
  assert.equal(lines.lines[0], '41 min less sleep (n=6 vs 50)');
  assert.equal(lines.lines[1], '4.0 bpm higher resting heart rate (n=6 vs 50)');
  assert.equal(lines.lines[2], '10.0 ms lower HRV (n=6 vs 50)');
  assert.equal(lines.lines[3], 'Strength on lifting days: not enough days yet: 3 of at least 5 (n=3 vs 25)', 'only 3 of the 6 tagged days had a session, under the floor');
  assert.ok(lines.label.startsWith('Travelling, 6 days: 41 min less sleep (n=6 vs 50). '), 'TalkBack reads the title and every figure with its counts');
  assert.doesNotMatch(lines.label, /should|try|avoid|because|caus/i, 'no advice and no cause');
});

test('strength on lifting days shows once enough tagged days have a session', () => {
  const state = stateWith('Travelling', six);
  const everyDay = days.map((day) => ({ date: day, strengthPct: six.includes(day) ? 95 : 100 }));
  const [c] = tagComparisons(state, everyDay, nightsFor(new Set(six)), TODAY, TZ);
  assert.equal(tagLines(c).lines[3], '5.0 points lower strength on lifting days (n=6 vs 50)');
});

test('under the floor the tag says not enough days and shows no number', () => {
  const state = stateWith('Late dinner', days.slice(0, 4));
  const [c] = tagComparisons(state, [], nightsFor(new Set(days.slice(0, 4))), TODAY, TZ);
  assert.equal(c.enough, false);
  const lines = tagLines(c);
  assert.deepEqual(lines.lines, [`Not enough days yet: 4 of at least 5 in the last ${NOTES_DAYS}`]);
  assert.doesNotMatch(lines.label, /\d+ (min|bpm|ms)/);
  // Exactly 5 days reaches the floor; a figure recorded on fewer than 5 of them is withheld on its own.
  const five = days.slice(0, 5);
  const nights = days.map((day) => night(day, five.includes(day), five.slice(0, 3).includes(day) || !five.includes(day) ? {} : { averageHrvMs: null }));
  const [d] = tagComparisons(stateWith('Late dinner', five), [], nights, TODAY, TZ);
  assert.equal(d.enough, true);
  const shown = tagLines(d).lines;
  assert.match(shown[0], /min less sleep \(n=5 vs 51\)/);
  assert.equal(shown[2], 'HRV: not enough days yet: 3 of at least 5 (n=3 vs 51)');
  assert.equal(shown[3], 'Strength on lifting days: not enough days yet: 0 of at least 5 (n=0 vs 0)');
});

test('a tag with no days says so, and an empty history reads the same way', () => {
  const state = addTag(emptyNotes(), 'sore knee').state;
  const [c] = tagComparisons(state, [], [], TODAY, TZ);
  assert.deepEqual(tagLines(c).lines, ['No days tagged yet.']);
  assert.equal(tagLines(c).title, 'sore knee, 0 days');
  assert.deepEqual(tagComparisons(emptyNotes(), [], [], TODAY, TZ), []);
});

test('a session tag reaches its day once, today is left out, and a night after midnight belongs to the evening before', () => {
  let state = addTag(emptyNotes(), 'new gym').state;
  state = setDayEntry(state, days[3], '', ['new gym']);
  state = setSessionEntry(state, 'session-a', days[3], 'felt strong', ['new gym']);
  state = setSessionEntry(state, 'session-b', days[4], '', ['new gym']);
  state = setDayEntry(state, TODAY, 'today', ['new gym']);
  assert.deepEqual(daysTagged(state, 'new gym'), [TODAY, days[4], days[3]], 'the day and its session are one day');
  const [c] = tagComparisons(state, [], [], TODAY, TZ);
  assert.equal(c.taggedDays, 2, 'today is outside the compared window');
  assert.equal(c.allTaggedDays, 3);
  // The night that began at 00:30 on the 12th is the night after the 11th.
  const late = { date: '2026-12-12', durationHours: 5, sleepStart: localClockTimeToDate('2026-12-12', '00:30', TZ)!.toISOString() };
  const only = setDayEntry(addTag(emptyNotes(), 'x').state, '2026-12-11', '', ['x']);
  const [d] = tagComparisons(only, [], [late], TODAY, TZ);
  assert.equal(d.figures.sleep.tagged.n, 1);
  assert.equal(d.figures.sleep.other.n, 0);
});

test('the limits hold: 300 characters a note, 30 a tag, 20 tags, no repeats, only listed tags', () => {
  assert.equal(cleanTag('  new   gym '), 'new gym');
  assert.equal(cleanTag(''), null);
  assert.equal(cleanTag('x'.repeat(TAG_MAX_CHARS)), 'x'.repeat(TAG_MAX_CHARS));
  assert.equal(cleanTag('x'.repeat(TAG_MAX_CHARS + 1)), null);
  let state = emptyNotes();
  for (let i = 0; i < TAGS_MAX; i += 1) {
    const added = addTag(state, `tag ${i}`);
    assert.equal(added.error, null);
    state = added.state;
  }
  const full = addTag(state, 'one more');
  assert.match(full.error ?? '', /20 tags/);
  assert.equal(full.state.tags.length, TAGS_MAX);
  assert.match(addTag(state, 'TAG 1').error ?? '', /already/);
  assert.match(addTag(state, 'y'.repeat(31)).error ?? '', /1 to 30/);
  const noted = setDayEntry(state, '2026-12-10', 'n'.repeat(NOTE_MAX_CHARS + 50), ['tag 1', 'tag 1', 'not in the list']);
  assert.equal(noted.days['2026-12-10'].note.length, NOTE_MAX_CHARS);
  assert.deepEqual(noted.days['2026-12-10'].tags, ['tag 1']);
  assert.deepEqual(setDayEntry(state, 'not a date', 'x', []), state, 'a bad date changes nothing');
  assert.deepEqual(setDayEntry(noted, '2026-12-10', '', []).days, {}, 'an empty entry clears the day');
});

test('removing a tag takes it off every day and session, and keeps a note whose last tag went', () => {
  let state = stateWith('Travelling', ['2026-12-01', '2026-12-02']);
  state = setDayEntry(state, '2026-12-02', 'long flight', ['Travelling']);
  state = setSessionEntry(state, 's1', '2026-12-03', '', ['Travelling']);
  const next = removeTag(state, 'travelling');
  assert.deepEqual(next.tags, []);
  assert.deepEqual(Object.keys(next.days), ['2026-12-02'], 'the empty day goes; the written one stays');
  assert.equal(next.days['2026-12-02'].note, 'long flight');
  assert.deepEqual(next.sessions, {});
});

test('a damaged value is dropped entry by entry and stays inside its limits', () => {
  assert.deepEqual(parseNotes(null), emptyNotes());
  assert.deepEqual(parseNotes('nope'), emptyNotes());
  assert.deepEqual(parseNotes('[]'), emptyNotes());
  const parsed = parseNotes(
    JSON.stringify({
      tags: ['a', 'A', 5, 'b'.repeat(31), ...Array.from({ length: 30 }, (_, i) => `t${i}`)],
      days: { '2026-12-01': { note: 'z'.repeat(900), tags: ['a', 'ghost'] }, 'bad-date': { note: 'x', tags: [] }, '2026-12-02': 7 },
      sessions: { s1: { date: '2026-12-01', note: 'ok', tags: ['t1'] }, s2: { date: 'x', note: 'no' } },
    }),
  );
  assert.equal(parsed.tags.length, TAGS_MAX);
  assert.equal(parsed.tags[0], 'a');
  assert.equal(parsed.days['2026-12-01'].note.length, NOTE_MAX_CHARS);
  assert.deepEqual(parsed.days['2026-12-01'].tags, ['a'], 'a tag not in the list is dropped');
  assert.deepEqual(Object.keys(parsed.days), ['2026-12-01']);
  assert.deepEqual(Object.keys(parsed.sessions), ['s1']);
  const many = Object.fromEntries(Array.from({ length: ENTRIES_MAX + 50 }, (_, i) => [shiftDateStr('2020-01-01', i), { note: 'n', tags: [] }]));
  assert.equal(Object.keys(parseNotes(JSON.stringify({ tags: [], days: many })).days).length, ENTRIES_MAX);
});

test('notes are kept per account and through switching the Trial off; Delete my notes removes only that key', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const store = await createLocalStorage(db.database);
  const one = store.account('https://example.com', 'one');
  const two = store.account('https://example.com', 'two');
  const state = setDayEntry(stateWith('Travelling', []), '2026-12-01', 'jet lag', ['Travelling']);
  await saveNotes(one, state);
  await saveWeeklyTargets(one, { sessions: 3, runKm: null, completeDays: null });
  await one.set('trials.v1', '{"keep":"me"}');
  assert.deepEqual(await readNotes(one), state);
  assert.deepEqual(await readNotes(two), emptyNotes(), 'another account sees none of them');
  assert.deepEqual(TRIAL_VIEWS['day-notes']().filter((view) => view.path.includes('notes')), [], 'switching off forgets no view of the notes');
  assert.match(switchOffNoteFor('day-notes'), /keeps your notes and tags on this phone/);
  assert.deepEqual(await readNotes(one), state, 'still there after the Trial is off');
  // "Delete my notes" saves the empty set, which removes the one key.
  await saveNotes(one, emptyNotes());
  assert.equal(await one.get(NOTES_KEY), null);
  assert.deepEqual(await readNotes(one), emptyNotes());
  assert.notEqual(await one.get(WEEKLY_TARGETS_KEY), null, 'the weekly targets are untouched');
  assert.equal(await one.get('trials.v1'), '{"keep":"me"}', 'so is the hub’s state');
});

test('a note never leaves the phone and no score reads it', () => {
  const src = join(import.meta.dirname, '../src');
  const read = (path: string) => readFileSync(join(src, path), 'utf8');
  for (const path of ['features/trials/data/day-notes.ts', 'features/trials/screens/DayNotesTrialScreen.tsx']) {
    const text = read(path);
    assert.doesNotMatch(text, /\.post\(|\.put\(|\.patch\(|fetch\(|sendBeacon|XMLHttpRequest/, `${path} sends nothing`);
  }
  const screen = read('features/trials/screens/DayNotesTrialScreen.tsx');
  // Its only reads are the two lists it compares against, each through the Trial's gate.
  assert.equal([...screen.matchAll(/useTrialResource\(/g)].length, 2);
  assert.match(screen, /This phone|kept on this phone/i);
  // Nothing outside the Trial's own screen imports the notes.
  const found = execFileSync('git', ['grep', '-l', '-E', "from '[^']*data/day-notes(\\.ts)?'", '--', 'src'], { cwd: join(src, '..'), encoding: 'utf8' });
  assert.deepEqual(found.split('\n').filter(Boolean), ['src/features/trials/screens/DayNotesTrialScreen.tsx'], 'only the Trial’s own screen imports the notes');
  assert.match(screen, /ConfirmationCard/, 'Delete my notes asks first');
  assert.match(screen, /setConfirming\(true\)/);
});

test('the Trial is in the hub with a sentence', () => {
  const trial = TRIALS.find((entry) => entry.id === 'day-notes');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-day-notes');
  assert.ok(trial.sentence.endsWith('.'));
});

test('the 801st day or session is refused on write with a plain message, and a kept one can still change', () => {
  let state = addTag(emptyNotes(), 'travelling').state;
  const dayAt = (i: number) => shiftDateStr('2020-01-01', i);
  for (let i = 0; i < ENTRIES_MAX; i += 1) state = setDayEntry(state, dayAt(i), 'x', ['travelling']);
  assert.equal(Object.keys(state.days).length, ENTRIES_MAX);
  assert.match(entryLimitError(state, { kind: 'day', date: dayAt(ENTRIES_MAX) }) ?? '', /800 days/);
  assert.deepEqual(setDayEntry(state, dayAt(ENTRIES_MAX), 'one more', []), state, 'the 801st day is not saved');
  assert.equal(entryLimitError(state, { kind: 'day', date: dayAt(3) }), null, 'a day already kept can change');
  assert.equal(setDayEntry(state, dayAt(3), 'edited', []).days[dayAt(3)].note, 'edited');
  assert.equal(Object.keys(setDayEntry(state, dayAt(3), '', []).days).length, ENTRIES_MAX - 1, 'and can be cleared');
  for (let i = 0; i < ENTRIES_MAX; i += 1) state = setSessionEntry(state, `s${i}`, dayAt(0), 'x', []);
  assert.match(entryLimitError(state, { kind: 'session', id: 'one-more' }) ?? '', /800 sessions/);
  assert.deepEqual(setSessionEntry(state, 'one-more', dayAt(0), 'x', []), state);
  assert.equal(entryLimitError(state, { kind: 'session', id: 's5' }), null);
  // What is saved is what is read back: nothing is dropped from the newest end.
  const back = parseNotes(JSON.stringify(setDayEntry(state, dayAt(3), 'edited', [])));
  assert.equal(back.days[dayAt(ENTRIES_MAX - 1)]?.note, 'x');
});

test('the delete confirmation counts days and sessions on their own, so one reads "1 day", not "1 day or session"', () => {
  let state = addTag(emptyNotes(), 'travelling').state;
  state = setDayEntry(state, '2026-12-01', 'a', []);
  state = setSessionEntry(state, 's1', '2026-12-01', 'b', []);
  assert.equal(notesCountLine(state), '1 day, 1 session and 1 tag are in it now.');
  assert.equal(notesCountLine(emptyNotes()), '0 days, 0 sessions and 0 tags are in it now.');
});

test('"Delete my notes" is reachable while the Trial is off, because the notes stay when it is off', () => {
  const screen = readFileSync(new URL('../src/features/trials/screens/DayNotesTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /<TrialOff \/>\s*\{stored\.loaded \? deleteNotes : null\}/);
  assert.match(screen, /\{deleteNotes\}\s*<\/>\s*\)\}/, 'and still at the foot of the on screen');
});
