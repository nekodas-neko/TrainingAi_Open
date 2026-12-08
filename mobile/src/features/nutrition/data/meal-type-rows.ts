import { formatTime12h } from '@trainingai/shared/date-utils';

/** "5:00 am – 10:00 am", with "· Optional" only for a meal that may be skipped (#4361). Hour 24 is midnight. */
export function mealTypeSubtitle(mealType: {
  timeStartHour: number;
  timeEndHour: number;
  required: boolean;
}): string {
  const hours = `${formatTime12h(`${mealType.timeStartHour}:00`)} – ${formatTime12h(`${mealType.timeEndHour}:00`)}`;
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
