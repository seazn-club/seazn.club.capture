package com.seazn.capture.engine.preview

import java.util.Collections
import java.util.WeakHashMap

/**
 * N72, review 2 I1: sources a release has retired, held weakly. StreamPack 3.2.1's `CameraSource.release` closes its
 * controller's session and device but keeps its outputs (javap: `CameraController.release` -> `closeControllers`; only
 * `removeOutput` clears an entry), so a late `stopPreview` from the preview view, still holding the released streamer's
 * camera, can reach `removeTarget("preview")`, rebuild the device controller and open the camera again: the same id the
 * new streamer holds, which Camera2 then evicts. StreamPack's own guard (`stopPreview` returns while `isPreviewingFlow`
 * is false) holds only once the closed session's collectors have run on the media looper, which races the view's call.
 * The capture retires a streamer's camera before any StreamPack call of its release, and the preview wrapper asks
 * [passes] before every call it makes on its real camera. A skipped call is [said] (a `vendor-log` line in the glue,
 * which VendorLines folds when it repeats). Imports nothing Android, so core's tests run it.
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
