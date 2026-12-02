package com.seazn.capture.engine.overlay

import android.graphics.SurfaceTexture
import com.seazn.capture.engine.adapter.PageOrder
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PairingPage
import com.seazn.capture.engine.core.ScoreFrames
import com.seazn.capture.engine.core.ScoreLayerPicture
import com.seazn.capture.engine.core.ScoreLayerReader
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Stage A, Task 6 (spec §6.2.3): the one overlay source every streamer's processors attach to, for the engine's life.
 * The score page inside it is the pairing's: [open] at the pairing's Hold makes its [ScoreOverlayHost], [close] at its
 * Release (unpair, a court's exit) releases it, and a processor coming and going in between only moves the texture
 * ([PairingPage]'s rules, tested in core).
 *
 * Task 7: the session drives it. [order] carries the policy's loads and blanks to the pairing's host, each load with
 * the core's number for it, which the host's words carry back (fix round 2: the core is the one numberer); a load with
 * no host, as after a Hold whose make threw, makes it then. [aim] names the outputs the score is drawn on, which every
 * processor reads once a camera frame ([targets], a volatile read on its GL thread, carry 6); [route] whether the
 * viewfinder goes through the processor ([routed], read at each preview set: always, since the RootEncoder copy's item 1),
 * each hand-over counted ([routeHandOvers]) so the preview checks itself again, even when the route is unchanged (carry 5; fix round 2: a broadcast's end hands it
 * over again, for a check that found the phone on air).
 *
 * Why a class (fix round 1, 5b): core cannot name `SurfaceTexture` or the factory's `OverlaySurfaceSource`, so this is
 * the one adapter from the pure `PairingPage` to the seam the processor factory takes.
 */
class PairingOverlay(
  private val answered: (ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) -> Unit,
  make: () -> ScoreOverlayHost,
) : OverlaySurfaceSource, ScoreLayerReader {
  private val slot = PairingPage(make)

  /**
   * Sponsor airtime (spec §6.4.1): the score layer's frame facts, one for the engine's life, which every processor
   * writes once a camera frame on its GL thread: the capture asked for, and the in-video total.
   */
  val scoreFrames = ScoreFrames()

  /** Sponsor airtime: a proof reader's answer, from a GL thread or the reader's own, to the session; it never blocks. */
  fun answer(ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) = answered(ticket, picture, inVideo, glMs)

  /** Sponsor airtime, the scheduler thread: the next camera frame with the score's picture captures it. Returns at once. */
  override fun read(ticket: Long) = scoreFrames.ask(ticket)

  override fun inVideoTotalMs(): Long = scoreFrames.inVideoTotalMs()

  @Volatile private var aimed = OverlayTargets.NONE
  // RootEncoder copy, item 1: routed from the start, so a process's first preview set already goes through the processor.
  @Volatile private var routes = true
  private val handOvers = MutableStateFlow(0L)

  /** Counts the route's hand-overs: each is a reason for the preview to check its route again. */
  val routeHandOvers: StateFlow<Long> = handOvers

  override fun attach(texture: SurfaceTexture) = slot.attach(texture)

  override fun detach(texture: SurfaceTexture) = slot.detach(texture)

  /** Any thread, the GL thread's once a camera frame: the outputs named last. Never blocks. */
  fun targets(): OverlayTargets = aimed

  /** The engine's thread, on a change: the outputs the score is drawn on now. */
  fun aim(targets: OverlayTargets) {
    aimed = targets
  }

  /** Any thread, at each preview set: the route the session named last. */
  fun routed(): Boolean = routes

  /**
   * The engine's thread, at a broadcast's end and once per Hold, off air 2 s after the preview view is shown (never while
   * one is held): the viewfinder's
   * route, always routed. Each hand-over lets a preview that fell back direct check its route again (N68, review 1 m4).
   */
  fun route(routed: Boolean) {
    routes = routed
    handOvers.value += 1
  }

  /** The engine's thread, between the Hold and the Release: a load (making the host if the Hold could not) or a blank. */
  fun order(order: PageOrder) {
    when (order) {
      is PageOrder.Load -> slot.open().load(order.url, order.env, order.epoch)
      PageOrder.Clear -> slot.current?.clear()
    }
  }

  /** The engine's thread, at a pairing's Hold: its host, made once. */
  fun open() {
    slot.open()
  }

  /** The engine's thread, at a pairing's Release: its host and page go. */
  fun close() = slot.close()
}
