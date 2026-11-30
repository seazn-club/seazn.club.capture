package com.seazn.capture.engine.overlay

import android.graphics.SurfaceTexture
import com.seazn.capture.engine.core.PairingPage

/**
 * Stage A, Task 6 (spec §6.2.3): the one overlay source every streamer's processors attach to, for the engine's life.
 * The score page inside it is the pairing's: [open] at the pairing's Hold makes its [ScoreOverlayHost], [close] at its
 * Release (unpair, a court's exit) releases it, and a processor coming and going in between only moves the texture
 * ([PairingPage]'s rules, tested in core). With no pairing, or no page loaded, [hasPage] is false and the camera
 * previews straight into the view (controller's ruling 3).
 *
 * Why a class (fix round 1, 5b): core cannot name `SurfaceTexture` or the factory's `OverlaySurfaceSource`, so this is
 * the one adapter from the pure `PairingPage` to the seam the processor factory takes.
 */
class PairingOverlay(make: () -> ScoreOverlayHost) : OverlaySurfaceSource {
  private val slot = PairingPage(make)

  override fun attach(texture: SurfaceTexture) = slot.attach(texture)

  override fun detach(texture: SurfaceTexture) = slot.detach(texture)

  override fun hasPage(): Boolean = slot.hasPage()

  /** The engine's thread, at a pairing's Hold: its host, made once. */
  fun open() {
    slot.open()
  }

  /** The engine's thread, at a pairing's Release: its host and page go. */
  fun close() = slot.close()
}
