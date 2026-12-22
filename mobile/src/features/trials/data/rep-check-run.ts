import { analyseRepClip, type RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { bindAnalyseClip, PoseClipError } from '../../../integrations/pose-landmarker/clip';
import { poseLandmarker } from '../../../integrations/pose-landmarker/platform';
import type { AnalyseClip, ClipAnalysis } from '../../../integrations/pose-landmarker/types';

/**
 * Reading one picked clip on the phone (#4893). The pose wrapper reads the frames natively and hands back numbers
 * only; nothing here keeps a frame, writes a file or sends anything.
 */

export const READING_TITLE = 'Reading the clip';
export const READING_NOTE = 'On this phone only. Keep the app open; it takes about as long as the clip.';
export const STOP_LABEL = 'Stop';
export const READ_FAILED_LINE = 'The clip could not be read.';

/** The clip's frames read to the end, or rejected with a `PoseClipError`. Cancels when `signal` aborts. */
export function readClip(uri: string, signal: AbortSignal, analyse: AnalyseClip = bindAnalyseClip(poseLandmarker)): Promise<ClipAnalysis> {
  return analyse(uri, { signal });
}

/** What reading one clip found. Held in memory for this visit; nothing here is saved or sent. */
export type RepCheckOutcome = {
  /** Reps counted, readable or not. */
  reps: number;
  /** False when no body was found in any frame: a different problem from a body doing no clear reps. */
  bodyFound: boolean;
  result: RepCheckResult;
  /** The clip's length as the reader measured it. */
  clipMs: number;
};

/**
 * The wrapper's track, read through the rep maths with the lift's own equipment (#4893). The shape is the generic up
 * and down: nothing on the exercise says which movement it is, so the result step will ask (the step 3 finding on
 * #4893). The picture's size comes from the clip, never a guess.
 */
export async function runRepCheck(
  uri: string,
  lift: { equipment: readonly string[] },
  signal: AbortSignal,
  analyse?: AnalyseClip,
): Promise<RepCheckOutcome> {
  const analysis = await readClip(uri, signal, analyse);
  const result = analyseRepClip(analysis.track, { frame: analysis.frameSize, equipment: lift.equipment, shape: 'up_down' });
  return { reps: result.reps.length, bodyFound: analysis.framesWithPose > 0, result, clipMs: analysis.durationMs };
}

/** True when the person stopped it: that is a choice, not a failure, and gets no error line. */
export const wasStopped = (error: unknown): boolean => error instanceof PoseClipError && error.code === 'cancelled';

/** True when the reader refused the clip as longer than the limit: retrying the same clip cannot work. */
export const isTooLong = (error: unknown): boolean => error instanceof PoseClipError && error.code === 'too_long';

/**
 * What a person reads when reading failed. A `PoseClipError` carries a plain sentence of its own; anything else
 * (a bug, a native crash) gets the general line, never its raw text or code.
 */
export function readErrorLine(error: unknown): string {
  return error instanceof PoseClipError ? error.message : READ_FAILED_LINE;
}
