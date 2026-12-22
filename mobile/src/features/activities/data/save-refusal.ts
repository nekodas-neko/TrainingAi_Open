import { z } from 'zod';
import { formatDistanceKm, formatMinutes } from '@trainingai/shared/format/units';
import {
  MAX_ACTIVITY_DISTANCE_KM,
  maxPlausibleDistanceKm,
} from '@trainingai/shared/validation/plausibility';

/** Why a save was refused, split by where the person can fix it. */
export type SaveRefusal = {
  /** A sentence for the distance field, when the distance is what the save rejected. */
  distance: string | null;
  /** Anything else the save rejected: shown in the header status as before. */
  other: string | null;
};

/** The recorded length the save sends: tenths of a minute, as `sessionPayload` rounds it. */
export function savedDurationMin(activeMs: number): number {
  return Math.round(activeMs / 6000) / 10;
}

/**
 * Turns a refused activity save into sentences. The distance limit comes from the same rule the
 * save validates with (`maxPlausibleDistanceKm`), not a copy of it.
 */
export function saveRefusal(cause: unknown, durationMin: number, fallback: string): SaveRefusal {
  if (!(cause instanceof z.ZodError)) {
    return { distance: null, other: cause instanceof Error ? cause.message : fallback };
  }
  const issues = cause.issues;
  const onDistance = issues.find((issue) => issue.path[0] === 'distanceKm');
  const tooFast = issues.some((issue) => /distance implies/.test(issue.message));
  const rest = issues.some((issue) => issue.path[0] !== 'distanceKm' && !/distance implies/.test(issue.message));
  const other = rest ? 'Check the title and notes, then save again.' : null;
  if (tooFast || onDistance?.code === 'too_big') {
    const limit = durationMin > 0 ? maxPlausibleDistanceKm(durationMin) : MAX_ACTIVITY_DISTANCE_KM;
    const limitKm = formatDistanceKm(Math.min(limit, MAX_ACTIVITY_DISTANCE_KM));
    return {
      distance: durationMin > 0
        ? `That distance does not fit the recorded time of ${formatMinutes(durationMin)}. The longest distance that fits is ${limitKm}.`
        : `That distance is too long. The longest distance that can be saved is ${limitKm}.`,
      other,
    };
  }
  if (onDistance) {
    return {
      distance:
        onDistance.code === 'invalid_type'
          ? 'Enter the distance as a number of km, like 5.2.'
          : 'The distance must be more than 0 km. Clear the field to save the estimate.',
      other,
    };
  }
  return { distance: null, other: other ?? fallback };
}
