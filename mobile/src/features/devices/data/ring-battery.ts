import { timeAgo } from '@trainingai/shared/format/time-ago';
import { z } from 'zod';
import { decideLowBatteryAlert } from '@trainingai/shared/devices/low-battery';
import { formatHoursMinutes } from '@trainingai/shared/format/units';

// The Oura ring's battery on the Devices screen (#3069): the readings come from the server, the
// alert level and its state stay on this phone.
export const RING_ALERT_KEY = 'ring-battery-alert.v1';
export const RING_ALERT_LEVELS = [10, 15, 20, 25, 30] as const;
/**
 * A reading older than this is stale (#3557): the card stops showing it as the ring's current level,
 * and opening the app after a day away must not alert from it.
 */
export const STALE_READING_MIN = 24 * 60;

/** Whether a reading of this age (minutes) is too old to present as current. */
export const isReadingStale = (ageMinutes: number) => ageMinutes > STALE_READING_MIN;

/** What the ring card shows: no reading at all, a current one, or one too old to call current. */
export function readingState(
  latest: { tsMs: number } | null,
  nowMs: number,
): 'none' | 'fresh' | 'stale' {
  if (!latest) return 'none';
  return isReadingStale((nowMs - latest.tsMs) / 60_000) ? 'stale' : 'fresh';
}

const alertSchema = z.object({
  enabled: z.boolean().catch(true),
  level: z.number().catch(20),
  fired: z.boolean().catch(false),
});
export type RingAlertSettings = z.infer<typeof alertSchema>;
export const DEFAULT_RING_ALERT: RingAlertSettings = { enabled: true, level: 20, fired: false };

/** Whether the alert would fire for this ring: it is switched on and the server has a reading. */
export function ringAlertWanted(settings: RingAlertSettings, hasReading: boolean) {
  return settings.enabled && hasReading;
}

export function parseRingAlert(raw: string | null): RingAlertSettings {
  try {
    const parsed = alertSchema.safeParse(raw ? JSON.parse(raw) : null);
    return parsed.success ? parsed.data : DEFAULT_RING_ALERT;
  } catch {
    return DEFAULT_RING_ALERT;
  }
}

/**
 * The saved alert with its open spell closed, for when the phone changes hands: the new owner's
 * first low reading must alert. The level and the on/off the person chose are kept. Null when
 * nothing was saved.
 */
/**
 * The settings after the person changes them. Switching the alert off forgets that the current low
 * spell was announced: nothing watches the battery while it is off, so a spell that ended and a
 * new one that began in that time would otherwise stay silent when it is switched back on (#4467).
 */
export function changeRingAlert(
  current: RingAlertSettings,
  patch: Partial<RingAlertSettings>,
): RingAlertSettings {
  const next = { ...current, ...patch };
  return patch.enabled === false ? { ...next, fired: false } : next;
}

export function clearRingAlertFired(raw: string | null): string | null {
  return raw === null ? null : JSON.stringify({ ...parseRingAlert(raw), fired: false });
}

/** Whether this reading starts a low spell, and the settings to save: at most once per spell. */
export function checkRingAlert(
  settings: RingAlertSettings,
  reading: { percent: number; charging: boolean; ageMinutes: number } | null,
): { notify: boolean; settings: RingAlertSettings } {
  if (!reading || isReadingStale(reading.ageMinutes)) return { notify: false, settings };
  const decision = decideLowBatteryAlert(
    reading.percent,
    reading.charging,
    settings.fired,
    settings.level,
  );
  // Off, it never alerts and leaves an open spell open, so turning it on mid-spell alerts once.
  const fired = decision.notify && !settings.enabled ? settings.fired : decision.fired;
  return { notify: decision.notify && settings.enabled, settings: { ...settings, fired } };
}

/**
 * The one rule for colouring the ring's battery level (#4241): low is below the person's own alert
 * level, anything else is fine. Both the Health Ring card and the Devices card read it.
 */
export type RingBatteryTone = 'ok' | 'low';
export const ringBatteryTone = (percent: number, alertLevel: number): RingBatteryTone =>
  percent < alertLevel ? 'low' : 'ok';
/** The word that goes beside the colour, so the status never rests on colour alone. */
export const ringBatteryWord = (tone: RingBatteryTone) => (tone === 'low' ? 'Low' : null);

/** How long ago a ring reading was taken, in the shared `timeAgo` wording ("3 minutes ago"). */
export function readingAge(minutes: number, now: Date = new Date()) {
  return timeAgo(now.getTime() - minutes * 60_000, now) ?? '';
}

export function daysLeftText(days: number) {
  if (days < 1) return 'less than a day';
  const rounded = Math.round(days);
  return `${rounded} ${rounded === 1 ? 'day' : 'days'}`;
}

export const chargeTimeText = (seconds: number) => formatHoursMinutes(seconds / 60);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The drain chart's points, and a month name under the first point of each month. */
export function drainChart(series: readonly { day: string; drainPct: number }[]) {
  let month = '';
  const names = series.map(({ day }) => {
    const name = MONTHS[Number(day.slice(5, 7)) - 1] ?? '';
    if (name === month) return '';
    month = name;
    return name;
  });
  // A series that starts in the last days of a month would print two names on top of each other.
  if (series.length > 10 && names.slice(1, 4).some((name) => name !== '')) names[0] = '';
  return {
    points: series.map(({ day, drainPct }) => ({
      label: day,
      value: drainPct,
      x: Date.parse(`${day}T12:00:00Z`),
    })),
    axisLabels: names,
  };
}

// The card saves the alert; the platform settings row listens, so a switch shows at once (#3434).
const alertListeners = new Set<() => void>();
export const onRingAlertSaved = (listener: () => void) => {
  alertListeners.add(listener);
  return () => void alertListeners.delete(listener);
};
export const notifyRingAlertSaved = () => alertListeners.forEach((listener) => listener());
