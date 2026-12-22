// The track the rep check reads, as the native pose module returns it. These mirror
// packages/shared/src/workout/rep-check/landmarks.ts (step 3, #4897): the same 33 names, the same
// normalised coordinates (y grows downward), the same `{ tMs, points }` frame. Once that merges,
// tests/pose-landmarker-types.test.ts fails on any drift, and these can import it instead.

export const LANDMARK_NAMES = [
  'nose',
  'left_eye_inner',
  'left_eye',
  'left_eye_outer',
  'right_eye_inner',
  'right_eye',
  'right_eye_outer',
  'left_ear',
  'right_ear',
  'mouth_left',
  'mouth_right',
  'left_shoulder',
  'right_shoulder',
  'left_elbow',
  'right_elbow',
  'left_wrist',
  'right_wrist',
  'left_pinky',
  'right_pinky',
  'left_index',
  'right_index',
  'left_thumb',
  'right_thumb',
  'left_hip',
  'right_hip',
  'left_knee',
  'right_knee',
  'left_ankle',
  'right_ankle',
  'left_heel',
  'right_heel',
  'left_foot_index',
  'right_foot_index',
] as const;

export type LandmarkName = (typeof LANDMARK_NAMES)[number];

export type Landmark = { x: number; y: number; visibility: number };

export type LandmarkFrame = { tMs: number; points: Record<LandmarkName, Landmark> };

export type LandmarkTrack = readonly LandmarkFrame[];

export type FrameSize = { widthPx: number; heightPx: number };

/** What analysing one clip gives back. Numbers only: no frame ever reaches JavaScript. */
export type ClipAnalysis = {
  /** Frames where a body was found, oldest first, in the shape the rep check reads. */
  track: LandmarkTrack;
  /** The upright picture's size in pixels, which the rep check needs for angles. */
  frameSize: FrameSize;
  durationMs: number;
  /** The rate asked for after the module held it inside 1..30. */
  requestedFps: number;
  /** Frames decoded from the clip. */
  framesRead: number;
  /** Frames that had a body in them (the length of `track`). */
  framesWithPose: number;
};

export type AnalyseOptions = {
  /** Frames per second to read. Held inside 1..30; 15 when omitted. */
  fps?: number;
  /** Aborting stops the analysis at its next frame and rejects with `cancelled`. */
  signal?: AbortSignal;
};

/** What the native module exposes. Absent on iOS and on builds made before the module existed. */
export type PoseLandmarkerNative = {
  isAvailable(): boolean;
  analyseClip(uri: string, fps: number, jobId: string): Promise<unknown>;
  cancelClip(jobId: string): void;
};

/** What a screen can be told, in words a person can read. */
export type PoseClipErrorCode =
  | 'unavailable'
  | 'unsupported_source'
  | 'too_long'
  | 'unreadable'
  | 'cancelled'
  | 'busy'
  | 'model'
  | 'bad_result'
  | 'failed';

export const MAX_CLIP_SECONDS = 30;
export const DEFAULT_FPS = 15;

/** The function later screens call. A test double has the same shape. */
export type AnalyseClip = (uri: string, options?: AnalyseOptions) => Promise<ClipAnalysis>;
