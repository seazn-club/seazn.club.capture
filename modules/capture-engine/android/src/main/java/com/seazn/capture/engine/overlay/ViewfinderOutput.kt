package com.seazn.capture.engine.overlay

import android.view.Surface

/**
 * Task 5b (spec §6.1, decision 3): the viewfinder as an output of our surface processor, so the score a `server`
 * source draws is on the operator's screen and never in the video. The camera's preview target draws into
 * [previewInput], an input of the processor's own beside StreamPack's stream input; each of its frames is drawn on the
 * surface [showViewfinder] names, with the encoder's transform, and never into the encoder.
 */
interface ViewfinderOutput {
  /** The surface the camera previews into. Off the GL thread only; throws when the processor cannot make it in time. */
  fun previewInput(): Surface

  /** [surface] is on screen: drawn from the next preview frame. Replaces one shown before. Never waits. */
  fun showViewfinder(surface: Surface)

  /** [surface] is going: returns once it is let go, or after a bounded wait. A late hide of an old surface does nothing. */
  fun hideViewfinder(surface: Surface)
}
