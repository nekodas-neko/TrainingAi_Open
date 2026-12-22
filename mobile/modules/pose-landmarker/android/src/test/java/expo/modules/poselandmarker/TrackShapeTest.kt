package expo.modules.poselandmarker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TrackShapeTest {
  private fun points(n: Int = 33) = List(n) { RawLandmark(it / 100f, 0.5f, 0.9f) }

  @Test fun `there are 33 distinct names, starting with the nose and ending with the right foot`() {
    assertEquals(33, TrackShape.LANDMARK_NAMES.size)
    assertEquals(33, TrackShape.LANDMARK_NAMES.toSet().size)
    assertEquals("nose", TrackShape.LANDMARK_NAMES.first())
    assertEquals("left_wrist", TrackShape.LANDMARK_NAMES[15])
    assertEquals("right_wrist", TrackShape.LANDMARK_NAMES[16])
    assertEquals("right_foot_index", TrackShape.LANDMARK_NAMES.last())
  }

  @Test fun `a frame carries its time and every point by name`() {
    val frame = TrackShape.frame(400, points())
    assertNotNull(frame)
    assertEquals(400.0, frame!!["tMs"])
    @Suppress("UNCHECKED_CAST")
    val byName = frame["points"] as Map<String, Map<String, Double>>
    assertEquals(33, byName.size)
    assertEquals(0.15, byName["left_wrist"]!!["x"]!!, 1e-6)
    assertEquals(0.5, byName["left_wrist"]!!["y"]!!, 1e-6)
    assertEquals(0.9, byName["left_wrist"]!!["visibility"]!!, 1e-6)
  }

  @Test fun `a result with the wrong number of points is not a frame`() {
    assertNull(TrackShape.frame(0, points(32)))
    assertNull(TrackShape.frame(0, points(34)))
    assertNull(TrackShape.frame(0, emptyList()))
  }

  @Test fun `a number that is not finite becomes a hidden point at the origin`() {
    val list = points().toMutableList()
    list[11] = RawLandmark(Float.NaN, 0.3f, 0.9f)
    list[12] = RawLandmark(0.3f, Float.POSITIVE_INFINITY, 0.9f)
    list[13] = RawLandmark(0.3f, 0.3f, Float.NaN)
    @Suppress("UNCHECKED_CAST")
    val byName = TrackShape.frame(0, list)!!["points"] as Map<String, Map<String, Double>>
    for (name in listOf("left_shoulder", "right_shoulder", "left_elbow")) {
      assertEquals(name, 0.0, byName[name]!!["visibility"]!!, 0.0)
      assertEquals(name, 0.0, byName[name]!!["x"]!!, 0.0)
      assertEquals(name, 0.0, byName[name]!!["y"]!!, 0.0)
    }
  }

  @Test fun `visibility is held inside 0 to 1 and a point just off the picture keeps its coordinate`() {
    val list = points().toMutableList()
    list[0] = RawLandmark(-0.02f, 1.03f, 1.4f)
    list[1] = RawLandmark(0.5f, 0.5f, -0.2f)
    @Suppress("UNCHECKED_CAST")
    val byName = TrackShape.frame(0, list)!!["points"] as Map<String, Map<String, Double>>
    assertEquals(1.0, byName["nose"]!!["visibility"]!!, 0.0)
    assertTrue(byName["nose"]!!["x"]!! < 0.0)
    assertEquals(0.0, byName["left_eye_inner"]!!["visibility"]!!, 0.0)
  }
}
