package com.seazn.capture.engine.preview

import java.util.Collections
import java.util.WeakHashMap

/**
 * N72, review 2 I1 and its re-review: sources a release has retired, held weakly. StreamPack 3.2.1's
 * `CameraController.release` clears its outputs, so a late stop or reset finds nothing; but a late `setPreview` from
 * the preview view, still holding the released streamer's camera (its `onSizeChanged` or
 * `onWindowVisibilityChanged(VISIBLE)` before the rebind), adds the output again, and the `startPreview` after it calls
 * `addTarget`, rebuilds the device controller and opens the camera: the same id the new streamer holds, which Camera2
 * then evicts. The capture retires a streamer's camera before any StreamPack call of its release, and the preview wrapper asks
 * [passes] before every call it makes on its real camera. A skipped call is [said] (a `vendor-log` line in the glue,
 * which VendorLines folds when it repeats). A call that passed the gate just before the retire lands on the media looper
 * before the release's own calls, so it meets a camera not yet released: harmless. Imports nothing Android, so core's
 * tests run it.
 */
class Retired<T : Any>(private val said: (call: String) -> Unit) {
  private val gone: MutableSet<T> = Collections.newSetFromMap(WeakHashMap())

  /** From now on [source]'s calls are skipped. Twice is once. */
  @Synchronized
  fun retire(source: T) {
    gone += source
  }

  /** Whether [call] may reach [source]: false, and said, once it is retired. */
  fun passes(source: T, call: String): Boolean {
    if (synchronized(this) { source !in gone }) return true
    said(call)
    return false
  }
}
