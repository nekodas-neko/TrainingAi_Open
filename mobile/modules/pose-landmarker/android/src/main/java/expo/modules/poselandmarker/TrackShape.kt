package expo.modules.poselandmarker

// The shape handed to JavaScript: one frame of the landmark track defined in
// packages/shared/src/workout/rep-check/landmarks.ts (`{ tMs, points: Record<name, {x, y, visibility}> }`).
// Pure and Android-free: the module copies MediaPipe's landmarks into RawLandmark first.

data class RawLandmark(val x: Float, val y: Float, val visibility: Float)

object TrackShape {
  /** MediaPipe's 33 pose landmarks in index order, named as the shared types name them. */
  val LANDMARK_NAMES: List<String> = listOf(
    "nose",
    "left_eye_inner",
    "left_eye",
    "left_eye_outer",
    "right_eye_inner",
    "right_eye",
    "right_eye_outer",
    "left_ear",
    "right_ear",
    "mouth_left",
    "mouth_right",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_pinky",
    "right_pinky",
    "left_index",
    "right_index",
    "left_thumb",
    "right_thumb",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
    "left_heel",
    "right_heel",
    "left_foot_index",
    "right_foot_index",
  )

  /**
   * One track frame, or null unless the model gave exactly 33 points. A point with a number that
   * is not finite becomes (0, 0) with visibility 0, which the analysis reads as "not in frame";
   * visibility is held to 0..1. Coordinates are left as the model gave them: a point just outside
   * the picture can be slightly below 0 or above 1.
   */
  fun frame(tMs: Long, points: List<RawLandmark>): Map<String, Any>? {
    if (points.size != LANDMARK_NAMES.size) return null
    val byName = LinkedHashMap<String, Any>(LANDMARK_NAMES.size * 2)
    for (i in LANDMARK_NAMES.indices) {
      val p = points[i]
      val finite = p.x.isFinite() && p.y.isFinite() && p.visibility.isFinite()
      byName[LANDMARK_NAMES[i]] = if (finite) {
        mapOf("x" to p.x.toDouble(), "y" to p.y.toDouble(), "visibility" to p.visibility.coerceIn(0f, 1f).toDouble())
      } else {
        mapOf("x" to 0.0, "y" to 0.0, "visibility" to 0.0)
      }
    }
    return mapOf("tMs" to tMs.toDouble(), "points" to byName)
  }
}
