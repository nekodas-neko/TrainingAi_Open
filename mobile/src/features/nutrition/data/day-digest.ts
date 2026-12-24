import { formatDateDisplay, shiftDateStr } from '@trainingai/shared/date-utils';

// What End of Day's "Your day" card says when it has no summary to draw (#3504). The server answers
// a day with nothing logged with `digest: null`. That is an answer, not a wait, so it must not keep
// reading "Preparing…" as if the summary were still on its way.
export const DIGEST_TODAY_ONLY = 'The daily digest is only written for today.';
export const DIGEST_PREPARING = 'Preparing your day’s summary…';
export const DIGEST_NOTHING_YET =
  'Nothing to summarise yet. Your summary appears once you log a meal or a workout.';

/** The card's line, or null when there is a summary to show instead. */
export function digestCardText(input: {
  isToday: boolean;
  /** An answer is known: the cached copy or the server's reply has arrived. */
  answered: boolean;
  digest: string | null;
  error: string | null;
}): string | null {
  if (!input.isToday) return DIGEST_TODAY_ONLY;
  if (input.digest) return null;
  if (input.error) return input.error;
  return input.answered ? DIGEST_NOTHING_YET : DIGEST_PREPARING;
}

/** The totals card's heading names the day it shows (#4595); "Today’s totals" only for today. */
export function dayTotalsHeading(date: string, today: string): string {
  if (date === today) return 'Today’s totals';
  if (date === shiftDateStr(today, -1)) return 'Yesterday’s totals';
  // The shared formatter has no year, so a day from an earlier year gets it added.
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : ` ${date.slice(0, 4)}`;
  return `Totals for ${formatDateDisplay(date, 'long')}${year}`;
}

export const TRENDS_OFFLINE = 'You’re offline, so the comparison with the last week can’t load.';

/** Why "Against the last week" is empty while offline, or null when it has rows or the phone is online. */
export function trendsEmptyNotice(input: { hasRows: boolean; offline: boolean }): string | null {
  return !input.hasRows && input.offline ? TRENDS_OFFLINE : null;
}

/**
 * The name of the day review, on the Nutrition button and the sheet it opens (#4394). A past day is
 * not called today (#4595).
 */
export function reviewName(date: string, today: string) {
  return date === today ? 'Review today' : 'Review this day';
}
