import {
  DEFAULT_FPS,
  LANDMARK_NAMES,
  MAX_CLIP_SECONDS,
  type AnalyseClip,
  type AnalyseOptions,
  type ClipAnalysis,
  type PoseClipErrorCode,
  type PoseLandmarkerNative,
} from './types.ts';

/** A failure with a code a screen can match and a message a person can read. Never a raw native error. */
export class PoseClipError extends Error {
  readonly code: PoseClipErrorCode;
  constructor(code: PoseClipErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'PoseClipError';
    this.code = code;
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

const NATIVE_CODES: Record<string, { code: PoseClipErrorCode; message: string }> = {
  ERR_POSE_UNSUPPORTED_URI: { code: 'unsupported_source', message: 'Pick a video that is stored on this phone.' },
  ERR_POSE_TOO_LONG: { code: 'too_long', message: `Pick a clip of ${MAX_CLIP_SECONDS} seconds or less.` },
  ERR_POSE_UNREADABLE: { code: 'unreadable', message: 'That video could not be read.' },
  ERR_POSE_CANCELLED: { code: 'cancelled', message: 'Analysis was cancelled.' },
  ERR_POSE_BUSY: { code: 'busy', message: 'A clip is already being analysed.' },
  ERR_POSE_MODEL: { code: 'model', message: 'The pose model could not be loaded.' },
};

let jobCounter = 0;
function nextJobId(): string {
  jobCounter += 1;
  return `clip-${jobCounter}`;
}

/**
 * Analyse one recorded clip on the phone: frames are read, scored and dropped natively, and only
 * a landmark track comes back. Never sends anything anywhere. Rejects only with `PoseClipError`.
 */
export async function analyseClip(
  native: PoseLandmarkerNative | null,
  uri: string,
  options: AnalyseOptions = {},
): Promise<ClipAnalysis> {
  if (!native || !native.isAvailable()) {
    throw new PoseClipError('unavailable', 'This app build cannot analyse a video. Update the app.');
  }
  if (typeof uri !== 'string' || uri.trim() === '') {
    throw new PoseClipError('unsupported_source', 'Pick a video that is stored on this phone.');
  }
  const { signal } = options;
  if (signal?.aborted) throw new PoseClipError('cancelled', NATIVE_CODES.ERR_POSE_CANCELLED.message);

  const fps = typeof options.fps === 'number' && Number.isFinite(options.fps) && options.fps > 0 ? options.fps : DEFAULT_FPS;
  const jobId = nextJobId();
  const onAbort = () => {
    try {
      native.cancelClip(jobId);
    } catch {
      // Cancelling is best effort: the analysis still ends at its own pace.
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  let raw: unknown;
  try {
    raw = await native.analyseClip(uri, fps, jobId);
  } catch (error) {
    throw toPoseClipError(error);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  // A cancel that arrived as the last frame finished still counts as a cancel.
  if (signal?.aborted) throw new PoseClipError('cancelled', NATIVE_CODES.ERR_POSE_CANCELLED.message);
  return checkResult(raw);
}

/** `analyseClip` with the native module bound, for screens. */
export function bindAnalyseClip(native: PoseLandmarkerNative | null): AnalyseClip {
  return (uri, options) => analyseClip(native, uri, options);
}

export function toPoseClipError(error: unknown): PoseClipError {
  if (error instanceof PoseClipError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  const known = typeof code === 'string' ? NATIVE_CODES[code] : undefined;
  if (known) return new PoseClipError(known.code, known.message, { cause: error });
  return new PoseClipError('failed', 'The clip could not be analysed.', { cause: error });
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * The native result is checked, not trusted: a track that breaks the shape the rep check reads
 * (33 named points per frame, times that only go forward) is refused rather than analysed.
 */
export function checkResult(raw: unknown): ClipAnalysis {
  const bad = (why: string): never => {
    throw new PoseClipError('bad_result', 'The pose result could not be read.', { cause: new Error(why) });
  };
  if (raw == null || typeof raw !== 'object') return bad('not an object');
  const r = raw as Record<string, unknown>;
  const size = r.frameSize as Record<string, unknown> | undefined;
  if (!size || !isNumber(size.widthPx) || !isNumber(size.heightPx) || size.widthPx < 0 || size.heightPx < 0) {
    return bad('frameSize');
  }
  if (!isNumber(r.durationMs) || !isNumber(r.requestedFps) || !isNumber(r.framesRead) || !isNumber(r.framesWithPose)) {
    return bad('counts');
  }
  if (!Array.isArray(r.track)) return bad('track');
  let last = -Infinity;
  for (const frame of r.track as unknown[]) {
    const f = frame as { tMs?: unknown; points?: Record<string, Record<string, unknown>> } | null;
    if (!f || !isNumber(f.tMs) || f.tMs <= last || !f.points) return bad('frame time');
    last = f.tMs;
    for (const name of LANDMARK_NAMES) {
      const p = f.points[name];
      if (!p || !isNumber(p.x) || !isNumber(p.y) || !isNumber(p.visibility)) return bad(`point ${name}`);
    }
  }
  if (r.framesWithPose !== (r.track as unknown[]).length) return bad('framesWithPose');
  return raw as ClipAnalysis;
}
