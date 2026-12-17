import { readStored, removeWithCopies } from './damaged';
import { z } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * The optional reminder of the Weekly targets Trial (#4809): a day of the week and a time ("Sunday 18:00: check
 * the week"). It is kept on this phone under the account's key, apart from the targets. It is only ever planned
 * while the Trial is on (`platform/data/weekly-check.ts`), so switching the Trial off takes the notification away
 * and the saved choice waits, shown on the screen, for the Trial to be switched on again.
 */
export const WEEKLY_REMINDER_KEY = 'trials.weekly-reminder.v1';

/** Days as the reminder settings number them: 0 = Sunday … 6 = Saturday. */
export type WeeklyReminder = { weekday: number; time: string };

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** Monday first, as the week runs in the app. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const schema = z.object({
  weekday: z.number().int().min(0).max(6),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

/** What is on the phone, or null when there is none or it is damaged: a damaged one never schedules anything. */
export function parseWeeklyReminder(raw: string | null): WeeklyReminder | null {
  if (!raw) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * What is stored, or null when nothing is. A storage that throws throws here too (#4824): "could not read" is not
 * "no reminder", or a change would be written over a reminder that is still there, and the alert plan would
 * cancel a notification that should stay.
 */
export async function readWeeklyReminder(storage: ScopedStorage): Promise<WeeklyReminder | null> {
  return readStored(storage, WEEKLY_REMINDER_KEY, parseWeeklyReminder, undefined, (v) => JSON.stringify(v));
}

/** The reminder as a value the stored-value hook can hold: `null` alone would read as "not loaded yet". */
export type ReminderState = { reminder: WeeklyReminder | null };
export const emptyReminderState = (): ReminderState => ({ reminder: null });
export const readReminderState = async (storage: ScopedStorage): Promise<ReminderState> => ({ reminder: await readWeeklyReminder(storage) });
export const saveReminderState = (storage: ScopedStorage, state: ReminderState) => saveWeeklyReminder(storage, state.reminder);

export async function saveWeeklyReminder(storage: ScopedStorage, reminder: WeeklyReminder | null): Promise<void> {
  if (reminder === null) await removeWithCopies(storage, WEEKLY_REMINDER_KEY);
  else await storage.set(WEEKLY_REMINDER_KEY, JSON.stringify(reminder));
}

/** "Sunday 18:00". */
export const reminderLine = (reminder: WeeklyReminder) => `${WEEKDAY_NAMES[reminder.weekday]} ${reminder.time}`;

// Screens that are open at once are told when the reminder changes, so the alert plan follows at once.
const listeners = new Set<(accountKey: string, reminder: WeeklyReminder | null) => void>();

/** Tells every listener of this account that the reminder is now `reminder`. */
export function announceWeeklyReminder(accountKey: string | null, reminder: WeeklyReminder | null) {
  if (!accountKey) return;
  for (const listener of [...listeners]) listener(accountKey, reminder);
}

/** Calls `listener` with each reminder announced for this account from now on. Returns the way to stop. */
export function subscribeWeeklyReminder(accountKey: string | null, listener: (reminder: WeeklyReminder | null) => void): () => void {
  const wrapped = (key: string, reminder: WeeklyReminder | null) => {
    if (key === accountKey) listener(reminder);
  };
  listeners.add(wrapped);
  return () => void listeners.delete(wrapped);
}

export const REMINDER_NOTE =
  'The reminder is a notification on this phone at the day and time you choose. It is kept on this phone only, and the phone plans it when the app has been opened in the day or two before. Turning this Trial off, or clearing the reminder, takes it away.';
