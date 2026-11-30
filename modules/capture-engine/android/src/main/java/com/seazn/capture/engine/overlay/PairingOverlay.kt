package com.seazn.capture.engine.overlay

import android.graphics.SurfaceTexture
import com.seazn.capture.engine.adapter.PageOrder
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PairingPage
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Stage A, Task 6 (spec §6.2.3): the one overlay source every streamer's processors attach to, for the engine's life.
 * The score page inside it is the pairing's: [open] at the pairing's Hold makes its [ScoreOverlayHost], [close] at its
 * Release (unpair, a court's exit) releases it, and a processor coming and going in between only moves the texture
 * ([PairingPage]'s rules, tested in core).
 *
 * Task 7: the session drives it. [order] carries the policy's loads and blanks to the pairing's host; [aim] the outputs
 * the score is drawn on, which every processor reads once a camera frame ([targets], a volatile read on its GL thread,
 * carry 6); [route] whether the viewfinder goes through the processor ([routed], read at each preview set), which the
 * preview listens to ([viewfinderRouted]) so it sets itself again when it moves (carry 5). The core never moves the
 * route while a broadcast is held (fix round 1): a re-set of the preview recreates the camera session, the encoder's
 * surface with it.
 *
 * Fix round 1: each host is numbered when it is made, from 1, and [make] gets its number for the host's signals, so a
 * released host's late word is dropped by the core (`OverlayDriver.signal`), which numbers each Hold the same way: a
 * host is made only at a Hold with none open, as the core counts only a Hold with none held.
 *
 * Why a class (fix round 1, 5b): core cannot name `SurfaceTexture` or the factory's `OverlaySurfaceSource`, so this is
 * the one adapter from the pure `PairingPage` to the seam the processor factory takes.
 */
class PairingOverlay(make: (epoch: Long) -> ScoreOverlayHost) : OverlaySurfaceSource {
  /** How many hosts were made; read and written inside [PairingPage.open]'s lock only. */
  private var made = 0L
  private val slot = PairingPage { make(++made) }

  @Volatile private var aimed = OverlayTargets.NONE
  private val routes = MutableStateFlow(false)

  /** Whether the viewfinder goes through the processor: a change means the preview is set again. */
  val viewfinderRouted: StateFlow<Boolean> = routes

  override fun attach(texture: SurfaceTexture) = slot.attach(texture)

  override fun detach(texture: SurfaceTexture) = slot.detach(texture)

  override fun hasPage(): Boolean = slot.hasPage()

  /** Any thread, the GL thread's once a camera frame: the outputs named last. Never blocks. */
  fun targets(): OverlayTargets = aimed

  /** The engine's thread, on a change: the outputs the score is drawn on now. */
  fun aim(targets: OverlayTargets) {
    aimed = targets
  }

  /** Any thread, at each preview set: the route the session named last. */
  fun routed(): Boolean = routes.value

  /** The engine's thread, on a change (never while a broadcast is held): the viewfinder's route. */
  fun route(routed: Boolean) {
    routes.value = routed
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
