import { DEFAULT_FPS, LANDMARK_NAMES, type ClipAnalysis, type LandmarkFrame, type LandmarkName, type PoseLandmarkerNative } from './types.ts';

// A stand-in for the native module, so a screen that uses it can be tested off the phone. It makes
// up its own numbers: no video, no model, no file.

/** A made-up frame: every point at the same place, with the given visibility. */
export function fakeFrame(tMs: number, visibility = 0.95, at = { x: 0.5, y: 0.5 }): LandmarkFrame {
  const points = {} as LandmarkFrame['points'];
  for (const name of LANDMARK_NAMES) points[name as LandmarkName] = { x: at.x, y: at.y, visibility };
  return { tMs, points };
}

/** A made-up analysis: `frames` frames spread over `durationMs`. */
export function fakeAnalysis(overrides: Partial<ClipAnalysis> = {}, frames = 10, durationMs = 1000): ClipAnalysis {
  const track = Array.from({ length: frames }, (_, i) => fakeFrame(Math.round((i * durationMs) / frames)));
  return {
    track,
    frameSize: { widthPx: 1080, heightPx: 1920 },
    durationMs,
    requestedFps: DEFAULT_FPS,
    framesRead: frames,
    framesWithPose: track.length,
    ...overrides,
  };
}

export type FakePoseLandmarker = PoseLandmarkerNative & {
  /** Every analyseClip call, in order. */
  calls: { uri: string; fps: number; jobId: string }[];
  /** Every cancelClip call, in order. */
  cancelled: string[];
};

/**
 * The fake resolves with `result` (a value, or a function of the call), or rejects with `reject`
 * in the way the native module does: an object with an `ERR_POSE_*` code. With `hold`, it waits
 * until `release()` is called, so a test can cancel mid-way.
 */
export function createFakePoseLandmarker(
  options: {
    available?: boolean;
    result?: unknown | ((uri: string, fps: number) => unknown);
    reject?: { code: string; message?: string };
    hold?: boolean;
  } = {},
): FakePoseLandmarker & { release(): void } {
  const calls: FakePoseLandmarker['calls'] = [];
  const cancelled: string[] = [];
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    calls,
    cancelled,
    release: () => release(),
    isAvailable: () => options.available ?? true,
    cancelClip: (jobId) => {
      cancelled.push(jobId);
    },
    analyseClip: async (uri, fps, jobId) => {
      calls.push({ uri, fps, jobId });
      if (options.hold) await held;
      if (options.reject) throw Object.assign(new Error(options.reject.message ?? 'native failure'), { code: options.reject.code });
      const r = options.result;
      return typeof r === 'function' ? (r as (u: string, f: number) => unknown)(uri, fps) : (r ?? fakeAnalysis());
    },
  };
}
