import assert from 'node:assert/strict';
import test from 'node:test';
import { programCalendar, programDays, trainingDays } from '../src/features/home/data/models.ts';
import { calendarMarks } from '../src/features/health/data/training-view.ts';
import { calendarSpec, streakDataSpec } from '../src/features/workouts/data/models.ts';

const DAY = '2026-12-15';
// What the server sends for a day with an empty workout, stored as "Workout", done on another phone.
const answer = { trainedDays: { [DAY]: ['Workout'] }, emptyOnlyDays: { [DAY]: ['Workout'] } };

test('the answers keep the list of names only an empty workout gave', () => {
  assert.deepEqual(streakDataSpec.schema.parse(answer), answer);
  const calendar = { ...answer, completedDays: answer.trainedDays, emptyOnlyCompletedDays: answer.emptyOnlyDays, activityDays: {} };
  assert.deepEqual(calendarSpec(2026, 12).schema.parse(calendar), calendar);
});

test('the day still counts as trained and no program session of that name reads as done', () => {
  const days = trainingDays([answer.trainedDays], []);
  assert.deepEqual(days[DAY], ['Workout']);
  const matched = programDays(trainingDays([programCalendar(answer)], []), []);
  assert.deepEqual(matched[DAY], []);
});

test('a second answer that has the name from a program workout keeps it matched', () => {
  const program = { trainedDays: { [DAY]: ['Workout'] } };
  assert.deepEqual(trainingDays([answer, program].map(programCalendar), [])[DAY], ['Workout']);
});

test('the Training calendar gives such a name the plain dot, not the session colour', () => {
  const marks = (over: Partial<Parameters<typeof calendarMarks>[0]>) =>
    calendarMarks({
      month: '2026-12',
      trainedDays: answer.trainedDays,
      emptyOnlyDays: answer.emptyOnlyDays,
      activityDays: {},
      activities: [],
      workouts: [],
      timezone: 'Australia/Brisbane',
      sessionColor: () => 'session',
      activityColor: 'activity',
      emptyColor: 'plain',
      ...over,
    });
  assert.deepEqual(marks({}).dots[DAY], ['plain']);
  assert.deepEqual(marks({}).markers[DAY], ['Workout']);
  // A program workout of that name still waiting on this phone brings the colour back.
  const local = { date: DAY, status: 'completed', sessionName: 'Workout', completedAt: null };
  assert.deepEqual(marks({ workouts: [{ ...local, programId: 'p1' }] }).dots[DAY], ['session']);
  // An empty one still waiting on this phone is plain before the server lists it.
  assert.deepEqual(marks({ trainedDays: {}, emptyOnlyDays: {}, workouts: [{ ...local, programId: null }] }).dots[DAY], ['plain']);
});
