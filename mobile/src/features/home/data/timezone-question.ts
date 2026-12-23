// #4363 choice 2A: what to ask when the phone and the profile keep different clocks right now.
import { utcOffsetMin } from '@trainingai/shared/date-utils';

export const KEEP_PREFIX = 'tz-keep:';
export const keepKey = (phoneZone: string) => `${KEEP_PREFIX}${phoneZone}`;

/** "America/Argentina/Buenos_Aires" reads "Buenos Aires". */
export const zoneCity = (zone: string) => zone.slice(zone.lastIndexOf('/') + 1).replaceAll('_', ' ');

function span(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [
    hours ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : '',
    rest ? `${rest} minutes` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Null when there is nothing to ask: no profile zone, an unreadable zone, or the same offset. */
export function timezoneQuestion(profileZone: string | null | undefined, phoneZone: string, now: number) {
  if (!profileZone || !phoneZone) return null;
  let ahead: number;
  try {
    ahead = utcOffsetMin(now, profileZone) - utcOffsetMin(now, phoneZone);
  } catch {
    return null;
  }
  if (!ahead) return null;
  const phone = zoneCity(phoneZone);
  const profile = zoneCity(profileZone);
  return {
    phone,
    profile,
    title: `Your phone is on ${phone} time`,
    // A profile zone ahead of the phone reaches midnight first.
    message: `Your day here runs on ${profile} time, so today started ${span(Math.abs(ahead))} ${
      ahead > 0 ? 'early' : 'late'
    }. Switch to ${phone}?`,
  };
}
