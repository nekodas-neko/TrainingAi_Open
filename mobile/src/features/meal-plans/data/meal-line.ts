import { formatTime12h } from '@trainingai/shared/date-utils';

/** A meal's suggested "HH:MM" as "7:30 am"; empty when it has none or it is not a time. */
export function mealTimeText(time: string | null | undefined): string {
  return time && /^\d{1,2}:\d{2}$/.test(time) ? formatTime12h(time) : '';
}

/** The parts of a meal's subtitle joined with " · ", leaving no separator for a part that is missing. */
export function joinParts(parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => !!part).join(' · ');
}
