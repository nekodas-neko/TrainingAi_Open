import { MAX_CLIP_SECONDS } from '../../../integrations/pose-landmarker/types';
import { plannedExerciseId, type TonightSession } from './tonight-lifts';

/**
 * The Rep check Trial's words and small decisions (#4893). Everything a person reads on the first two screens
 * is here, so the tests and the screen use the same lines.
 */

export const REP_CHECK_SUBTITLE = 'Trial · workouts · stays on this phone';
export const REP_CHECK_INTRO =
  'Film one set side-on, then pick the clip here. The phone counts your reps and sets each one beside your best rep in the clip.';
export const TIPS_TITLE = 'For the best reading';
export const TIPS = [
  { icon: 'play', text: 'Side-on, phone still, your whole body in the picture' },
  { icon: 'target', text: 'A 45 cm plate seen face-on lets it show bar speed in m/s' },
  { icon: 'clock', text: `One set, up to ${MAX_CLIP_SECONDS} seconds` },
] as const;
/**
 * Says only what holds today: this step keeps nothing. The owner's mockup line ("Only the numbers are kept,
 * for 14 days.") returns with the result screen (#4906), once the numbers are actually saved.
 */
export const PRIVACY_NOTE = 'The video never leaves this phone and is not saved. Nothing is kept yet.';
/** What stands where the result will be, until the owner picks its layout (#4906). */
export const RESULT_WAITING = 'The result screen is waiting for a choice (#4906).';
export const NO_BODY_LINE = 'No body was found in the clip. Film side-on with your whole body in the picture.';
export const NO_REPS_LINE = 'No clear reps were found in the clip.';
export const PICK_LABEL = 'Pick a clip';
export const LIFT_LABEL = 'Which lift';

/** The native reader allows 500 ms past the limit for containers that round up (FrameStepper.isTooLong). */
export const MAX_CLIP_MS = MAX_CLIP_SECONDS * 1000 + 500;

const PICK_SHORTER = `Pick a clip of ${MAX_CLIP_SECONDS} seconds or less.`;

/** The line for a clip over the limit, or null when it is within it (or its length is not known yet). */
export function clipTooLongLine(durationMs: number | null): string | null {
  if (durationMs === null || durationMs <= MAX_CLIP_MS) return null;
  return `That clip is ${Math.round(durationMs / 1000)} seconds long. ${PICK_SHORTER}`;
}

/** The same line once the reader has refused a clip as too long: with its length when known, without a figure when not. */
export function clipRefusedLine(durationMs: number | null): string {
  if (durationMs === null) return `That clip is longer than ${MAX_CLIP_SECONDS} seconds. ${PICK_SHORTER}`;
  return `That clip is ${Math.round(durationMs / 1000)} seconds long. ${PICK_SHORTER}`;
}

/** "14 s" for a length in milliseconds, rounded to the nearest second, never below 1. */
export function clipSeconds(durationMs: number): string {
  return `${Math.max(1, Math.round(durationMs / 1000))} s`;
}

export type LiftChoice = {
  /** The library id, or 'other' for a lift that is not in the person's list. */
  id: string;
  name: string;
  equipment: readonly string[];
  /** True for an exercise of today's session. */
  today: boolean;
};

export const OTHER_LIFT: LiftChoice = { id: 'other', name: 'Another lift', equipment: [], today: false };
export const TODAY_SUBTITLE = 'From today’s session';

type Library = readonly { id: string; name: string; equipment?: readonly string[] | undefined; mergedInto?: string | null | undefined }[];
type OwnRecord = { exerciseId?: string | null | undefined; exerciseName: string; achievedAt: string };

/**
 * The lifts to choose from: today's session first, then the other exercises the person has records on, most recent
 * first, then "Another lift". Identity is the library id: an exercise with no library entry is not offered (its name
 * is no identity), and a lift that is in both lists shows once, in the first. Equipment comes from the library entry
 * and decides how the clip is read; it is never guessed from a name.
 */
export function liftChoices(
  tonight: TonightSession | null | undefined,
  library: Library,
  records: readonly OwnRecord[],
): LiftChoice[] {
  const live = library.filter((entry) => !entry.mergedInto);
  const choices: LiftChoice[] = [];
  const seen = new Set<string>();
  const add = (id: string, fallbackName: string, today: boolean) => {
    const entry = live.find((candidate) => candidate.id === id);
    if (!entry || seen.has(id)) return;
    seen.add(id);
    choices.push({ id, name: entry.name || fallbackName, equipment: entry.equipment ?? [], today });
  };
  const session = tonight && !tonight.isRestDay ? tonight.session : null;
  for (const planned of session?.exercises ?? []) {
    const id = plannedExerciseId(planned.exerciseName, live);
    if (id) add(id, planned.exerciseName, true);
  }
  const recent = [...records].sort((a, b) => (a.achievedAt < b.achievedAt ? 1 : a.achievedAt > b.achievedAt ? -1 : 0));
  for (const record of recent) if (record.exerciseId) add(record.exerciseId, record.exerciseName, false);
  choices.push(OTHER_LIFT);
  return choices;
}
