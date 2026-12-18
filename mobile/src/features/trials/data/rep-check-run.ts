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

/** True when the person stopped it: that is a choice, not a failure, and gets no error line. */
export const wasStopped = (error: unknown): boolean => error instanceof PoseClipError && error.code === 'cancelled';

/**
 * What a person reads when reading failed. A `PoseClipError` carries a plain sentence of its own; anything else
 * (a bug, a native crash) gets the general line, never its raw text or code.
 */
export function readErrorLine(error: unknown): string {
  return error instanceof PoseClipError ? error.message : READ_FAILED_LINE;
}
