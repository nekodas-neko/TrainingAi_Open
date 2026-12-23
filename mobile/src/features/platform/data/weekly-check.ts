import { localClockTimeToDate, shiftDateStr } from '@trainingai/shared/date-utils';
import type { Alert } from './models.ts';

/**
 * The Weekly targets Trial's optional reminder (#4809), planned with the other reminders so the scheduler keeps it:
 * `AlertScheduler.reconcile` cancels every alert it owns that is not in the wanted set. Today's and tomorrow's
 * are planned as the fixed-time reminders are, in the profile's zone, and a time already past stays in the plan
 * so a notification on screen is not taken away. `check` is null unless the Trial is on and a reminder is set.
 */
export type WeeklyCheck = { weekday: number; time: string };

export const WEEKLY_CHECK_TEXT = { title: 'Check your week', body: 'Your weekly targets are waiting. Open Weekly targets and streaks to see how the week stands.' } as const;

export function planWeeklyCheck(scope: string, check: WeeklyCheck | null, clock: { today: string; tz: string }): Alert[] {
  if (!check) return [];
  const out: Alert[] = [];
  for (const day of [clock.today, shiftDateStr(clock.today, 1)]) {
    // 0 = Sunday … 6 = Saturday, read off the calendar date itself.
    if (new Date(`${day}T12:00:00Z`).getUTCDay() !== check.weekday) continue;
    const at = localClockTimeToDate(day, check.time, clock.tz)?.getTime();
    if (at === undefined || !Number.isFinite(at)) continue;
    out.push({ id: `${scope}:weekly-check:${day}`, scope, ...WEEKLY_CHECK_TEXT, target: 'trials', trigger: { at } });
  }
  return out;
}

/** The reminder the plan carries: only while the Trial is on and a reminder is set. Off, or cleared, it is null. */
export const activeWeeklyCheck = (trialOn: boolean, reminder: WeeklyCheck | null): WeeklyCheck | null => (trialOn ? reminder : null);

/**
 * What the plan carries for the reminder, or `undefined` while the Trial switch or the saved reminder has not been
 * read yet. Unread is not "no reminder": the provider leaves a scheduled reminder as it is until both reads land.
 * Signed out (no account key) is a known answer, null, so sign-out still clears it. A value read for another
 * account does not count as read for this one.
 */
export function resolveWeeklyCheck(
  accountKey: string | null,
  on: { key: string | null; on: boolean | undefined },
  reminder: { key: string | null; value: WeeklyCheck | null | undefined },
): WeeklyCheck | null | undefined {
  if (!accountKey) return null;
  if (on.key === accountKey && on.on === false) return null;
  if (on.key !== accountKey || on.on === undefined) return undefined;
  if (reminder.key !== accountKey || reminder.value === undefined) return undefined;
  return activeWeeklyCheck(on.on, reminder.value);
}

/**
 * The Weekly targets reminder of the signed-in account's scope, so the scheduler can be told to leave it
 * while its inputs are unread. Scoped (#4812): after an account switch the previous account's reminder
 * is not held while the new account's reads are pending.
 */
export const weeklyCheckAlertOf =
  (scope: string) =>
  (id: string): boolean =>
    id.startsWith(`${scope}:weekly-check:`);
