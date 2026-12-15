import { localClockTimeToDate, shiftDateStr } from '@trainingai/shared/date-utils';
import type { Alert } from './models.ts';

/**
 * The Weekly targets Trial's optional reminder (#4809), planned with the other reminders so the scheduler keeps it:
 * `AlertScheduler.reconcile` cancels every alert it owns that is not in the wanted set. Today's and tomorrow's
 * are planned as the fixed-time reminders are, in the profile's zone, and a time already past stays in the plan
 * so a notification on screen is not taken away. `check` is null unless the Trial is on and a reminder is set.
 */
export type WeeklyCheck = { weekday: number; time: string };

export const WEEKLY_CHECK_TEXT = { title: 'Check your week', body: 'Your weekly targets are waiting. Open Weekly targets to see how the week stands.' } as const;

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
