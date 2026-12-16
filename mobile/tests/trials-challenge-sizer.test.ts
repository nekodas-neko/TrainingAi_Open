import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  SIZER_NOTE,
  ownWeek,
  sizerLimits,
  sizerSection,
  sizerWeekSpec,
  sizerWindows,
  type OwnWeek,
  type SizerEntry,
} from '../src/features/trials/data/challenge-sizer.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const TODAY = '2026-12-16'; // a Wednesday; this week's Monday is 14 Dec.
const entry = (id: string, name: string, sessions: number, kg: number, isSelf = false): SizerEntry => ({
  userId: id,
  displayName: name,
  isSelf,
  weeklySessions: sessions,
  weeklyVolumeKg: kg,
});
const weeks = (...sessions: number[]): OwnWeek[] => sessions.map((n) => ({ sessions: n, volumeKg: n * 3000 }));

test('the four windows are the four finished local weeks, Monday to Sunday, oldest first', () => {
  assert.deepEqual(sizerWindows(TODAY), [
    { from: '2026-11-16', to: '2026-11-22' },
    { from: '2026-11-23', to: '2026-11-29' },
    { from: '2026-11-30', to: '2026-12-06' },
    { from: '2026-12-07', to: '2026-12-13' },
  ]);
  assert.equal(sizerWindows('2026-12-14')[3].to, '2026-12-13', 'on the Monday itself, the week just ended is the last');
});

test('a full history: your weeks, each friend’s week so far with you last, and a plain sum', () => {
  const entries = [entry('u1', 'Priya', 3, 9000), entry('me', 'Me', 1, 2500, true), entry('u2', 'Sam', 2, 7000)];
  const sessions = sizerSection('sessions', weeks(3, 4, 3, 4), entries);
  assert.deepEqual(sessions.lines.map((l) => [l.heading, l.text]), [
    ['Your last 4 weeks', '3, 4, 3, 4 sessions'],
    ['This week so far', 'Priya 3, Sam 2, you 1'],
    ['Added together this week so far', '6 sessions'],
  ]);
  const volume = sizerSection('volume', weeks(3, 4, 3, 4), entries);
  assert.equal(volume.lines[0].text, '9,000 kg, 12,000 kg, 9,000 kg, 12,000 kg');
  assert.equal(volume.lines[1].text, 'Priya 9,000 kg, Sam 7,000 kg, you 2,500 kg');
  assert.equal(volume.lines[2].text, '18,500 kg');
});

test('no friends: your weeks stay, the week line says so, and there is no sum', () => {
  const section = sizerSection('sessions', weeks(2, 2, 2, 2), [entry('me', 'Me', 0, 0, true)]);
  assert.equal(section.lines.length, 2);
  assert.match(section.lines[1].text, /No friends yet/);
});

test('friends with no sessions this week are listed at zero, not left out', () => {
  const section = sizerSection('sessions', weeks(1, 1, 1, 1), [entry('u1', 'Sam', 0, 0), entry('me', 'Me', 0, 0, true)]);
  assert.equal(section.lines[1].text, 'Sam 0, you 0');
  assert.equal(section.lines[2].text, '0 sessions');
});

test('it never suggests a number, and every figure is in the spoken line with its label', () => {
  const section = sizerSection('sessions', weeks(3, 4, 3, 4), [entry('u1', 'Sam', 2, 7000), entry('me', 'Me', 1, 2500, true)]);
  assert.equal(section.spoken, 'Workout sessions. Your last 4 weeks: 3, 4, 3, 4 sessions. This week so far: Sam 2, you 1. Added together this week so far: 3 sessions.');
  const all = JSON.stringify([section, SIZER_NOTE, sizerLimits()]);
  assert.doesNotMatch(all, /we think|suggest|aim for|try /i);
  assert.doesNotMatch(all, /u1|"me"/, 'no account id is shown');
});

test('the limits come from the start sheet’s own constants', () => {
  assert.equal(sizerLimits(), 'A team week runs 7 days with up to 3 friends. Its target can be 1 to 200 sessions or up to 2,000,000 kg.');
});

test('a week is only yours if the answer says it is for that week', () => {
  const [window] = sizerWindows(TODAY);
  const answer = { sessionCount: 4, totalVolumeKg: 12000 };
  assert.deepEqual(ownWeek(window, { ...answer, window }), { sessions: 4, volumeKg: 12000 });
  assert.equal(ownWeek(window, answer), null, 'an older server answers the whole year with no window');
  assert.equal(ownWeek(window, { ...answer, window: { from: '2026-01-01', to: '2026-01-07' } }), null);
  assert.equal(ownWeek(window, undefined), null);
});

test('the week read is in memory only and asks for the window, so switching off has nothing saved to forget', async () => {
  const spec = sizerWeekSpec({ from: '2026-12-07', to: '2026-12-13' });
  assert.deepEqual(spec.query, { from: '2026-12-07', to: '2026-12-13' });
  assert.equal(spec.cache(), false);
  assert.deepEqual(TRIAL_VIEWS['challenge-sizer'](), []);
  const forgotten: unknown[] = [];
  await forgetTrialViews({ forgetViews: async (views) => void forgotten.push(...views) }, 'challenge-sizer');
  assert.deepEqual(forgotten, []);
});

const dir = join(import.meta.dirname, '../src/features/trials');
const read = (path: string) => readFileSync(join(dir, path), 'utf8');

test('it is a Trial in the hub with its own screen, and the page starts and sends nothing', () => {
  const trial = trialById('challenge-sizer');
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-challenge-sizer');
  assert.match(read('../../app/App.tsx'), /case 'more-trial-challenge-sizer':/);
  for (const file of ['data/challenge-sizer.ts', 'screens/ChallengeSizerTrialScreen.tsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /\.write\(|\.post\(|\bfetch\(|FriendChallengeActions|StartChallengeSheet/, `${file} sends nothing and does not touch the start sheet`);
  }
  const screen = read('screens/ChallengeSizerTrialScreen.tsx');
  assert.match(screen, /error\s+title="Couldn’t load the figures"[\s\S]*action="Retry"/, 'a failed read is the failed-read card with Retry');
  assert.match(screen, /accessibilityLabel=\{section\.spoken\}/);
});
