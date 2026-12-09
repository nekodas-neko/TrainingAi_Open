import { formatDateDisplay } from '@trainingai/shared/date-utils';

/** The day a food is being logged to: "Today", or the date in the shared format, never the raw ISO string (#4361). */
export function logDayLabel(date: string, today: string): string {
  return date === today ? 'Today' : formatDateDisplay(date, 'weekday-date');
}

/** What each Log Food step is called. The last one picks the meal, so it says so. */
export function logFoodTitle(step: 'capture' | 'review' | 'assign'): string {
  return step === 'capture' ? 'Log Food' : step === 'review' ? 'Review' : 'Choose a meal';
}
