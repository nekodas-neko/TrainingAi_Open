import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { shiftDateStr } from "@trainingai/shared/date-utils";
import { mround, displayOneRm, isBodyweightType, bodyweightRepMax } from '@trainingai/shared/1rm'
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

// Precomputed per-exercise est-1RM + target working weight. The model quotes
// these; it must never run Epley/Brzycki itself (it gets them wrong).
//
// Bodyweight exercises are emitted as a REP MAX, never kilograms: their stored estimate is
// BW_REF-relative and is not a weight anyone lifted (finding Q-19). Because the system prompt tells
// the model to quote these verbatim, a kg figure here reaches the user as a claim that their
// Pull-Up 1RM is 118 kg — the exact misreading Q-12 removed from the UI.
export function build1RmTargets(
  sessions: WorkoutSession[],
  exerciseTypeByName?: Map<string, string>,
): string {
  const latest = new Map<string, { orm: number; date: Date }>()
  for (const ws of sessions) {
    for (const el of ws.exercises) {
      if (el.estimated1rm == null || el.estimated1rm <= 0) continue
      const cur = latest.get(el.exerciseName)
      if (!cur || ws.startedAt > cur.date) latest.set(el.exerciseName, { orm: el.estimated1rm, date: ws.startedAt })
    }
  }
  if (latest.size === 0) return '## Estimated 1RMs\n(no 1RM estimates yet)'
  const lines = ['## Estimated 1RMs & target working weights (precomputed — quote, never recompute)']
  for (const [name, { orm }] of [...latest.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (isBodyweightType(exerciseTypeByName?.get(name))) {
      // BF-164 — and this line was wrong in a way swapping the inverse does NOT fix, so the fix is
      // the arithmetic rather than the helper.
      //
      // It read `repMaxFromOneRm(orm * 0.8)`: take 80% of the estimate and ask what rep count that
      // is. That is a WEIGHTED-lift idea — 80% of a 1RM is a real working weight — and a bodyweight
      // `estimated1rm` is not a weight at all. It is a BW_REF-relative index that starts at 101.75
      // for a single rep, so scaling it by 0.8 lands BELOW the bottom of the scale for every
      // bodyweight exercise there is. Measured on the owner's Hanging Leg Raise: a stored 128
      // (eleven reps) produced **"target working set 1 reps"**, and it would have for any value.
      // Both inverses return 1 there, which is why this needed judging rather than swapping.
      //
      // The percentage applies to REPS, which is how the app already answers this question for
      // bodyweight everywhere else — `rescaleBodyweightReps` sets `reps = floor(pct/100 × repMax)`.
      // Same convention, one place: 80% of an 11 RM is 8 reps.
      const repMax = bodyweightRepMax({ oneRm: orm }) ?? 0
      const target = Math.max(1, Math.floor(repMax * 0.8))
      lines.push(
        `${name}: ${displayOneRm(orm, 'bodyweight').text} (bodyweight — measured in reps, NOT kilograms; ` +
        `target working set ${target} reps)`,
      )
    } else {
      lines.push(`${name}: est 1RM ${mround(orm, 0.25)}kg → target working weight ${mround(orm * 0.8, 0.25)}kg`)
    }
  }
  return lines.join('\n')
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
