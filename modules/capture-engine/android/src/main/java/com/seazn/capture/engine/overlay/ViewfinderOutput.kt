package com.seazn.capture.engine.overlay

import android.view.Surface

/**
 * Task 5b (spec §6.1, decision 3): the viewfinder as an output of our surface processor, so the score a `server`
 * source draws is on the operator's screen and never in the video. The camera's preview target draws into
 * [previewInput], an input of the processor's own beside StreamPack's stream input; each of its frames is drawn on the
 * surface [showViewfinder] names, with the encoder's transform, and never into the encoder.
 *
 * Fix round 1: only when [routesViewfinder] says so, which since the RootEncoder copy's item 1 is always; the camera
 * previews straight into the view only as a fallback (the camera wrapper's). A show hands back a token, and a hide names it, so an old camera wrapper's late hide never takes a newer
 * show of the same surface.
 */
interface ViewfinderOutput {
  /** Whether the viewfinder goes through the processor now: always, since the RootEncoder copy's item 1. Cheap. */
  fun routesViewfinder(): Boolean

  /** The surface the camera previews into. Off the GL thread only; throws when the processor cannot make it in time. */
  fun previewInput(): Surface

  /** [surface] is on screen, drawn from the next preview frame; a different one shown before is let go. Bounded wait. */
  fun showViewfinder(surface: Surface): Long

  /**
   * The show [token] named is going: returns once it is let go, or after a bounded wait. A stale token does nothing.
   * True when the GL thread confirmed it in time (Task 7, carry 7: only then may the camera write the view's surface).
   */
  fun hideViewfinder(token: Long): Boolean

  companion object {
    /** A show the processor did not confirm in time: no hide can name it, and the next show or the release lets it go. */
    const val NO_TOKEN = -1L
  }
}
