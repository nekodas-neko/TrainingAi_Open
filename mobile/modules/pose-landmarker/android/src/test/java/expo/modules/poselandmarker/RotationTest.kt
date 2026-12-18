package expo.modules.poselandmarker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RotationTest {
  @Test fun `quarter turns are kept and anything else is not a rotation`() {
    assertEquals(0, Rotation.normalise(0))
    assertEquals(90, Rotation.normalise(90))
    assertEquals(270, Rotation.normalise(-90))
    assertEquals(0, Rotation.normalise(360))
    assertEquals(180, Rotation.normalise(540))
    assertNull(Rotation.normalise(45))
  }

  @Test fun `a quarter turn swaps width and height, a half turn does not`() {
    assertEquals(Pair(1080, 1920), Rotation.displaySize(1920, 1080, 90))
    assertEquals(Pair(1080, 1920), Rotation.displaySize(1920, 1080, 270))
    assertEquals(Pair(1920, 1080), Rotation.displaySize(1920, 1080, 180))
    assertEquals(Pair(1920, 1080), Rotation.displaySize(1920, 1080, 0))
  }

  @Test fun `an unreadable tag is treated as no rotation`() {
    assertEquals(Pair(1920, 1080), Rotation.displaySize(1920, 1080, 45))
  }

  @Test fun `a frame the retriever already turned needs nothing`() {
    assertEquals(0, Rotation.correctionDegrees(1080, 1920, 1920, 1080, 90))
  }

  @Test fun `a frame left in the coded orientation is turned by the tag`() {
    assertEquals(90, Rotation.correctionDegrees(1920, 1080, 1920, 1080, 90))
    assertEquals(270, Rotation.correctionDegrees(1920, 1080, 1920, 1080, 270))
  }

  @Test fun `no correction when it cannot be told or is not needed`() {
    assertEquals(0, Rotation.correctionDegrees(1920, 1080, 1920, 1080, 0))
    assertEquals(0, Rotation.correctionDegrees(1920, 1080, 1920, 1080, 180))
    assertEquals(0, Rotation.correctionDegrees(1080, 1080, 1080, 1080, 90))
    assertEquals(0, Rotation.correctionDegrees(640, 480, 1920, 1080, 90))
  }
}
