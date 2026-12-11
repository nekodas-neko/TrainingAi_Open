import { formatTime12h } from '@trainingai/shared/date-utils';

/** "5:00 am – 10:00 am", with "· Optional" only for a meal that may be skipped (#4361). Hour 24 is midnight. */
export function mealTypeSubtitle(mealType: {
  timeStartHour: number;
  timeEndHour: number;
  required: boolean;
}): string {
  // Hour 24 is the end of the day: written as "midnight", since 24:00 formats as 12:00 am and a
  // meal from 0 to 24 would read "12:00 am – 12:00 am". A meal that spans the whole day says so.
  const clock = (hour: number) => (hour === 24 ? 'midnight' : formatTime12h(`${hour}:00`));
  const hours =
    mealType.timeStartHour === 0 && mealType.timeEndHour === 24
      ? 'All day'
      : `${clock(mealType.timeStartHour)} – ${clock(mealType.timeEndHour)}`;
  return mealType.required ? hours : `${hours} · Optional`;
}

/** The meal ids with the one at `index` moved a place up or down; the same order the server is sent either way. */
export function movedMealIds(ids: readonly string[], index: number, direction: 'up' | 'down'): string[] {
  const other = direction === 'up' ? index - 1 : index + 1;
  const next = [...ids];
  if (other < 0 || other >= next.length) return next;
  [next[other], next[index]] = [next[index], next[other]];
  return next;
}
