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
import com.seazn.capture.engine.core.VIEWFINDER_ROUTED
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
 *   going [OverlayWord.OFF] or [OverlayWord.REFUSED] after a load blanks the page ([PageOrder.Clear]). The engine
 *   protects the URL at the input that carries it (a code answer or a beat; final review M2), and the driver protects
 *   it again when it feeds it ([protect]), so no record line, a JS one included, carries it (spec §6.2.9).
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

  /** A load was ordered and not blanked since: only then is there a page to clear. */
  private var loaded = false
  private var aimed = OverlayTargets.NONE

  /**
   * Fix round 2: the one numberer. Each load ordered gets the next number ([loads], for the process's life) on its
   * [PageOrder.Load]; the host tags every word it says while serving that load with it, and only the last load's
   * ([serving]) is heard. A released host's late word reaches a policy that is OFF until the next load, which takes
   * the next number, so it never counts; and nothing the glue does or fails to do (a Release or a host make that
   * throws) moves the count.
   */
  private var loads = 0L
  private var serving = 0L

  /** Whether the last publish found a broadcast held: its end hands the route over again (fix round 2). */
  private var onAir = false

  /**
   * A Hold whose route was not yet handed over (review 1, m4, fix round 2): at the first publish off air once the preview
   * view has been shown [VIEW_SETTLE_MS], or at the broadcast's end.
   */
  private var heldUnrouted = false

  /** Since when the glue's preview view has been shown without a break, or null when it is not. */
  private var shownSinceMs: Long? = null

  /** The policy's word for the snapshot (`pairing.overlay`); OFF with no host. */
  @Volatile
  var word: OverlayWord = OverlayWord.OFF
    private set

  /** `Hold`: the pairing's page host exists from here. */
  fun hold() {
    hosted = true
    heldUnrouted = true
  }

  /** `Release`: the host and its page are gone. The policy starts afresh and nothing is drawn. The route stays routed. */
  fun release() {
    hosted = false
    heldUnrouted = false // the controller's ruling (m4 re-review): a Hold that ended owes no hand-over
    state = OverlayPolicy.initial()
    last = null
    fed = null
    loaded = false
    word = OverlayWord.OFF
    point(OverlayTargets.NONE)
  }

  /**
   * At every publish: the config when it changed and the policy's tick, with a host; then the outputs for this phase.
   * [viewShown]: the glue's preview view is attached and visible (CD37), so its preview is set or about to be.
   */
  fun publish(phase: Phase, nowMs: Long, viewShown: Boolean = false) {
    shownSinceMs = if (viewShown) shownSinceMs ?: nowMs else null
    if (hosted) {
      configure(phase, nowMs)
      apply(OverlayPolicy.onTick(state, nowMs))
    }
    aim(phase, nowMs)
  }

  /**
   * What the page said while serving the load numbered [from]. Heard only for the last load ordered: a released host's
   * late word, or one for a load since replaced (a ready, a refusal), is no word of the page now asked for.
   */
  /**
   * Sponsor airtime: a word tagged [epoch] comes from the page now served, the last load ordered and not blanked since.
   * A released, blanked or replaced page's word is not.
   */
  fun serves(epoch: Long): Boolean = loaded && epoch == serving

  fun signal(from: Long, signal: PageSignal, phase: Phase, nowMs: Long) {
    if (from != serving) return
    apply(OverlayPolicy.onSignal(state, signal, nowMs))
    aim(phase, nowMs)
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
      loads += 1
      serving = loads
      platform.overlay(PageOrder.Load(url, env, serving))
      loaded = true
    }
    if (loaded && (out.word == OverlayWord.OFF || out.word == OverlayWord.REFUSED)) {
      platform.overlay(PageOrder.Clear)
      loaded = false
    }
  }

  private fun aim(phase: Phase, nowMs: Long) {
    val slated = phase.camera?.slateOnAir == true
    point(last?.takeIf { hosted && !slated }?.targets() ?: OverlayTargets.NONE)
    val ended = onAir && !phase.holdsBroadcast
    onAir = phase.holdsBroadcast
    // RootEncoder copy, item 1: the viewfinder is always routed, so the route never changes. It is handed over at a
    // broadcast's end, for a glue reroute that found the phone on air and for a kept preview's owed stop and reset, and
    // once per Hold off air (review 1, m4), so a first preview that fell back direct is rerouted before air: only once the
    // view has been shown long enough for its preview to be set, since a hand-over with no preview set does nothing.
    val viewSettled = shownSinceMs?.let { nowMs - it >= VIEW_SETTLE_MS } == true
    if (ended || (heldUnrouted && !onAir && viewSettled)) {
      heldUnrouted = false
      platform.overlayRoute(VIEWFINDER_ROUTED)
    }
  }

  private fun point(targets: OverlayTargets) {
    if (targets == aimed) return
    aimed = targets
    platform.overlayTargets(targets)
  }

  companion object {
    /**
     * Review 1, m4, fix round 2: how long the preview view is shown before the Hold's hand-over. The view sets its preview
     * as its surface is made, at once after it attaches, and a set waits at most 500 ms for the processor's input
     * (`OverlayProcessor.GL_WAIT_MS`) before it falls back direct; 2 s is past both, four publishes on.
     */
    const val VIEW_SETTLE_MS = 2_000L
  }
}
