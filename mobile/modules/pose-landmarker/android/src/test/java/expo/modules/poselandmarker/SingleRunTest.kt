package expo.modules.poselandmarker

import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SingleRunTest {
  @Test fun `a thread that fails to start frees the flag and reports the error`() {
    val busy = AtomicBoolean(false)
    var reported: Throwable? = null
    val taken = SingleRun.launch(busy, { throw OutOfMemoryError("no thread") }, { reported = it }, {}, {})
    assertTrue(taken)
    assertFalse(busy.get())
    assertTrue(reported is OutOfMemoryError)
    // The next clip is not refused as busy.
    assertTrue(SingleRun.launch(busy, { it.run() }, {}, {}, {}))
  }

  @Test fun `a second run is refused while the first holds the flag`() {
    val busy = AtomicBoolean(false)
    var queued: Runnable? = null
    assertTrue(SingleRun.launch(busy, { queued = it }, {}, {}, {}))
    assertTrue(busy.get())
    assertFalse(SingleRun.launch(busy, { it.run() }, {}, {}, {}))
    queued!!.run()
    assertFalse(busy.get())
  }

  @Test fun `finished work runs its cleanup and frees the flag`() {
    val busy = AtomicBoolean(false)
    val order = ArrayList<String>()
    SingleRun.launch(busy, { it.run() }, {}, { order.add("finish") }) { order.add("work") }
    assertFalse(busy.get())
    assertEquals(listOf("work", "finish"), order)
  }
}
