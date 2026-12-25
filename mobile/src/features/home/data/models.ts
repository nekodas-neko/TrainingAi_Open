import { programMatchNames } from '@trainingai/shared/workout/no-program';
import { z } from 'zod';
import { MoodFieldsSchema } from '@trainingai/shared/validation/mood-log';
import { UserPreferencesSchema } from '@trainingai/shared/user/preferences';
import { computeDayStreak, streakRestGapFor } from '@trainingai/shared/workout/day-streak';
import { shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { preserveHiddenOrder } from '../../../shared/ui/reorder.ts';
export type HomeSchedule = {
  type: 'weekly' | 'rotation';
  restAfterN?: number | null;
  days?: { dayOfWeek: number; sessionId?: string | null }[];
};

export const moodSchema = MoodFieldsSchema.extend({
  id: z.string(),
  userId: z.string(),
  logDate: z.string(),
  soreMuscles: z.array(z.string()).default([]),
  bodyState: z.array(z.string()).default([]),
});
export type Mood = z.infer<typeof moodSchema>;
export const preferencesSchema = UserPreferencesSchema.pick({
  homeWidgets: true,
  homeCards: true,
  homeSectionOrder: true,
  homeHiddenSections: true,
  pillColors: true,
  cardColors: true,
  scoreRingStyle: true,
  energyHeroSize: true,
  weightLookback: true,
  // The current app's reminder switches, read by Preview's daily reminders (#3653).
  mealReminders: true,
  dayReviewReminders: true,
  // Nutrition's account-wide choices (#3964): the food search region and the meal label style.
  foodRegion: true,
  mealLabelStyle: true,
}).strip();
export type HomePreferences = z.infer<typeof preferencesSchema>;
export const widgetLabels = {
  weightSparkline: 'Weight trend',
  nutritionDonut: 'Nutrition',
  sleepWidget: 'Sleep',
  stepsWidget: 'Steps',
  moodWidget: 'Exercise readiness',
  acwrWidget: 'ACWR',
  muscleStatusWidget: 'Muscle status',
  hrChartWidget: 'Heart rate',
  energyBalanceWidget: 'Energy balance',
  collectionWidget: 'Collection',
};
export const sectionLabels: Record<string, string> = {
  recommendation: 'Recommended today',
  streak: 'Streak & this week',
  weekStrip: 'Week strip',
  metricTiles: 'Metric tiles',
  ...Object.fromEntries(
    Object.entries(widgetLabels).map(([key, label]) => [`card_${key}`, label]),
  ),
};
export const metricLabels = {
  weightKg: 'Body weight',
  steps: 'Steps',
  calories: 'Calories',
  distanceKm: 'Distance',
  protein: 'Protein',
  carb: 'Carbs',
  fat: 'Fat',
  waterIntake: 'Water',
};
export const scoreStyles = [
  ['default', 'Default'],
  ['openring', 'Open ring'],
  ['perforated', 'Perforated'],
  ['accentring', 'Accent ring'],
  ['halo', 'Halo'],
  ['bare', 'Bare'],
  ['watermark', 'Watermark'],
  ['squircle', 'Rounded tiles'],
  ['frosted', 'Frosted'],
  ['pill', 'Pill row'],
  ['rail', 'Rail'],
  ['overlap', 'Overlap'],
  ['duorail', 'Duotone rail'],
  ['footnote', 'Footnote'],
  ['nolabel', 'No label'],
  ['accentrule', 'Accent rule'],
  ['divider', 'Divider'],
  ['band', 'Band'],
  ['underline', 'Underline'],
].map(([value, label]) => ({ value, label }));
// Cards missing from a saved order go in just before Metric tiles, as the current app does, so a
// card turned on later never lands below the tiles.
export function insertBeforeMetricTiles(order: string[], additions: string[]) {
  const fresh = additions.filter((key) => !order.includes(key));
  if (!fresh.length) {
    return order;
  }
  const at = order.indexOf('metricTiles');
  const index = at >= 0 ? at : order.length;
  return [...order.slice(0, index), ...fresh, ...order.slice(index)];
}
export function homeSections(preferences: HomePreferences) {
  const keys = [
    'recommendation',
    'streak',
    'weekStrip',
    ...(preferences.homeCards ?? []).map((key) => `card_${key}`),
    'metricTiles',
  ];
  const saved = [...new Set(preferences.homeSectionOrder ?? [])].filter(
    (key) => keys.includes(key) && key in sectionLabels,
  );
  if (!saved.length) {
    return keys.filter((key) => key in sectionLabels);
  }
  return insertBeforeMetricTiles(
    saved,
    keys.filter((key) => key in sectionLabels),
  );
}
// The preferences to save when the enabled cards change. A card switched off keeps its slot in the
// saved order, and `homeSections` leaves it out while it is off, so switching it back on returns it
// to that slot (#3705). This is the current app's order: its Cards switch writes only `homeCards`
// and `loadSectionOrder` (lib/home/home-prefs.ts) filters the saved order by the active cards, so
// both apps read one saved order. A card with no slot yet goes before Metric tiles.
export function homeCardsPatch(preferences: HomePreferences, homeCards: string[]) {
  const saved = [...new Set(preferences.homeSectionOrder ?? [])];
  return {
    homeCards,
    homeSectionOrder: insertBeforeMetricTiles(
      saved.length ? saved : homeSections(preferences),
      homeCards.map((key) => `card_${key}`).filter((key) => key in sectionLabels),
    ),
  };
}
/**
 * Move a section one place among the sections on screen. Hidden ones keep their slots and are moved
 * past, as the drag does (`preserveHiddenOrder`): swapping with a hidden neighbour changed nothing
 * the owner could see (#3669 item 5).
 */
export function moveHomeSection(
  order: string[],
  key: string,
  direction: -1 | 1,
  hidden: readonly string[] = [],
) {
  const visible = order.filter((k) => k === key || !hidden.includes(k));
  const index = visible.indexOf(key);
  const destination = index + direction;
  if (index < 0 || destination < 0 || destination >= visible.length) {
    return order;
  }
  const next = [...visible];
  [next[index], next[destination]] = [next[destination], next[index]];
  return preserveHiddenOrder(order, next);
}
/** Where a section sits among the ones on screen, which is what "Move earlier/later" can reach. */
export function visibleSectionIndex(order: readonly string[], key: string, hidden: readonly string[]) {
  const visible = order.filter((k) => k === key || !hidden.includes(k));
  return { index: visible.indexOf(key), count: visible.length };
}
/**
 * The hidden sections "Show" can bring back: only ones still in the layout. A card switched off
 * under Cards keeps its hidden key, and showing it brought nothing back (#3669 item 5).
 */
export function restorableHiddenSections(preferences: HomePreferences) {
  const sections = homeSections(preferences);
  return (preferences.homeHiddenSections ?? []).filter((key) => sections.includes(key));
}
export function trainingDays(
  calendars: (Record<string, string[]> | undefined)[],
  workouts: readonly { date: string; sessionName: string; status: string; id: string }[],
  removedIds: ReadonlySet<string> = new Set(),
) {
  const days: Record<string, string[]> = {};
  for (const calendar of calendars) {
    for (const [date, names] of Object.entries(calendar ?? {})) {
      const key = date.replace(/\//g, '-');
      days[key] = [...new Set([...(days[key] ?? []), ...names])];
    }
  }
  for (const workout of workouts) {
    if (workout.status === 'completed' && !removedIds.has(workout.id)) {
      days[workout.date] = [...new Set([...(days[workout.date] ?? []), workout.sessionName])];
    }
  }
  return days;
}
/** #5150: one calendar or streak answer's days, without the names only empty workouts gave. */
export function programCalendar(
  answer: { trainedDays: Record<string, string[]>; emptyOnlyDays?: Record<string, string[]> } | null | undefined,
) {
  return answer ? programMatchNames(answer.trainedDays, answer.emptyOnlyDays) : undefined;
}
/**
 * The days' names as they may be matched to a program session (#5102). An empty workout is a day of
 * training under the name "Workout", which a program session may share; it never marks that session
 * done. Its name comes off a day unless a program workout of the same name was also completed then.
 * The same object comes back when there is nothing to take off.
 */
export function programDays(
  days: Record<string, string[]>,
  workouts: readonly { date: string; sessionName: string; status: string; programId?: string | null }[],
) {
  const completed = workouts.filter((workout) => workout.status === 'completed');
  let matched = days;
  for (const empty of completed.filter((workout) => workout.programId === null)) {
    const program = completed.some(
      (x) => x.programId !== null && x.date === empty.date && x.sessionName === empty.sessionName,
    );
    if (!program && matched[empty.date]?.includes(empty.sessionName)) {
      matched = { ...matched, [empty.date]: matched[empty.date].filter((x) => x !== empty.sessionName) };
    }
  }
  return matched;
}
export function trainingWeek(days: Record<string, string[]>, today: string) {
  const monday = weekStartForDay(today);
  return Array.from({ length: 7 }, (_, index) => {
    const date = shiftDateStr(monday, index);
    return {
      date,
      label: ['M', 'T', 'W', 'T', 'F', 'S', 'S'][index],
      names: days[date] ?? [],
      isToday: date === today,
      future: date > today,
    };
  });
}
export function homeStreak(
  days: Record<string, string[]>,
  today: string,
  schedule: HomeSchedule | null,
) {
  return computeDayStreak(
    Object.keys(days).filter((day) => days[day].length),
    today,
    streakRestGapFor(schedule as Parameters<typeof streakRestGapFor>[0]),
  ).current;
}

/**
 * The views a Home write expires. A chosen rest day also pauses the collection's decay, so it
 * expires that view too (the web's invalidateRestDayChoice).
 */
export function homeWritePaths(kind: 'mood' | 'rest' | 'goal-review' | 'preferences') {
  if (kind === 'preferences') return ['/api/user/preferences'];
  return [
    '/api/user/preferences',
    '/api/user/profile',
    '/api/day-timeline',
    '/api/mood',
    '/api/readiness-score',
    '/api/body-battery',
    '/api/next-session',
    '/api/workout-data',
    '/api/ai-periodization',
    ...(kind === 'rest' ? ['/api/collection'] : []),
  ];
}
