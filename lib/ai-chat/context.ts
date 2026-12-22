import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { shiftDateStr } from "@trainingai/shared/date-utils";
import type { WorkoutSession } from "@trainingai/shared/types";
import type { Injury } from '@trainingai/shared/types/injury'
import { activeInjuries, formatInjuryContext } from '@trainingai/shared/workout/injury-context'
import { USER_TEXT_NOTE, promptSafeLine } from '@trainingai/shared/ai/untrusted-text'

// Builds an explicit Mon–today schedule so the AI doesn't have to infer rest days from gaps.
export function buildWeekSchedule(sessions: WorkoutSession[], tz: string, todayIso: string): string {
  const todayMidUTC = fromZonedTime(todayIso + 'T00:00:00', tz);
  // 'i' in date-fns = ISO day of week: 1=Mon … 7=Sun, locale-independent.
  // ('e' is locale-dependent — en-US's default locale starts the week on Sunday,
  // which made daysSinceMon collapse to 0 every Sunday and silently dropped the
  // rest of the week from the AI's context.)
  const daysSinceMon = parseInt(formatInTimeZone(todayMidUTC, tz, 'i')) - 1;

  const lines: string[] = ['## This Week (Mon–today) — a session listed for a day means it was ALREADY COMPLETED that day, including today'];
  for (let i = 0; i <= daysSinceMon; i++) {
    // Counted in local calendar days: a 24 h step lands on 23:00 the evening before after the clocks go forward.
    const dayIso = shiftDateStr(todayIso, -(daysSinceMon - i));
    const dayLabel = formatInTimeZone(new Date(`${dayIso}T12:00:00Z`), 'UTC', 'yyyy/MM/dd EEE');
    const isToday = i === daysSinceMon;
    const daySessions = sessions.filter(ws => formatInTimeZone(ws.startedAt, tz, 'yyyy-MM-dd') === dayIso);
    const suffix = isToday ? ' (today)' : '';
    lines.push(daySessions.length
      ? `${dayLabel}${suffix}: ${daySessions.map(s => promptSafeLine(s.sessionName)).join(' + ')} — COMPLETED`
      : `${dayLabel}${suffix}: rest (nothing logged)`
    );
  }
  return lines.join('\n');
}

/** Most injuries one prompt lists, and the longest note kept. Both exist so a pile of stored free
 *  text cannot grow the always-on system prompt without bound. */
const MAX_PROMPT_INJURIES = 8
const MAX_INJURY_NOTE_CHARS = 200
const MAX_INJURY_MUSCLE_CHARS = 60

/**
 * Issue 2213. The one always-on injury line for the Coach chat: what the user has logged as
 * injured and not yet resolved, in the same words the workout engine's prompts use
 * (`formatInjuryContext` — one formatter, so the surfaces cannot drift). Empty string when nothing
 * is active, so the caller appends it unconditionally and no empty section appears.
 *
 * It states facts and nothing else: no advice, no diagnosis. The user's note and muscle name are
 * free text from a stored row, so both are clipped here and fenced by `formatInjuryContext`.
 * `injuries` must already be the signed-in user's own rows (`repo.listInjuries(userId)`).
 */
export function buildInjuryContext(injuries: Injury[], today: string): string {
  const active = activeInjuries(injuries).slice(0, MAX_PROMPT_INJURIES).map(i => ({
    ...i,
    muscleName: i.muscleName.slice(0, MAX_INJURY_MUSCLE_CHARS),
    notes: i.notes ? i.notes.slice(0, MAX_INJURY_NOTE_CHARS) : null,
  }))
  if (active.length === 0) return ''
  return `## Logged injuries (still active)
The user has logged these. The workout screen already works around them, so keep your answers
consistent with that and do not contradict it. State only what is logged here; do not diagnose.
${formatInjuryContext(active, today)}
${USER_TEXT_NOTE}`
}
