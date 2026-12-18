package expo.modules.poselandmarker

// When to read frames from a clip. Pure and Android-free so it runs as a JVM unit test.

object FrameStepper {
  /** A longer clip is refused before any frame is read. */
  const val MAX_CLIP_MS = 30_000L

  /** A phone's "30 second" recording often reports a few tens of ms over (about 30,033), so the
   *  refusal starts half a second past the limit. */
  const val CLIP_SLACK_MS = 500L

  fun isTooLong(durationMs: Long): Boolean = durationMs > MAX_CLIP_MS + CLIP_SLACK_MS
  const val MIN_FPS = 1.0
  const val MAX_FPS = 30.0
  const val DEFAULT_FPS = 15.0

  /** NaN, infinite or zero falls back to the default; anything else is held inside 1..30. */
  fun clampFps(fps: Double): Double {
    if (fps.isNaN() || fps.isInfinite() || fps <= 0.0) return DEFAULT_FPS
    return fps.coerceIn(MIN_FPS, MAX_FPS)
  }

  /**
   * The container times to read, in milliseconds from the start of the clip: 0, one step, two
   * steps, and so on, every one strictly before the clip's end. The step is 1000 / fps, so the
   * times are strictly increasing (fps is held at 30 or below), which the landmarker's video mode
   * requires of its timestamps.
   */
  fun frameTimesMs(durationMs: Long, fps: Double): LongArray {
    if (durationMs <= 0L) return LongArray(0)
    val step = 1000.0 / clampFps(fps)
    val out = ArrayList<Long>()
    var i = 0
    while (true) {
      val t = Math.round(i * step)
      if (t >= durationMs) break
      out.add(t)
      i++
    }
    return out.toLongArray()
  }
}
