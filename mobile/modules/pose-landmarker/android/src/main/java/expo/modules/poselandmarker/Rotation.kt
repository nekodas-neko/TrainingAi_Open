package expo.modules.poselandmarker

// How a clip's rotation tag maps to the picture the person sees. Pure and Android-free.

object Rotation {
  /** The tag as one of 0, 90, 180, 270; null for anything that is not a quarter turn. */
  fun normalise(degrees: Int): Int? {
    val d = ((degrees % 360) + 360) % 360
    return if (d % 90 == 0) d else null
  }

  /** Width and height as displayed: a quarter turn swaps them. */
  fun displaySize(rawWidth: Int, rawHeight: Int, degrees: Int): Pair<Int, Int> {
    val d = normalise(degrees) ?: 0
    return if (d == 90 || d == 270) Pair(rawHeight, rawWidth) else Pair(rawWidth, rawHeight)
  }

  /**
   * Degrees to turn a decoded frame so it is upright, or 0 when it already is.
   * MediaMetadataRetriever normally returns frames already turned; this is the guard for a device
   * that hands back the coded orientation. It can only tell for a quarter turn of a picture that
   * is not square: for 180 degrees, or a square picture, it says 0.
   */
  fun correctionDegrees(bitmapWidth: Int, bitmapHeight: Int, rawWidth: Int, rawHeight: Int, degrees: Int): Int {
    val d = normalise(degrees) ?: return 0
    if (d != 90 && d != 270) return 0
    if (rawWidth == rawHeight) return 0
    val (displayW, displayH) = displaySize(rawWidth, rawHeight, d)
    val alreadyUpright = bitmapWidth == displayW && bitmapHeight == displayH
    val comesUnturned = bitmapWidth == rawWidth && bitmapHeight == rawHeight
    return if (!alreadyUpright && comesUnturned) d else 0
  }
}
