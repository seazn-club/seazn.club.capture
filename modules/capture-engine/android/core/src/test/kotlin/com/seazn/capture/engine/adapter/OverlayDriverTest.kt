package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.MachineRig
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.Phase
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.ScoreOverlay
import com.seazn.capture.engine.core.ScoreSource
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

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
    driver.signal(PageSignal.Ready, withPage, 100)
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
  fun `the outputs are handed over on a change only`() {
    driver.hold()
    driver.publish(withPage, 0)
    driver.signal(PageSignal.Ready, withPage, 100)
    driver.publish(withPage, 500)
    driver.publish(withPage, 1_000)
    assertEquals(listOf(OverlayTargets(preview = true, encoder = true)), platform.aims, "one hand-over for one change")
    driver.release()
    assertEquals(OverlayTargets.NONE, platform.aims.last())
    assertEquals(2, platform.aims.size)
  }
}
