package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.OverlayFrom
import com.seazn.capture.engine.core.OverlayOut
import com.seazn.capture.engine.core.OverlayPolicy
import com.seazn.capture.engine.core.OverlayState
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.OverlayWord
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.Phase
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.ScoreOverlay
import com.seazn.capture.engine.core.ViewfinderRoute
import com.seazn.capture.engine.core.camera
import com.seazn.capture.engine.core.heldSid
import com.seazn.capture.engine.core.holdsBroadcast
import com.seazn.capture.engine.core.pairing
import com.seazn.capture.engine.core.session
import com.seazn.capture.engine.core.targets

/**
 * Stage A, Task 7: the overlay policy ([OverlayPolicy]) run against the live session. One seam for [BridgeCore]: the
 * pairing's host came ([hold]) and went ([release]), every publish ([publish]: each input that changes the snapshot,
 * and every tick, 2 a second) and every word of the page ([signal]). It decides nothing itself; it feeds the policy and
 * carries out each decision:
 *
 * - **Config.** The held broadcast's descriptor while a session is held ([OverlayFrom.Descriptor]), else the pairing's
 *   waiting fields, read with native's held sid ([OverlayFrom.Waiting], carry 2), never a field of the answer's. Fed on a
 *   change only; the policy keeps the same page, whatever its source, so a rejoin or Go live never reloads it.
 * - **Host.** Fed only between the pairing's `Hold`, which makes its page host, and its `Release`, which ends it (an
 *   unpair, a re-pair, a Forget, every end of a broadcast but a court's Stop): a page asked for before the host exists
 *   would be lost. At the `Release` the policy starts afresh ([OverlayPolicy.initial], carry 1), since the host and its
 *   page are gone: the next host loads its page again. Backgrounding, a camera rebuild or a reconnect is no `Release`.
 * - **Orders.** A load the policy asks for is [PageOrder.Load] with the pairing's [Environment] (carry 4); the word
 *   going [OverlayWord.OFF] or [OverlayWord.REFUSED] after a load blanks the page ([PageOrder.Clear]). The URL is
 *   protected ([protect]) the moment it is seen, so no record line, a JS one included, carries it (spec §6.2.9).
 * - **Targets.** The policy's outputs, none while the slate is on air (spec §6.2.7, carry 6) or no host is held, handed
 *   to the platform on a change only ([Platform.overlayTargets]).
 *
 * Scheduler thread only, but for [word], which is volatile.
 */
internal class OverlayDriver(
  private val platform: Platform,
  private val log: (RecordEntry) -> Unit,
  private val protect: (String) -> Unit,
) {
  private data class Config(val overlay: ScoreOverlay?, val from: OverlayFrom)

  private var state: OverlayState = OverlayPolicy.initial()
  private var last: OverlayOut? = null
  private var hosted = false
  private var fed: Config? = null
  private var env = Environment.STAGING

  /** A load was ordered and not blanked since: only then is there a page to clear, and a page held (the route's key). */
  private var loaded = false
  private var aimed = OverlayTargets.NONE

  /** The viewfinder's route as last handed over ([ViewfinderRoute]); false with no host. */
  private var routed = false

  /**
   * Fix round 1: the number of the current Hold's host, from 1. The glue numbers each host it makes the same way
   * (`PairingOverlay`: a host is made at a Hold with none open, as [hold] counts only a Hold with none held), and the
   * host's signals carry it, so a released host's late word never reaches the next pairing's policy.
   */
  private var epoch = 0L

  /** The policy's word for the snapshot (`pairing.overlay`); OFF with no host. */
  @Volatile
  var word: OverlayWord = OverlayWord.OFF
    private set

  /** `Hold`: the pairing's page host exists from here. A Hold while one is held is the same host. */
  fun hold() {
    if (hosted) return
    hosted = true
    epoch += 1
  }

  /**
   * `Release`: the host and its page are gone. The policy starts afresh and nothing is drawn. The viewfinder's route
   * goes back to the camera's own at the publish that follows every Release ([aim]: no page held, no broadcast held).
   */
  fun release() {
    hosted = false
    state = OverlayPolicy.initial()
    last = null
    fed = null
    loaded = false
    word = OverlayWord.OFF
    point(OverlayTargets.NONE)
  }

  /** At every publish: the config when it changed and the policy's tick, with a host; then the outputs for this phase. */
  fun publish(phase: Phase, nowMs: Long) {
    if (hosted) {
      configure(phase, nowMs)
      apply(OverlayPolicy.onTick(state, nowMs))
    }
    aim(phase)
  }

  /**
   * What the page of the [from]th Hold's host said. Heard only from the current host: a released one's late word
   * (a ready, a refusal) is no word of the next pairing's.
   */
  fun signal(from: Long, signal: PageSignal, phase: Phase, nowMs: Long) {
    if (!hosted || from != epoch) return
    apply(OverlayPolicy.onSignal(state, signal, nowMs))
    aim(phase)
  }

  private fun configure(phase: Phase, nowMs: Long) {
    val pairing = phase.pairing ?: return
    val session = phase.session
    val config =
      if (session != null) Config(session.config.scoreOverlay, OverlayFrom.Descriptor(session.sid))
      else Config(pairing.waiting.scoreOverlay, OverlayFrom.Waiting(phase.heldSid))
    if (config == fed) return
    fed = config
    env = pairing.request.environment
    config.overlay?.url?.takeIf { it.isNotBlank() }?.let(protect)
    apply(OverlayPolicy.onConfig(state, config.overlay, config.from, env, nowMs))
  }

  private fun apply(decision: Pair<OverlayState, OverlayOut>) {
    val (next, out) = decision
    state = next
    last = out
    word = out.word
    out.lines.forEach(log)
    out.load?.let { url ->
      platform.overlay(PageOrder.Load(url, env))
      loaded = true
    }
    if (loaded && (out.word == OverlayWord.OFF || out.word == OverlayWord.REFUSED)) {
      platform.overlay(PageOrder.Clear)
      loaded = false
    }
  }

  private fun aim(phase: Phase) {
    val slated = phase.camera?.slateOnAir == true
    point(last?.takeIf { hosted && !slated }?.targets() ?: OverlayTargets.NONE)
    route(ViewfinderRoute.routes(pageHeld = loaded, onAir = phase.holdsBroadcast, routedNow = routed))
  }

  private fun route(next: Boolean) {
    if (next == routed) return
    routed = next
    platform.overlayRoute(next)
  }

  private fun point(targets: OverlayTargets) {
    if (targets == aimed) return
    aimed = targets
    platform.overlayTargets(targets)
  }
}
