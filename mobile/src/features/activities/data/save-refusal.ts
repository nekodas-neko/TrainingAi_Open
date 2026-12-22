import { z } from 'zod';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import {
  MAX_ACTIVITY_DISTANCE_KM,
  MAX_ACTIVITY_DURATION_MIN,
  maxPlausibleDistanceKm,
} from '@trainingai/shared/validation/plausibility';

/** Why a save was refused, split by where the person can fix it. */
export type SaveRefusal = {
  /** A sentence for the distance field, when the distance is what the save rejected. */
  distance: string | null;
  /** A sentence for a duration field. A screen without one shows it in the header. */
  duration: string | null;
  /** Anything else the save rejected: shown in the header status as before. */
  other: string | null;
};

/** The recorded length the save sends: tenths of a minute, as `sessionPayload` rounds it. */
export function savedDurationMin(activeMs: number): number {
  return Math.round(activeMs / 6000) / 10;
}

/**
 * The longest distance to show for this time: the save's own limit rounded down to one decimal, so
 * typing the figure shown is always accepted.
 */
export function shownLimitKm(durationMin: number): number {
  const limit = Math.min(maxPlausibleDistanceKm(durationMin), MAX_ACTIVITY_DISTANCE_KM);
  const tenths = Math.floor(limit * 10);
  return (tenths / 10 > limit ? tenths - 1 : tenths) / 10;
}

function tooFarSentence(durationMin: number): string {
  if (!(durationMin > 0)) return 'There is no recorded time to check the distance against.';
  const limit = shownLimitKm(durationMin);
  if (limit === 0) return 'The recorded time is too short to fit a distance.';
  // The time keeps its decimals, so it agrees with the limit: 20.4 min goes with 40.8 km, not 20.
  const minutes = Math.round(durationMin * 100) / 100;
  return `That distance does not fit the recorded time of ${minutes} min. The longest distance that fits is ${formatDistanceKm(limit)}.`;
}

function durationSentence(code: string): string {
  if (code === 'too_big') return `The duration cannot be more than ${MAX_ACTIVITY_DURATION_MIN} min (24 hours).`;
  if (code === 'too_small') return 'The duration cannot be less than 0 min.';
  return 'Enter the duration as a number of minutes, like 30.';
}

/** Names what was refused, never a field the person has no reason to change. */
function otherSentence(issue: z.core.$ZodIssue): string {
  // The cross-field rules carry no path, only their message.
  const about = `${String(issue.path[0] ?? '')} ${issue.message}`;
  if (/\bcalories/i.test(about)) return 'The recorded calories look wrong for this time.';
  if (/\bsteps\b/i.test(about)) return 'The recorded steps look wrong for this time.';
  if (/\b(avgHr|maxHr)\b/.test(about)) return 'The recorded heart rate looks wrong.';
  if (issue.path[0] === 'title') return 'Check the title, then save again.';
  if (issue.path[0] === 'notes') return 'Check the notes, then save again.';
  return 'This activity has a value that cannot be saved.';
}

/** Turns a refused activity save into sentences. */
export function saveRefusal(cause: unknown, durationMin: number, fallback: string): SaveRefusal {
  if (!(cause instanceof z.ZodError)) {
    return { distance: null, duration: null, other: cause instanceof Error ? cause.message : fallback };
  }
  const isDistance = (issue: z.core.$ZodIssue) =>
    issue.path[0] === 'distanceKm' || /distance implies/.test(issue.message);
  const onDistance = cause.issues.find(isDistance);
  const onDuration = cause.issues.find((issue) => issue.path[0] === 'durationMin');
  const rest = cause.issues.find((issue) => !isDistance(issue) && issue.path[0] !== 'durationMin');
  const duration = onDuration ? durationSentence(onDuration.code) : null;
  const other = rest ? otherSentence(rest) : null;
  let distance: string | null = null;
  // `custom` is the speed rule, which needs both figures; `too_big` is the single-field ceiling.
  if (onDistance?.code === 'too_big' && !(durationMin > 0)) {
    // No time to compare against, so the single-field ceiling is the only limit that applies.
    distance = `The distance cannot be more than ${formatDistanceKm(MAX_ACTIVITY_DISTANCE_KM)}.`;
  } else if (onDistance?.code === 'custom' || onDistance?.code === 'too_big') {
    distance = tooFarSentence(durationMin);
  } else if (onDistance) {
    distance = onDistance.code === 'invalid_type'
      ? 'Enter the distance as a number of km, like 5.2.'
      : 'The distance must be more than 0 km. Clear the field to save the estimate.';
  }
  return { distance, duration, other: other ?? (distance || duration ? null : fallback) };
}
