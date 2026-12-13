import { formatInTimeZone } from 'date-fns-tz'
import { DEFAULT_TZ } from '../date-utils'

// Sleep-start consistency — how much bedtime varies night to night.
// Bedtimes cluster around midnight, so raw minutes-since-midnight makes
// 11:30pm (1410) and 12:15am (15) look ~23 hours apart instead of 45 minutes.
// Shifting the reference point to noon (nobody's normal bedtime) removes the
// wrap discontinuity: minutesFromNoon(23:30) = 690, minutesFromNoon(00:15) = 735.
//
// DV-7: `tz` used to be optional, and omitting it read `d.getHours()` — the DEVICE's
// clock, which is the pattern CLAUDE.md's Timezone section bans for anything a user
// reads. It was invisible because CI runs in UTC and the owner's phone is in the zone
// the data was recorded in; on a machine set to Brisbane this file's own tests failed
// by exactly 600 minutes, the UTC↔Brisbane offset. There is no device-local path now.
//
// The default is the user's zone, not the device's, and every server caller already
// passes the session tz explicitly. DV-9 converts the two client callers to do the
// same — until then they get the owner's zone, which is right for him and wrong for
// nobody currently using the app.
export function minutesFromNoon(iso: string, tz: string = DEFAULT_TZ): number {
  const at = new Date(iso)
  const h = parseInt(formatInTimeZone(at, tz, 'H'), 10)
  const m = parseInt(formatInTimeZone(at, tz, 'm'), 10)
  return (h * 60 + m - 720 + 1440) % 1440
}

export interface SleepConsistencyResult {
  sdMinutes: number | null
  meanMinutesFromNoon: number | null
}

export function computeSleepStartConsistency(
  sleepStarts: string[],
  tz: string = DEFAULT_TZ,
): SleepConsistencyResult {
  if (sleepStarts.length < 2) return { sdMinutes: null, meanMinutesFromNoon: null }
  const values = sleepStarts.map(s => minutesFromNoon(s, tz))
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length
  return { sdMinutes: Math.sqrt(variance), meanMinutesFromNoon: mean }
}

// Wake-time consistency: the same population standard deviation as the bedtime figure above, but wake
// times are spread over the whole clock (early risers and late sleepers), so there is no safe "noon" to
// shift to. They are read as points on a 24-hour circle: 23:30 and 00:30 are an hour apart.
export function computeWakeConsistency(
  wakeTimes: string[],
  tz: string = DEFAULT_TZ,
): { sdMinutes: number | null } {
  if (wakeTimes.length < 2) return { sdMinutes: null }
  const day = 1440
  const minutes = wakeTimes.map(w => {
    const at = new Date(w)
    return parseInt(formatInTimeZone(at, tz, 'H'), 10) * 60 + parseInt(formatInTimeZone(at, tz, 'm'), 10)
  })
  const angle = (m: number) => (m / day) * 2 * Math.PI
  const x = minutes.reduce((s, m) => s + Math.cos(angle(m)), 0) / minutes.length
  const y = minutes.reduce((s, m) => s + Math.sin(angle(m)), 0) / minutes.length
  const mean = ((Math.atan2(y, x) / (2 * Math.PI)) * day + day) % day
  const offsets = minutes.map(m => {
    let d = m - mean
    if (d > day / 2) d -= day
    if (d < -day / 2) d += day
    return d
  })
  return { sdMinutes: Math.sqrt(offsets.reduce((s, d) => s + d * d, 0) / offsets.length) }
}
