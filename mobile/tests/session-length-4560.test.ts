import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatSessionLength,
  formatSessionLengthRange,
  spokenDurations,
} from '@trainingai/shared/format/units';
import { activityRowText } from '@trainingai/shared/format/activity-row';
import { activityLine } from '@trainingai/shared/running/heart-health-copy';
import { recapText } from '@trainingai/shared/workout/recap-text';
import { sessionFacts } from '../src/features/home/data/recommendation-presentation.ts';
import { sessionWhy } from '../src/features/activities/data/cardio-week-view.ts';
import { programSheet } from '../src/features/trials/data/program-sheet.ts';
import { metricSpokenLabel } from '../src/shared/ui/metric-spoken.ts';

test('a session length is minutes under an hour and hours and minutes from one', () => {
  assert.equal(formatSessionLength(45), '45 min');
  assert.equal(formatSessionLength(59.4), '59 min');
  assert.equal(formatSessionLength(59.5), '1h 00m');
  assert.equal(formatSessionLength(65), '1h 05m');
  assert.equal(formatSessionLength(0.3), '<1 min');
  assert.equal(formatSessionLengthRange(40, 55), '40–55 min');
  assert.equal(formatSessionLengthRange(55, 70), '55 min–1h 10m');
  assert.equal(formatSessionLengthRange(65, 80), '1h 05m–1h 20m');
});

test('a screen reader hears the length in words', () => {
  assert.equal(spokenDurations('about 1h 05m'), 'about 1 hour 5 minutes');
  assert.equal(spokenDurations('2h 00m'), '2 hours');
  assert.equal(spokenDurations('45 min · 3 sets'), '45 minutes · 3 sets');
  assert.equal(spokenDurations('40–55 min'), '40 to 55 minutes');
  assert.equal(spokenDurations('55 min–1h 10m'), '55 minutes to 1 hour 10 minutes');
  assert.equal(spokenDurations('<1 min'), 'under a minute');
  assert.equal(spokenDurations('12 m up'), '12 m up');
  assert.equal(metricSpokenLabel({ label: 'Time', value: '1h 05m' }), 'Time: 1 hour 5 minutes');
});

test('finished and planned sessions are written the same way everywhere', () => {
  assert.match(activityRowText({ date: '2026-01-05', durationMin: 65 }).subtitle, /· 1h 05m$/);
  assert.equal(activityLine({ title: 'Treadmill walk', durationMin: 65 }), 'Treadmill walk · 1h 05m');
  assert.equal(sessionWhy({ durationMin: 65, effortMin: 0 }), '1h 05m, all below moderate effort');
  // The line above it on the card gives the same session's length, so both write it one way.
  assert.equal(sessionWhy({ durationMin: 65, effortMin: 30 }), '30 min of 1h 05m at moderate effort or above');
  assert.equal(sessionWhy({ durationMin: 45, effortMin: 30 }), '30 of 45 min at moderate effort or above');
  assert.equal(
    sessionFacts({ durationMinutes: 65, exercises: [] }, '2026-01-05')[0]!.text,
    '~1h 05m',
  );
  const recap = recapText({
    durationMin: 65, durationVsMedianPct: null, totalVolumeKg: 0, sessionRpe: null,
    prCount: 0, rpeDrift: null, restAdherencePct: null,
  });
  assert.equal(recap, 'You trained for 1h 05m.');
  const sheet = programSheet({
    name: 'Test', sessions: [{ id: 's', name: 'Push', position: 0, timeBudgetMinutes: 75, exercises: [] }],
  });
  assert.match(sheet.text, /about 1h 15m/);
});
