package com.seazn.capture.engine.overlay

import android.graphics.SurfaceTexture
import com.seazn.capture.engine.adapter.PageOrder
import com.seazn.capture.engine.core.OverlayOutput
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PairingPage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Stage A, Task 6 (spec §6.2.3): the one overlay source every streamer's processors attach to, for the engine's life.
 * The score page inside it is the pairing's: [open] at the pairing's Hold makes its [ScoreOverlayHost], [close] at its
 * Release (unpair, a court's exit) releases it, and a processor coming and going in between only moves the texture
 * ([PairingPage]'s rules, tested in core). With no pairing, or no page loaded, [hasPage] is false and the camera
 * previews straight into the view (controller's ruling 3).
 *
 * Task 7: the session drives it. [order] carries the policy's loads and blanks to the pairing's host; [aim] the outputs
 * the score is drawn on, which every processor reads once a camera frame ([targets], a volatile read on its GL thread,
 * carry 6), and [previewDrawn], which the preview listens to so it sets itself again when the route moves (carry 5).
 *
 * Why a class (fix round 1, 5b): core cannot name `SurfaceTexture` or the factory's `OverlaySurfaceSource`, so this is
 * the one adapter from the pure `PairingPage` to the seam the processor factory takes.
 */
class PairingOverlay(make: () -> ScoreOverlayHost) : OverlaySurfaceSource {
  private val slot = PairingPage(make)

  @Volatile private var aimed = OverlayTargets.NONE
  private val drawnOnPreview = MutableStateFlow(false)

  /** Whether the score is drawn on the preview now: a change moves the viewfinder's route. */
  val previewDrawn: StateFlow<Boolean> = drawnOnPreview

  override fun attach(texture: SurfaceTexture) = slot.attach(texture)

  override fun detach(texture: SurfaceTexture) = slot.detach(texture)

  override fun hasPage(): Boolean = slot.hasPage()

  /** Any thread, the GL thread's once a camera frame: the outputs named last. Never blocks. */
  fun targets(): OverlayTargets = aimed

  /** The engine's thread, on a change: the outputs the score is drawn on now. */
  fun aim(targets: OverlayTargets) {
    aimed = targets
    drawnOnPreview.value = targets.drawsOn(OverlayOutput.PREVIEW)
  }

  /** The engine's thread, between the Hold and the Release: a load or a blank for the pairing's page. */
  fun order(order: PageOrder) {
    val host = slot.current ?: return
    when (order) {
      is PageOrder.Load -> host.load(order.url, order.env)
      PageOrder.Clear -> host.clear()
    }
  }

  /** The engine's thread, at a pairing's Hold: its host, made once. */
  fun open() {
    slot.open()
  }

  /** The engine's thread, at a pairing's Release: its host and page go. */
  fun close() = slot.close()
}
