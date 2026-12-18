// The input to the rep check: a track of pose landmarks sampled from one recorded clip.
//
// Names are exactly the 33 MediaPipe Pose Landmarker gives (snake_case of its index names), and
// coordinates are MediaPipe's normalised image coordinates: x and y in 0..1 from the top-left, so
// y grows DOWNWARD. `visibility` is the model's 0..1 likelihood that the point is in frame and not
// hidden. Nothing here knows about video, a camera or the phone: the native module hands over
// numbers, never frames (docs/superpowers/plans/2026-08-26-camera-form-capture.md, section 12).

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
] as const

export type LandmarkName = (typeof LANDMARK_NAMES)[number]

export interface Landmark {
  /** Normalised 0..1, left to right. */
  x: number
  /** Normalised 0..1, top to bottom (so "up" in the picture is a SMALLER y). */
  y: number
  /** 0..1, how sure the model is that the point is visible. */
  visibility: number
}

export interface LandmarkFrame {
  /** Milliseconds from the start of the clip. Time comes from the track, never from a clock. */
  tMs: number
  points: Record<LandmarkName, Landmark>
}

/** One clip's frames, oldest first. Irregular spacing is fine; the analysis reads `tMs`. */
export type LandmarkTrack = readonly LandmarkFrame[]

/** Size of the picture the normalised coordinates were taken from. Angles and distances need it:
 *  a 90 degree corner in a 16:9 picture is not 90 degrees in normalised space. */
export interface FrameSize {
  widthPx: number
  heightPx: number
}

/** A length the caller measured in the picture, for example a 45 cm plate seen face-on. */
export interface KnownLength {
  lengthPx: number
  lengthM: number
}

/** A standard competition plate. The caller still has to measure it in pixels. */
export const STANDARD_PLATE_DIAMETER_M = 0.45

export interface PixelPoint {
  x: number
  y: number
}

export function pointPx(p: Landmark, size: FrameSize): PixelPoint {
  return { x: p.x * size.widthPx, y: p.y * size.heightPx }
}

/** True when the landmark has finite coordinates and the model is sure enough of it. */
export function isVisible(p: Landmark | undefined, minVisibility: number): p is Landmark {
  return (
    p != null &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Number.isFinite(p.visibility) &&
    p.visibility >= minVisibility
  )
}

/** A track sorted by time with unusable timestamps and repeats dropped. Returns a copy; the
 *  input is never changed. Rep detection reads the track through this. */
export function cleanTrack(track: LandmarkTrack): LandmarkFrame[] {
  const out: LandmarkFrame[] = []
  const sorted = track.filter(f => Number.isFinite(f.tMs)).slice().sort((a, b) => a.tMs - b.tMs)
  for (const f of sorted) {
    if (out.length > 0 && out[out.length - 1].tMs === f.tMs) continue
    out.push(f)
  }
  return out
}
