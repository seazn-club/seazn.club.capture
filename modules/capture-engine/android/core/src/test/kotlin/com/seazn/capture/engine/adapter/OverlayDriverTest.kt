package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.BroadcastDescriptor
import com.seazn.capture.engine.core.Configs
import com.seazn.capture.engine.core.MachineRig
import com.seazn.capture.engine.core.holdsBroadcast
import com.seazn.capture.engine.core.pairing
import com.seazn.capture.engine.core.withPairing
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.Phase
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.ScoreOverlay
import com.seazn.capture.engine.core.ScoreSource
import com.seazn.capture.engine.core.ViewfinderRestart
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Stage A, Task 7: [OverlayDriver]'s own rules, where the engine never reaches them in order (BridgeCoreOverlayTest
 * drives it through the engine): a new pairing always starts with no waiting fields, so the config passes through
 * "no page" before its page, which hides whether the driver itself starts afresh, feeds the policy on a change only, or
 * stays quiet with no host. Here a phase is held with its page from the first publish.
 */
class OverlayDriverTest {
  private val platform = RecordingPlatform()
  private val protected = mutableListOf<String>()
  private val lines = mutableListOf<RecordEntry>()
  private val driver = OverlayDriver(platform, { lines += it }) { protected += it }

  /** Made up (AGENTS §13): a staging page that belongs to nothing. */
  private val page = "https://stg.seaznsports.com/overlay/fixtures/f1?host=phone&k=ovl-made-up-1"

  private val withPage: Phase =
    assertIs<Phase.Paired>(MachineRig().paired().phase).let { paired ->
      paired.copy(pairing = paired.pairing.copy(waiting = paired.pairing.waiting.copy(scoreOverlay = ScoreOverlay(ScoreSource.PHONE, page))))
    }

  private fun loads() = platform.orders.filterIsInstance<PageOrder.Load>().map { it.url }

  @Test
  fun `no page is asked for before the pairing's host exists`() {
    driver.publish(withPage, 0)
    driver.publish(withPage, 500)
    assertEquals(emptyList(), loads(), "a load with no host would be lost")
    assertEquals("OFF", driver.word.name)
  }

  @Test
  fun `a Release starts the policy afresh, so the next host loads the same page again (carry 1)`() {
    driver.hold()
    driver.publish(withPage, 0)
    driver.signal(1, PageSignal.Ready, withPage, 100)
    assertEquals("READY", driver.word.name)
    driver.release()
    driver.hold()
    driver.publish(withPage, 1_000)
    assertEquals(listOf(page, page), loads(), "the released host's page went with it")
    assertEquals("LOADING", driver.word.name)
  }

  @Test
  fun `the page's URL is protected when first seen, and the policy is fed on a change only`() {
    driver.hold()
    driver.publish(withPage, 0)
    driver.publish(withPage, 500)
    driver.publish(withPage, 1_000)
    assertEquals(listOf(page), protected, "protected once, before any line could carry it")
    assertEquals(listOf(page), loads())
  }

  @Test
  fun `a first page on air hands the route over once, at the broadcast's end`() {
    val withOverlay = Configs.descriptor().let { BroadcastDescriptor(it.primary, it.fallback, it.holdWindowSeconds, it.playbackUrl, it.label, it.maxDurationMinutes, it.scoreUpdates, ScoreOverlay(ScoreSource.PHONE, page)) }
    val onAir = MachineRig(descriptor = withOverlay).armed().phase.let { it.withPairing(it.pairing!!.copy(waiting = it.pairing!!.waiting.copy(scoreOverlay = ScoreOverlay(ScoreSource.PHONE, page)))) }
    assertTrue(onAir.holdsBroadcast, "Arming holds the broadcast: $onAir")
    driver.hold()
    driver.publish(onAir, 0)
    driver.publish(onAir, 500)
    assertEquals(listOf(page), loads())
    assertEquals(emptyList(), platform.routes, "on air the viewfinder's route stays where it is")
    driver.publish(withPage, 1_000)
    driver.publish(withPage, 1_500)
    assertEquals(listOf(true), platform.routes, "applied once the broadcast is no longer held")
  }

  /**
   * Fix round 2: the glue's reroute is queued on Main and finds the phone on air if a route change was queued just
   * before Arming; it then does nothing (ViewfinderRestart). The broadcast's end hands the route over again, unchanged
   * or not, so that preview catches up then.
   */
  @Test
  fun `a broadcast's end hands the route over again, so a preview held off on air catches up`() {
    val withOverlay = Configs.descriptor().let { BroadcastDescriptor(it.primary, it.fallback, it.holdWindowSeconds, it.playbackUrl, it.label, it.maxDurationMinutes, it.scoreUpdates, ScoreOverlay(ScoreSource.PHONE, page)) }
    val onAir = MachineRig(descriptor = withOverlay).armed().phase.let { it.withPairing(it.pairing!!.copy(waiting = it.pairing!!.waiting.copy(scoreOverlay = ScoreOverlay(ScoreSource.PHONE, page)))) }
    driver.hold()
    driver.publish(withPage, 0)
    assertEquals(emptyList(), platform.routes, "routed from the start (RootEncoder copy, item 1), and no view shown")
    driver.publish(onAir, 500)
    driver.publish(onAir, 1_000)
    assertEquals(emptyList(), platform.routes, "nothing on air")
    driver.publish(withPage, 1_500)
    driver.publish(withPage, 2_000)
    assertEquals(listOf(true), platform.routes, "once at the end, and not again")
  }

  /**
   * RootEncoder copy, item 1 (owner, 2026-12-02): the viewfinder goes through our processor with or without a page, so on
   * air Home or a lock keeps the camera session (N59's open half). With no page ever held, the broadcast's end hands over
   * a routed viewfinder, never the camera's own.
   */
  @Test
  fun `with no page ever held the broadcast's end hands over a routed viewfinder`() {
    val plain = assertIs<Phase.Paired>(MachineRig().paired().phase)
    val onAir = MachineRig().armed().phase
    assertTrue(onAir.holdsBroadcast)
    driver.hold()
    driver.publish(plain, 0)
    driver.publish(onAir, 500)
    driver.publish(onAir, 1_000)
    assertEquals(emptyList(), platform.routes, "no hand-over before or on air")
    driver.publish(plain, 1_500)
    driver.publish(plain, 2_000)
    assertEquals(listOf(true), platform.routes, "routed at the end, with no page")
  }

  @Test
  fun `a page loaded and blanked off air never moves the route`() {
    val plain = assertIs<Phase.Paired>(MachineRig().paired().phase)
    driver.hold()
    driver.publish(withPage, 0)
    driver.signal(1, PageSignal.Ready, withPage, 100)
    driver.release()
    driver.publish(plain, 1_000)
    driver.hold()
    driver.publish(withPage, 1_500)
    driver.publish(plain, 2_000)
    assertEquals(emptyList(), platform.routes, "a page coming and going is no route change")
  }

  /**
   * Review 1, m4, fix round 2: a first preview set that fell back direct (its input not made within the processor's
   * 500 ms wait) was rerouted before air by a page's load while the route followed the page. A hand-over reaches a
   * preview only once a view surface is set (`ViewfinderRestart.steps`: none with no view given), and the view attaches
   * after the Hold (Paired, then Live Stream). So the Hold's hand-over waits for the view: the first publish off air
   * [OverlayDriver.VIEW_SETTLE_MS] after the preview view was shown, past its set and the 500 ms wait. Once per Hold.
   */
  @Test
  fun `the Hold's hand-over waits until the view has been shown 2 s, off air, and reaches a preview set direct`() {
    val plain = assertIs<Phase.Paired>(MachineRig().paired().phase)
    driver.hold()
    driver.publish(plain, 0)
    driver.publish(plain, 500)
    assertEquals(emptyList(), platform.routes, "no view yet: a hand-over now would find no preview to reroute")
    driver.publish(plain, 1_000, viewShown = true)
    driver.publish(plain, 1_500, viewShown = true)
    driver.publish(plain, 2_500, viewShown = true)
    assertEquals(emptyList(), platform.routes, "under 2 s since the view was shown: its set may still be waiting")
    driver.publish(plain, 3_000, viewShown = true)
    assertEquals(listOf(true), platform.routes, "2 s after the view was shown")
    // A preview the view set direct by then (given, started, set direct) is set again through the processor.
    val steps = ViewfinderRestart.steps(given = true, started = true, routed = false, routes = platform.routes.last(), onAir = false)
    assertEquals(listOf(ViewfinderRestart.Step.STOP, ViewfinderRestart.Step.SET, ViewfinderRestart.Step.START), steps)
    driver.publish(plain, 3_500, viewShown = false)
    driver.publish(plain, 4_000, viewShown = true)
    driver.publish(plain, 9_000, viewShown = true)
    assertEquals(listOf(true), platform.routes, "once per Hold")
    driver.release()
    driver.hold()
    driver.publish(plain, 10_000, viewShown = true)
    assertEquals(listOf(true, true), platform.routes, "a new Hold, a view shown long since: at once")
  }

  @Test
  fun `a Hold released inside the settle window, or before its view was shown, owes no hand-over after it`() {
    val plain = assertIs<Phase.Paired>(MachineRig().paired().phase)
    driver.hold()
    driver.publish(plain, 0, viewShown = true)
    driver.publish(plain, 1_500, viewShown = true)
    driver.release()
    driver.publish(plain, 2_500, viewShown = true)
    driver.publish(plain, 6_000, viewShown = true)
    assertEquals(emptyList(), platform.routes, "released inside the 2 s: no Hold is left to hand over")
    driver.hold()
    driver.release()
    driver.publish(plain, 9_000, viewShown = true)
    assertEquals(emptyList(), platform.routes, "released before its view was shown: nothing owed")
  }

  @Test
  fun `a view hidden before 2 s starts its count again, and on air nothing is handed over until the end`() {
    val plain = assertIs<Phase.Paired>(MachineRig().paired().phase)
    val onAir = MachineRig().armed().phase
    driver.hold()
    driver.publish(plain, 0, viewShown = true)
    driver.publish(plain, 1_500, viewShown = false)
    driver.publish(plain, 2_000, viewShown = true)
    driver.publish(plain, 3_500, viewShown = true)
    assertEquals(emptyList(), platform.routes, "shown again at 2 s: not 2 s yet")
    driver.publish(onAir, 4_000, viewShown = true)
    driver.publish(onAir, 9_000, viewShown = true)
    assertEquals(emptyList(), platform.routes, "never on air")
    driver.publish(plain, 9_500, viewShown = true)
    driver.publish(plain, 10_000, viewShown = true)
    assertEquals(listOf(true), platform.routes, "once, at the end, for the Hold and the broadcast both")
  }

  @Test
  fun `a word for another load than the one ordered last is not heard`() {
    driver.hold()
    driver.publish(withPage, 0)
    assertEquals(listOf(1L), platform.orders.filterIsInstance<PageOrder.Load>().map { it.epoch }, "the core numbers each load")
    driver.signal(2, PageSignal.Ready, withPage, 100)
    driver.signal(0, PageSignal.DisplayRefused, withPage, 100)
    assertEquals("LOADING", driver.word.name)
    driver.signal(1, PageSignal.Ready, withPage, 200)
    assertEquals("READY", driver.word.name)
    driver.release()
    driver.signal(1, PageSignal.DisplayRefused, withPage, 300)
    assertEquals("OFF", driver.word.name, "a released host serves no load: its late word is nobody's")
    driver.hold()
    driver.publish(withPage, 1_000)
    assertEquals(listOf(1L, 2L), platform.orders.filterIsInstance<PageOrder.Load>().map { it.epoch })
    driver.signal(1, PageSignal.Ready, withPage, 1_100)
    assertEquals("LOADING", driver.word.name, "the released host's load")
  }

  @Test
  fun `the outputs are handed over on a change only`() {
    driver.hold()
    driver.publish(withPage, 0)
    driver.signal(1, PageSignal.Ready, withPage, 100)
    driver.publish(withPage, 500)
    driver.publish(withPage, 1_000)
    assertEquals(listOf(OverlayTargets(preview = true, encoder = true)), platform.aims, "one hand-over for one change")
    driver.release()
    assertEquals(OverlayTargets.NONE, platform.aims.last())
    assertEquals(2, platform.aims.size)
  }
}
