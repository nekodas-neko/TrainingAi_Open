package expo.modules.poselandmarker

import java.util.concurrent.atomic.AtomicBoolean

// Lets one analysis run at a time and guarantees the flag is released on every path, including a
// failure to start the worker thread. Pure and Android-free so it runs as a JVM unit test.
object SingleRun {
  /**
   * Takes the flag and starts `work` through `start` (normally a new thread). Returns false when
   * another run holds the flag. If `start` throws, the flag is released and `onStartFailure` gets
   * the error, so the caller can reject its promise. When `work` ends, normally or not, the flag is
   * released after `onFinish`.
   */
  fun launch(
    busy: AtomicBoolean,
    start: (Runnable) -> Unit,
    onStartFailure: (Throwable) -> Unit,
    onFinish: () -> Unit,
    work: () -> Unit,
  ): Boolean {
    if (!busy.compareAndSet(false, true)) return false
    try {
      start(
        Runnable {
          try {
            work()
          } finally {
            try {
              onFinish()
            } finally {
              busy.set(false)
            }
          }
        },
      )
    } catch (e: Throwable) {
      busy.set(false)
      onStartFailure(e)
    }
    return true
  }
}
