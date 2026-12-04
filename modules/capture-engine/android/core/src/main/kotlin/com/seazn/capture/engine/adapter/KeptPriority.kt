package com.seazn.capture.engine.adapter

/**
 * N74 B (R-ZEE5's trace): the codecs' looper thread, `media-default`, ran at nice 0 through build 1596's whole trace,
 * though it is made as a `HandlerThread` at video priority, whose `run` sets it (AOSP `HandlerThread.run`:
 * `Process.setThreadPriority(mPriority)` before `Looper.loop`). What moved it is not known. Run on that thread at each
 * streamer's build: [read] its priority, and when it is not [wanted], [set] it again and [said] what was found (null when
 * the read or the set threw, which never leaves the looper). Pure: the glue passes `android.os.Process`'s calls.
 */
object KeptPriority {
  fun keep(wanted: Int, read: () -> Int, set: (Int) -> Unit, said: (Int?) -> Unit) {
    val found =
      try {
        read()
      } catch (e: Exception) {
        said(null)
        return
      }
    if (found == wanted) return
    try {
      set(wanted)
    } catch (e: Exception) {
      // said below, with what was found: the set's failure leaves it there, which the device round reads
    }
    said(found)
  }
}
