package expo.modules.poselandmarker

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameStepperTest {
  @Test fun `15 per second over a second reads at 0, 67, 133 and so on`() {
    val times = FrameStepper.frameTimesMs(1000, 15.0)
    assertEquals(15, times.size)
    assertEquals(0L, times[0])
    assertEquals(67L, times[1])
    assertEquals(133L, times[2])
  }

  @Test fun `every time is before the clip's end and strictly increasing`() {
    for (fps in listOf(1.0, 7.0, 15.0, 24.0, 29.97, 30.0)) {
      val times = FrameStepper.frameTimesMs(14_990, fps)
      assertTrue(times.isNotEmpty())
      assertTrue(times.last() < 14_990)
      for (i in 1 until times.size) assertTrue("fps $fps at $i", times[i] > times[i - 1])
    }
  }

  @Test fun `a 15 second clip at 15 per second gives about 225 frames`() {
    assertEquals(225, FrameStepper.frameTimesMs(15_000, 15.0).size)
  }

  @Test fun `a frame exactly at the end is not read`() {
    assertArrayEquals(longArrayOf(0L, 500L), FrameStepper.frameTimesMs(1000, 2.0))
  }

  @Test fun `an empty or negative length reads nothing`() {
    assertEquals(0, FrameStepper.frameTimesMs(0, 15.0).size)
    assertEquals(0, FrameStepper.frameTimesMs(-5, 15.0).size)
  }

  @Test fun `a rate above 30 is held at 30 and one below 1 at 1`() {
    assertEquals(30.0, FrameStepper.clampFps(120.0), 0.0)
    assertEquals(1.0, FrameStepper.clampFps(0.2), 0.0)
  }

  @Test fun `a rate that is not a usable number falls back to the default`() {
    assertEquals(FrameStepper.DEFAULT_FPS, FrameStepper.clampFps(Double.NaN), 0.0)
    assertEquals(FrameStepper.DEFAULT_FPS, FrameStepper.clampFps(Double.POSITIVE_INFINITY), 0.0)
    assertEquals(FrameStepper.DEFAULT_FPS, FrameStepper.clampFps(0.0), 0.0)
    assertEquals(FrameStepper.DEFAULT_FPS, FrameStepper.clampFps(-3.0), 0.0)
  }

  @Test fun `the longest clip is 30 seconds`() {
    assertEquals(30_000L, FrameStepper.MAX_CLIP_MS)
  }

  @Test fun `a clip reported a few ms over 30 seconds is accepted, one clearly over is refused`() {
    assertFalse(FrameStepper.isTooLong(30_000L))
    assertFalse(FrameStepper.isTooLong(30_033L))
    assertFalse(FrameStepper.isTooLong(30_500L))
    assertTrue(FrameStepper.isTooLong(31_000L))
  }
}
