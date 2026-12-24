// Whether a deload the lifter asked for (or the plan prescribed) is on screen yet (#4104 review).
// The header, the Start label and the type a workout records all follow this, never the tap: until
// the deload's own rows have loaded and are deloaded, the card is still the full plan.

import { normalizeMuscle } from '@trainingai/shared/muscles';

export type DeloadChoiceInput = {
  /** The lifter asked for it, or the plan prescribed it and it was adopted. */
  requested: boolean;
  /** The plan prescribes a deload today: its rows already arrive deloaded on the full read. */
  prescribedDeload: boolean;
  /** The rows of the deload read (`aiDeload=1`), once it has arrived. */
  deloadRows: readonly { deloaded: boolean }[] | undefined;
  /** The rows of the full read. */
  fullRows: readonly { deloaded: boolean }[] | undefined;
  /** The deload read's state. */
  read: { connected: boolean; loading: boolean; refreshing: boolean; error: string | null };
};

export type DeloadChoice = {
  /** Draw the deload: header, Start deload, its rows. */
  ready: boolean;
  /** idle: nothing asked or ready. loading: asked, not here yet. failed: asked, will not arrive. */
  status: 'idle' | 'loading' | 'failed';
};

export const DELOAD_FAILED = 'Could not load the deload. You are on the full plan.';

export function deloadChoice(input: DeloadChoiceInput): DeloadChoice {
  if (!input.requested) {
    return { ready: false, status: 'idle' };
  }
  const rows = input.deloadRows ?? (input.prescribedDeload ? input.fullRows : undefined);
  if (rows?.some((row) => row.deloaded)) {
    return { ready: true, status: 'idle' };
  }
  const { connected, loading, refreshing, error } = input.read;
  return {
    ready: false,
    status: connected && (loading || refreshing) && !error ? 'loading' : 'failed',
  };
}

/** Home's "Lighter session" or "Full session" for today (#5090), with what it must not undo. */
export type HomeBreakAnswer = {
  choice?: 'lighter' | 'full';
  /** Today's check-in says sick. */
  sick: boolean;
  /** Muscles sore in today's check-in or injured, normalised. */
  protectedMuscles: readonly string[];
};

/** A deload note that names sickness, soreness or an injury: the rows carry the reason nowhere else. */
const PROTECTIVE_NOTE = /unwell|illness|sore|injur/i;

type EasedRow = {
  id: string;
  deloaded: boolean;
  deloadNote?: string | null;
  muscles: readonly string[];
  mainMuscles?: readonly string[];
  secondaryMuscles?: readonly string[];
};

/**
 * What "Full session" does to a whole-session deload that is waiting: whether it is turned off, and
 * which lifts go back to their full numbers. A deload made wholly for sickness, soreness or an injury
 * stays; in any other, a lift eased for one of those stays eased.
 */
export function homeFullSession(
  waiting: boolean,
  rows: readonly EasedRow[],
  planned: readonly { sessionExerciseId: string; deloaded?: boolean; deloadNote?: string }[],
  protectedMuscles: readonly string[],
): { turnOff: boolean; restore: string[] } {
  if (!waiting) return { turnOff: false, restore: [] };
  const notes = new Map(planned.map((row) => [row.sessionExerciseId, row.deloadNote]));
  const protects = (note: string | null | undefined) => PROTECTIVE_NOTE.test(note ?? '');
  const eased = rows.filter((row) => row.deloaded);
  const restore = eased.filter(
    (row) =>
      !protects(row.deloadNote ?? notes.get(row.id)) &&
      ![...row.muscles, ...(row.mainMuscles ?? []), ...(row.secondaryMuscles ?? [])].some((muscle) =>
        protectedMuscles.includes(normalizeMuscle(muscle)),
      ),
  );
  const plannedEased = planned.filter((row) => row.deloaded);
  const allProtected = eased.length
    ? restore.length === 0
    : plannedEased.length > 0 && plannedEased.every((row) => protects(row.deloadNote));
  return { turnOff: !allProtected, restore: allProtected ? [] : restore.map((row) => row.id) };
}
