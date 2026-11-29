package com.seazn.capture.engine.core

/** An output of the surface processor: the operator's preview, or the encoder's input (the viewers' video). */
enum class OverlayOutput {
  PREVIEW,
  ENCODER,
}

/**
 * Stage A: which outputs of the surface processor get the score quad. Pure; the processor reads it once a camera frame
 * and asks [drawsOn] for each output it draws. [NONE] draws on no output: the camera alone.
 */
data class OverlayTargets(val preview: Boolean, val encoder: Boolean) {
  fun drawsOn(output: OverlayOutput): Boolean =
    when (output) {
      OverlayOutput.PREVIEW -> preview
      OverlayOutput.ENCODER -> encoder
    }

  companion object {
    val NONE = OverlayTargets(preview = false, encoder = false)
  }
}

/** The outputs [OverlayPolicy]'s decision names: the preview when [OverlayOut.drawPreview], the encoder when [OverlayOut.drawEncoder]. */
fun OverlayOut.targets(): OverlayTargets = OverlayTargets(preview = drawPreview, encoder = drawEncoder)

/**
 * One processor run's quad throws (spec §6.2.4): a throw drops the quad for its frame and the camera frame goes on.
 * [onThrow] is true for the run's first throw only, the one to say, so a quad that throws every frame says it once.
 * GL thread only.
 */
class QuadFaults {
  var count = 0
    private set

  fun onThrow(): Boolean {
    count++
    return count == 1
  }
}

/**
 * Who holds a shared thing now: the last to [take] it. A [release] by any other holder is stale and ignored, so a
 * late release never takes the thing from the one that took it after. Thread-safe.
 */
class LatestHolder<H : Any> {
  private var holder: H? = null

  @Synchronized
  fun take(holder: H) {
    this.holder = holder
  }

  /** True when [holder] held it, which it then no longer does. */
  @Synchronized
  fun release(holder: H): Boolean {
    if (this.holder !== holder) return false
    this.holder = null
    return true
  }
}
