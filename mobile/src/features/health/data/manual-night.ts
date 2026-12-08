import { shiftDateStr, isCalendarDate, localClockTimeToDate } from '@trainingai/shared/date-utils';

function clockMinutes(clock: string) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}
// The shared helper resolves a wall-clock time in the zone, including one the clock skips (02:30 on a
// spring-forward day is read as the instant after the gap) and the repeated hour on a fall-back day.
function clockInstant(day: string, minute: number, timezone: string) {
  const hhmm = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const at = localClockTimeToDate(day, hhmm, timezone);
  return at && Number.isFinite(at.getTime()) ? at.toISOString() : null;
}
export function bedtimeInstant(date: string, bed: string, timezone: string) {
  const minutes = clockMinutes(bed);
  if (minutes === null || !isCalendarDate(date)) {
    return null;
  }
  return clockInstant(minutes >= 720 ? shiftDateStr(date, -1) : date, minutes, timezone);
}
export function dayTimeInstant(date: string, clock: string, timezone: string) {
  const match = /^(\d{2}:\d{2})(?::(\d{2}))?$/.exec(clock);
  if (!match || !isCalendarDate(date)) {
    return null;
  }
  const minutes = clockMinutes(match[1]);
  const seconds = Number(match[2] ?? 0);
  if (minutes === null || seconds > 59) {
    return null;
  }
  const at = clockInstant(date, minutes, timezone);
  return at ? new Date(Date.parse(at) + seconds * 1000).toISOString() : null;
}
export function manualNightWindow(date: string, bed: string, wake: string, timezone: string) {
  const sleepStart = bedtimeInstant(date, bed, timezone);
  const end = clockMinutes(wake);
  if (!sleepStart || end === null) {
    return null;
  }
  const sleepEnd = clockInstant(date, end, timezone);
  return sleepStart && sleepEnd ? { sleepStart, sleepEnd } : null;
}
