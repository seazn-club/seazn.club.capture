package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Stage A: which outputs of the surface processor get the score quad, from the policy's decision. Expected values are
 * the spec's §6.2.1 table (phone: preview and video; server: preview only; nothing otherwise) and the Global
 * Constraints' stale rule (60 s stale removes the score from both outputs), never the code's.
 */
class OverlayTargetsTest {
  private val env = Environment.STAGING
  private val url = "https://stg.seazn.club/overlay/fixtures/f1?k=ovl-5a0c2e9d7b"
  private val waiting = OverlayFrom.Waiting(heldSid = null)

  private fun readyOut(source: ScoreSource): Pair<OverlayState, OverlayOut> {
    val (loading, _) = OverlayPolicy.onConfig(OverlayPolicy.initial(), ScoreOverlay(source, url), waiting, env, 0)
    return OverlayPolicy.onSignal(loading, PageSignal.Ready, 1_000)
  }

  @Test
  fun `server source targets preview only`() {
    assertEquals(OverlayTargets(preview = true, encoder = false), readyOut(ScoreSource.SERVER).second.targets())
  }

  @Test
  fun `phone ready targets both`() {
    assertEquals(OverlayTargets(preview = true, encoder = true), readyOut(ScoreSource.PHONE).second.targets())
  }

  @Test
  fun `removed targets none`() {
    val (ready, _) = readyOut(ScoreSource.PHONE)
    val (stale, staleOut) = OverlayPolicy.onSignal(ready, PageSignal.Stale, 2_000)
    // Still drawn while stale, until 60 s of it.
    assertEquals(OverlayTargets(preview = true, encoder = true), staleOut.targets())
    val (_, removed) = OverlayPolicy.onTick(stale, 2_000 + 60_000)
    assertEquals(OverlayTargets(preview = false, encoder = false), removed.targets())
    assertEquals(OverlayTargets.NONE, removed.targets())
  }

  @Test
  fun `loading targets none`() {
    val (_, loading) = OverlayPolicy.onConfig(OverlayPolicy.initial(), ScoreOverlay(ScoreSource.PHONE, url), waiting, env, 0)
    assertEquals(OverlayTargets(preview = false, encoder = false), loading.targets())
  }

  @Test
  fun `NONE draws on no output`() {
    assertEquals(OverlayTargets(preview = false, encoder = false), OverlayTargets.NONE)
    assertFalse(OverlayTargets.NONE.drawsOn(OverlayOutput.PREVIEW))
    assertFalse(OverlayTargets.NONE.drawsOn(OverlayOutput.ENCODER))
  }

  @Test
  fun `each output reads its own flag`() {
    val previewOnly = OverlayTargets(preview = true, encoder = false)
    assertTrue(previewOnly.drawsOn(OverlayOutput.PREVIEW))
    assertFalse(previewOnly.drawsOn(OverlayOutput.ENCODER))
    val encoderOnly = OverlayTargets(preview = false, encoder = true)
    assertFalse(encoderOnly.drawsOn(OverlayOutput.PREVIEW))
    assertTrue(encoderOnly.drawsOn(OverlayOutput.ENCODER))
  }
}

/**
 * Spec §6.2.4 and the controller's ruling 2 (Task 5): a quad that throws is dropped for that frame only, and only its
 * first throw in a processor's run is said, so a quad that throws every frame never writes a line a frame.
 */
class QuadFaultsTest {
  @Test
  fun `only the first throw of a run is said`() {
    val faults = QuadFaults()
    assertTrue(faults.onThrow())
    assertFalse(faults.onThrow())
    assertFalse(faults.onThrow())
    assertEquals(3, faults.count)
  }

  @Test
  fun `a new run says its first throw again`() {
    QuadFaults().onThrow()
    assertTrue(QuadFaults().onThrow())
  }

  @Test
  fun `no throw counts nothing`() {
    assertEquals(0, QuadFaults().count)
  }
}

/**
 * Every streamer makes two processors (the constructor's and the first config's), and a camera rebuild makes a new
 * streamer, while the overlay's source is the pairing's one: an old processor's detach, run late on its own GL thread,
 * must not take the overlay from the processor that attached after it.
 */
class LatestHolderTest {
  @Test
  fun `the holder that took it last releases it`() {
    val slot = LatestHolder<String>()
    slot.take("first")
    assertTrue(slot.release("first"))
  }

  @Test
  fun `a stale holder's late release is ignored`() {
    val slot = LatestHolder<String>()
    slot.take("old")
    slot.take("new")
    assertFalse(slot.release("old"))
    assertTrue(slot.release("new"))
  }

  @Test
  fun `a release is said once`() {
    val slot = LatestHolder<String>()
    slot.take("one")
    assertTrue(slot.release("one"))
    assertFalse(slot.release("one"))
  }

  @Test
  fun `nothing taken releases nothing`() {
    assertFalse(LatestHolder<String>().release("none"))
  }
}
