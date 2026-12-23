import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timelineCardContent } from '../src/features/home/data/timeline-presentation.ts';
import type { TimelineEvent } from '../src/features/home/data/timeline.ts';
import {
  SORE_CHIP_COLOR,
  lastSessionDayLabel,
  sessionFacts,
  soreChipColor,
} from '../src/features/home/data/recommendation-presentation.ts';
import { scaleAlpha } from '../src/shared/theme/alpha.ts';
import { isBandStyle, scoreChipLabel } from '../src/shared/ui/scoreChipStyle.ts';

const event = (over: Partial<TimelineEvent>): TimelineEvent => ({
  type: 'workout',
  time: '7:00 am',
  timeMs: 0,
  title: 'Legs',
  day: 'today',
  ...over,
});

test('only the band styles print the short capital names ("Move", not "Activity")', () => {
  assert.deepEqual(scoreChipLabel('band', 'Activity', 'Move'), { text: 'Move', capitals: true });
  assert.deepEqual(scoreChipLabel('underline', 'Resting HR', 'Rest HR'), {
    text: 'Rest HR',
    capitals: true,
  });
  assert.deepEqual(scoreChipLabel('default', 'Activity', 'Move'), {
    text: 'Activity',
    capitals: false,
  });
  assert.deepEqual(scoreChipLabel('band', 'Activity'), { text: 'Activity', capitals: false });
  assert.equal(isBandStyle(undefined), false);
});

test('a workout card carries "1h 03m", sets and exercises, each singular at one', () => {
  const card = timelineCardContent(event({ durationMin: 63, sets: 1, exerciseCount: 1 }));
  assert.equal(card.title, 'Legs');
  assert.deepEqual(
    card.metrics.map((metric) => metric.text),
    ['1h 03m', '1 set', '1 exercise'],
  );
  assert.deepEqual(
    timelineCardContent(event({ durationMin: 45, sets: 12, exerciseCount: 5 })).metrics.map(
      (metric) => metric.text,
    ),
    ['45 min', '12 sets', '5 exercises'],
  );
});

test('the wake-up card puts its time beside the title and tints the two scores', () => {
  const card = timelineCardContent(
    event({
      type: 'wakeup',
      title: 'Woke up',
      sleepDurationH: 7.05,
      readinessScore: 82,
      sleepScore: 77,
    }),
  );
  assert.equal(card.titleTime, true);
  assert.deepEqual(
    card.metrics.map((metric) => [metric.icon, metric.iconTone, metric.text]),
    [
      ['bedDouble', undefined, '7h 03m'],
      ['power', 'success', '82'],
      ['moon', 'sleep', '77'],
    ],
  );
});

test('a run or walk is named as the current app names it, with its distance', () => {
  const run = timelineCardContent(
    event({ type: 'walk', title: 'Run', distanceKm: 5.2, durationMin: 31, calories: 412.4 }),
  );
  assert.equal(run.title, 'Outdoor running / 5.2 km');
  assert.deepEqual(
    run.metrics.map((metric) => metric.text),
    ['31 min', '412 kcal'],
  );
  assert.equal(
    timelineCardContent(event({ type: 'walk', title: 'Walk' })).title,
    'Outdoor walking',
  );
});

test('a meal card splits the route\'s "kcal · window" subtitle, and drops the local marker', () => {
  const routed = timelineCardContent(
    event({ type: 'meal', title: '🍳 Breakfast', subtitle: '456 kcal · 6 AM – 9 AM' }),
  );
  assert.equal(routed.title, 'Breakfast');
  assert.deepEqual(
    routed.metrics.map((metric) => [metric.icon, metric.text]),
    [
      ['flame', '456 kcal'],
      [undefined, '6 AM – 9 AM'],
    ],
  );
  const local = timelineCardContent(
    event({ type: 'meal', title: 'Lunch', calories: 640, subtitle: 'Saved on this phone' }),
  );
  assert.deepEqual(
    local.metrics.map((metric) => metric.text),
    ['640 kcal'],
  );
});

test('bedtime says only its title; sleep and tag add their one line', () => {
  assert.deepEqual(timelineCardContent(event({ type: 'bedtime', title: 'Bedtime' })).metrics, []);
  assert.deepEqual(
    timelineCardContent(event({ type: 'sleep', title: 'Fell asleep', subtitle: '12 min latency' }))
      .metrics,
    [{ icon: 'history', text: '12 min latency' }],
  );
  assert.deepEqual(
    timelineCardContent(event({ type: 'tag', title: 'Sauna', subtitle: 'Evening' })).metrics,
    [{ text: 'Evening' }],
  );
});

test('the session facts line leaves the length out when the session has none', () => {
  const facts = sessionFacts(
    { durationMinutes: 52.4, exercises: new Array(6), lastTrained: '2026-10-20' },
    '2026-10-23',
  );
  assert.deepEqual(
    facts.map((fact) => [fact.icon, fact.text.startsWith('Last: ') ? 'last' : fact.text]),
    [
      ['history', '~52 min'],
      ['workout', '6 exercises'],
      ['calendarPlain', 'last'],
    ],
  );
  const bare = sessionFacts(
    { durationMinutes: null, exercises: [], lastTrained: null },
    '2026-10-23',
  );
  assert.deepEqual(
    bare.map((fact) => fact.text),
    ['0 exercises', 'Last: —'],
  );
  assert.equal(
    sessionFacts(
      { durationMinutes: null, exercises: [], lastTrained: '2026-10-23' },
      '2026-10-23',
    )[1].text,
    'Last: Today',
  );
});

test('the last-trained line says Today, Yesterday or the short weekday', () => {
  assert.equal(lastSessionDayLabel('2026-10-23', '2026-10-23'), 'Today');
  assert.equal(lastSessionDayLabel('2026-10-22', '2026-10-23'), 'Yesterday');
  // Review round 1 (#4369): no "NaNd ago" for a date that does not parse, no "Trained today" for a future one.
  assert.equal(lastSessionDayLabel('garbage', '2026-10-23'), '—');
  assert.equal(lastSessionDayLabel('2026-13-45', '2026-10-23'), '—');
  assert.equal(lastSessionDayLabel('2026-10-26', '2026-10-23'), 'Today');
  assert.match(lastSessionDayLabel('2026-10-20', '2026-10-23'), /^[A-Z][a-z]{2}$/);
  assert.equal(lastSessionDayLabel(null, '2026-10-23'), '—');
  // Inside the last week a weekday; older than that the shared "Nd ago" (#4350: not "Tue" for 25 days).
  assert.match(lastSessionDayLabel('2026-10-17', '2026-10-23'), /^[A-Z][a-z]{2}$/);
  assert.equal(lastSessionDayLabel('2026-10-16', '2026-10-23'), '7d ago');
  assert.equal(lastSessionDayLabel('2026-09-28', '2026-10-23'), '25d ago');
});

test('the soreness chip is the warning step on a light card, the current orange on a dark one', () => {
  assert.equal(soreChipColor('light', '#b04e06'), '#b04e06');
  assert.equal(soreChipColor('dark', '#f59e0b'), SORE_CHIP_COLOR);
});

test("a zero or missing distance is left out of a walk's title, and a long one is rounded", () => {
  const walk = (distanceKm?: number) =>
    timelineCardContent(event({ type: 'walk', title: 'Walk', distanceKm })).title;
  assert.equal(walk(0), 'Outdoor walking');
  assert.equal(walk(undefined), 'Outdoor walking');
  assert.equal(walk(5.2349), 'Outdoor walking / 5.2 km');
});

test('only meal, sleep and tag cards use the tighter line spacing', () => {
  const tight = (type: string) => timelineCardContent(event({ type })).tight;
  assert.deepEqual(['meal', 'sleep', 'tag'].map(tight), [true, true, true]);
  assert.deepEqual(['workout', 'wakeup', 'walk'].map(tight), [false, false, false]);
});

test('a token that already carries alpha has it scaled, not replaced', () => {
  assert.equal(scaleAlpha('#ffffff18', 0.5), '#ffffff0c');
  assert.equal(scaleAlpha('#e8e8e8', 0.6), '#e8e8e899');
  assert.equal(scaleAlpha('transparent', 0.6), 'transparent');
});
