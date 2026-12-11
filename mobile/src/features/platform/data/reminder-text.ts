import { formatTime12h } from '@trainingai/shared/date-utils';
import type { Reminder } from './models';

export const REMINDER_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A reminder's second line, "7:30 am · Mon, Wed · Off": the one wording for every reminder list. */
export function reminderSubtitle(reminder: Pick<Reminder, 'time' | 'days' | 'enabled'>): string {
  const days =
    reminder.days.length === 7
      ? 'Every day'
      : reminder.days.map((day) => REMINDER_DAY_NAMES[day]).join(', ');
  return `${formatTime12h(reminder.time)} · ${days}${reminder.enabled ? '' : ' · Off'}`;
}
