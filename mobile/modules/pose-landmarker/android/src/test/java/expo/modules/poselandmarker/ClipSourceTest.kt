package expo.modules.poselandmarker

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ClipSourceTest {
  @Test fun `a file or content clip on the phone is allowed`() {
    assertTrue(ClipSource.isAllowedScheme("content"))
    assertTrue(ClipSource.isAllowedScheme("file"))
    assertTrue(ClipSource.isAllowedScheme("CONTENT"))
  }

  @Test fun `anything that could reach the network or is not a source is refused`() {
    assertFalse(ClipSource.isAllowedScheme("http"))
    assertFalse(ClipSource.isAllowedScheme("https"))
    assertFalse(ClipSource.isAllowedScheme("ftp"))
    assertFalse(ClipSource.isAllowedScheme("rtsp"))
    assertFalse(ClipSource.isAllowedScheme(""))
    assertFalse(ClipSource.isAllowedScheme(null))
  }
}
