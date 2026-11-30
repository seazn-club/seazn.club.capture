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
  private val page = "https://stg.seazn.club/overlay/fixtures/f1?host=phone&k=ovl-made-up-1"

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
  fun `a first page on air routes the viewfinder once, at the broadcast's end`() {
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

  @Test
  fun `a word from another Hold's host is not heard`() {
    driver.hold()
    driver.hold() // a Hold while one is held is the same host, as the glue makes none: still the first
    driver.publish(withPage, 0)
    driver.signal(2, PageSignal.Ready, withPage, 100)
    driver.signal(0, PageSignal.DisplayRefused, withPage, 100)
    assertEquals("LOADING", driver.word.name)
    driver.signal(1, PageSignal.Ready, withPage, 200)
    assertEquals("READY", driver.word.name)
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
