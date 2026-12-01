package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N65 (R-SRRA, build 1549, 2026-12-01): VBR overshot the encoder's target 1.4-1.6 times (the tap: 1.35M gave about
 * 1.84 Mb/s, 1.8M 2.6-3.0, 0.5M about 0.8), so a 1.8M target choked a link that carried 3.2 Mb/s. The regulator's target
 * is now the desired output, what should go out, and the encoder is asked that over the measured ratio of its output to
 * its target. Every number is worked by hand: ratios in thousandths, each settled reading moving it a tenth of the way to
 * its sample (integer division), and a re-ask when the target it would ask is 5% or more from the one it has.
 */
class BitrateRegulatorOvershootTest {
  private val latency = 2_000

  private fun reading(media: Long?, egress: Long? = 4_000_000, buffer: Int? = 50, dropped: Long = 0) =
    LinkSample(dropped, 0, buffer, null, egress, bytes = 0, mediaBps = media)

  private fun regulated(state: Regulation, sample: LinkSample, nowMs: Long, flowing: Boolean = true, transport: Transport = Transport.SRT) =
    BitrateRegulator.regulate(state, sample, nowMs, transport, latency, framesFlowing = flowing)

  @Test
  fun `N65 the encoder is asked the desired output over the ratio, never under the floor`() {
    assertEquals(1_000_000, BitrateRegulator.askedFor(1_500_000, 1_500))
    // 3_000_000_000 / 1_400 = 2_142_857.1, rounded down.
    assertEquals(2_142_857, BitrateRegulator.askedFor(3_000_000, 1_400))
    assertEquals(1_500_000, BitrateRegulator.askedFor(1_500_000, 1_000))
    // 600_000 / 1.5 = 400_000, under the floor: the floor is the picture's, so the encoder is never asked for less.
    assertEquals(500_000, BitrateRegulator.askedFor(600_000, 1_500))
    assertEquals(500_000, BitrateRegulator.askedFor(500_000, 2_000))
  }

  @Test
  fun `N65 each settled reading moves the ratio a tenth of the way to its sample, and a 5 percent change re-asks`() {
    // Asked 1_000_000, settled since 0. 1_400_000 of media is a sample of 1_400: 1_000 + 400 × 10 / 100 = 1_040. It would
    // ask 1_000_000_000 / 1_040 = 961_538, 38_462 off, under 5% of 1_000_000 (50_000): the encoder keeps 1_000_000.
    val first = regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 1_400_000), 5_000)
    assertEquals(1_040, first.state.ratioPermille)
    assertEquals(1_000_000, first.state.askedBps)
    assertNull(first.move)
    // 1_040 + 360 × 10 / 100 = 1_076; 1_000_000_000 / 1_076 = 929_368, 70_632 off: asked, and said as overshoot.
    val second = regulated(first.state, reading(media = 1_400_000), 6_000)
    assertEquals(1_076, second.state.ratioPermille)
    assertEquals(929_368, second.state.askedBps)
    assertEquals(6_000L, second.state.settleFromMs)
    assertEquals(BitrateMove.OVERSHOOT, second.move)
    assertEquals(1_000_000, second.state.targetBps, "the desired output did not move")
  }

  @Test
  fun `N65 a sample is held to 1_0 and 2_0 before it moves the ratio`() {
    // 3_000_000 over 1_000_000 is 3_000, held to 2_000: 1_000 + 1_000 × 10 / 100 = 1_100 (3_000 would make 1_200).
    assertEquals(1_100, regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 3_000_000), 5_000).state.ratioPermille)
    // 500_000 over 1_000_000 is 500, held to 1_000: 1_500 − 500 × 10 / 100 = 1_450 (500 would make 1_400).
    val quiet = Regulation(1_000_000, settleFromMs = 0, ratioPermille = 1_500)
    assertEquals(1_450, regulated(quiet, reading(media = 500_000), 5_000).state.ratioPermille)
  }

  @Test
  fun `N65 no sample within 2 s of the encoder's target changing, and the first reading after it starts the 2 s`() {
    val unseen = regulated(Regulation(1_000_000), reading(media = 1_400_000), 5_000)
    assertEquals(1_000, unseen.state.ratioPermille, "a target no reading has seen yet")
    assertEquals(5_000L, unseen.state.settleFromMs)
    val oneSecond = regulated(unseen.state, reading(media = 1_400_000), 6_000)
    assertEquals(1_000, oneSecond.state.ratioPermille)
    val twoSeconds = regulated(oneSecond.state, reading(media = 1_400_000), 7_000)
    assertEquals(1_040, twoSeconds.state.ratioPermille, "2 s on, settled")
    // The re-ask at 6_000 above starts it again: nothing at 7_000, a sample at 8_000.
    val reasked = regulated(regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 1_400_000), 5_000).state, reading(media = 1_400_000), 6_000).state
    assertEquals(1_076, regulated(reasked, reading(media = 1_400_000), 7_000).state.ratioPermille)
    // At 8_000 the sample is 1_400_000 over 929_368 = 1_506 (1_400_000_000 / 929_368 = 1_506.4): 1_076 + 430 / 10 = 1_119.
    assertEquals(1_119, regulated(reasked, reading(media = 1_400_000), 8_000).state.ratioPermille)
  }

  @Test
  fun `N65 a reading with no frames flowing, or no media count, leaves the ratio where it was`() {
    val settled = Regulation(1_000_000, settleFromMs = 0)
    assertEquals(1_000, regulated(settled, reading(media = 1_400_000), 5_000, flowing = false).state.ratioPermille, "a frames gap or the slate")
    assertEquals(1_000, regulated(settled, reading(media = null), 5_000).state.ratioPermille, "no count")
    val rtmps = regulated(settled, reading(media = null, buffer = null), 5_000, transport = Transport.RTMPS)
    assertEquals(1_000, rtmps.state.ratioPermille, "RTMPS has none")
    assertEquals(1_000_000, rtmps.state.askedBps)
    // A second with frames flowing but nothing reaching the sink is the muxer's stall, not the encoder's ratio: from
    // 1_500 a sample of 0, held to 1_000, would make 1_450.
    val busy = Regulation(1_000_000, ratioPermille = 1_500, askedBps = 666_666, settleFromMs = 0)
    assertEquals(1_500, regulated(busy, reading(media = 0), 5_000).state.ratioPermille, "no bytes")
  }

  @Test
  fun `N65 frames coming back after a gap start the 2 s again, as a target change does`() {
    // Settled since 0. A gap at 5_000; frames at 6_000 start the settle, so 7_000 takes no sample and 8_000 does.
    val gap = regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 1_400_000), 5_000, flowing = false).state
    assertNull(gap.settleFromMs)
    val back = regulated(gap, reading(media = 1_400_000), 6_000).state
    assertEquals(6_000L, back.settleFromMs)
    assertEquals(1_000, regulated(back, reading(media = 1_400_000), 7_000).state.ratioPermille)
    assertEquals(1_040, regulated(back, reading(media = 1_400_000), 8_000).state.ratioPermille)
  }

  @Test
  fun `N65 a ratio-only change re-asks at 5 percent off, and not under it`() {
    // The target it would ask is the desired output itself (ratio 1_000). 1_000_000 to 950_000 is 50_000 off: 5%.
    val at = regulated(Regulation(950_000, askedBps = 1_000_000, settleFromMs = 0), reading(media = null), 5_000)
    assertEquals(950_000, at.state.askedBps)
    assertEquals(5_000L, at.state.settleFromMs)
    assertEquals(BitrateMove.OVERSHOOT, at.move)
    val under = regulated(Regulation(950_001, askedBps = 1_000_000, settleFromMs = 0), reading(media = null), 5_000)
    assertEquals(1_000_000, under.state.askedBps)
    assertEquals(0L, under.state.settleFromMs)
    assertNull(under.move)
  }

  @Test
  fun `N65 a move of the desired output asks the encoder exactly, inside the 5 percent too`() {
    // 3_010_000 is brought to the ceiling: 3_000_000_000 / 1_250 = 2_400_000, 8_000 from 2_408_000, under 5%, and asked.
    val clamped = regulated(Regulation(3_010_000, askedBps = 2_408_000, ratioPermille = 1_250, settleFromMs = 0), reading(media = null), 5_000)
    assertEquals(BitrateMove.CLAMP, clamped.move)
    assertEquals(2_400_000, clamped.state.askedBps)
    assertEquals(5_000L, clamped.state.settleFromMs)
  }

  @Test
  fun `N65 a cut acts on the desired output, and the rate that failed is the output`() {
    val start = Regulation(3_000_000, askedBps = 2_000_000, ratioPermille = 1_500, settleFromMs = 0)
    val cut = regulated(start, reading(media = 3_000_000, dropped = 10), 5_000)
    assertEquals(BitrateMove.DROPS, cut.move)
    assertEquals(1_500_000, cut.state.targetBps)
    assertEquals(1_000_000, cut.state.askedBps)
    assertEquals(FailedRate(3_000_000, 5_000), cut.state.failed)
  }

  @Test
  fun `N65 a raise acts on the desired output, and the encoder is asked it over the ratio`() {
    // Clean from 1 s with 1_500_000 of media at 1_000_000 asked (a sample of 1_500, the ratio's own) and 1_600_000 of
    // egress, over 1500k's gate of 1_310_540. The raise at 11 s: 1_800_000, asked 1_800_000_000 / 1_500 = 1_200_000.
    var state = Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = 0)
    var last: Regulated? = null
    for (t in 1_000L..11_000L step 1_000) {
      last = regulated(state, reading(media = 1_500_000, egress = 1_600_000), t)
      state = last.state
    }
    assertEquals(BitrateMove.RAISE, last?.move)
    assertEquals(1_800_000, state.targetBps)
    assertEquals(1_200_000, state.askedBps)
    assertEquals(1_500, state.ratioPermille)
  }

  @Test
  fun `N65 steady 1_5x output - the encoder is asked the desired output over 1_5, within the 5 percent band`() {
    // The encoder sends 1.5 times whatever it is asked. A failed 1_875_000 caps raises at 1_500_000 for 5 min, so the
    // desired output stays 1_500_000 and only the ratio moves. Two minutes of readings.
    var state = Regulation(1_500_000, failed = FailedRate(1_875_000, 0))
    var reasks = 0
    for (t in 1_000L..120_000L step 1_000) {
      val media = state.askedBps.toLong() * 3 / 2
      val next = regulated(state, reading(media = media, egress = media), t)
      if (next.move == BitrateMove.OVERSHOOT) reasks += 1
      state = next.state
    }
    assertEquals(1_500_000, state.targetBps)
    // A sample is 1_500, or 1_499 when 1.5 × asked rounds down; a tenth of a gap under 10 rounds to nothing.
    assertTrue(state.ratioPermille in 1_490..1_500, "ratio ${state.ratioPermille}")
    // The encoder's target only falls, and stays within 5% of the one it would ask, 1_500_000_000 / 1_490 = 1_006_711
    // at most: under 1_006_711 / 0.95 = 1_059_696. So the output, 1.5 × asked, is 1_500_000 to 1_589_544.
    val output = state.askedBps.toLong() * 3 / 2
    assertTrue(output in 1_500_000L..1_589_544L, "output $output, asked ${state.askedBps}")
    // From 1_500_000 to 1_000_000 in steps of at least 5%: 0.95^8 = 0.66 is past 2/3, so 8 at most.
    assertTrue(reasks in 1..8, "re-asks $reasks")
  }

  @Test
  fun `N65 a quieter picture lowers the ratio and asks the encoder for more again`() {
    // From 1.5 to 1.0: the encoder now sends what it is asked. A minute later a tenth of the gap rounds to nothing, so the
    // ratio stops within 9 of 1_000 (1_009 − 1_000 = 9, × 10 / 100 = 0). The encoder's target only rises, and stays
    // within 5% of the one it would ask, 1_500_000_000 / 1_009 = 1_486_620 or more: over 1_486_620 / 1.05 = 1_415_828.
    var state = Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = 0, failed = FailedRate(1_875_000, 0))
    for (t in 1_000L..60_000L step 1_000) state = regulated(state, reading(media = state.askedBps.toLong(), egress = state.askedBps.toLong()), t).state
    assertTrue(state.ratioPermille in 1_000..1_009, "ratio ${state.ratioPermille}")
    assertTrue(state.askedBps in 1_415_829..1_500_000, "asked ${state.askedBps}")
  }

  @Test
  fun `N65 with no media measured the encoder is asked the desired output, as before`() {
    var state = BitrateRegulator.sessionStarted()
    for (t in 1_000L..60_000L step 1_000) {
      state = regulated(state, reading(media = null), t).state
      assertEquals(state.targetBps, state.askedBps, "at $t")
    }
    assertEquals(1_000, state.ratioPermille)
  }

  @Test
  fun `N65 a drop keeps the ratio, and the encoder is asked the moved output over it`() {
    // A failing link halves 2_400_000 to 1_200_000: asked 800_000. A clean one restores 1_500_000: asked 1_000_000.
    val failing = BitrateRegulator.afterDrop(Regulation(2_400_000, askedBps = 1_600_000, ratioPermille = 1_500, settleFromMs = 0, failingAtMs = 9_000), 10_000)
    assertEquals(1_200_000, failing.targetBps)
    assertEquals(800_000, failing.askedBps)
    assertEquals(1_500, failing.ratioPermille)
    val clean = BitrateRegulator.afterDrop(Regulation(750_000, askedBps = 500_000, ratioPermille = 1_500, settleFromMs = 0, healthyTargetBps = 1_500_000), 10_000)
    assertEquals(1_000_000, clean.askedBps)
    assertNull(clean.settleFromMs, "the next attempt's first reading starts the 2 s")
  }

  @Test
  fun `N65 a new attempt and a new network keep the ratio, and start the 2 s again`() {
    val held = Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = 4_000)
    val attempt = BitrateRegulator.attemptStarted(held)
    assertEquals(1_500, attempt.ratioPermille)
    assertEquals(1_000_000, attempt.askedBps)
    assertNull(attempt.settleFromMs)
    // The floor restarts at the start rate on a new network: 1_500_000 over 1.5.
    val network = BitrateRegulator.newNetwork(Regulation(500_000, askedBps = 500_000, ratioPermille = 1_500, settleFromMs = 4_000, lastCutAtMs = 1))
    assertEquals(1_500_000, network.targetBps)
    assertEquals(1_000_000, network.askedBps)
    assertEquals(1_500, network.ratioPermille)
    assertNull(network.settleFromMs)
  }

  @Test
  fun `N65 a connect asks the encoder exactly, wherever the 5 percent band left it`() {
    // 1_500_000 over 1.5 is 1_000_000; 1_050_000 is inside the band, and a connect asks afresh.
    assertEquals(1_000_000, BitrateRegulator.connecting(Regulation(1_500_000, askedBps = 1_050_000, ratioPermille = 1_500)).askedBps)
    assertEquals(500_000, BitrateRegulator.connecting(Regulation(500_000, askedBps = 1_500_000)).askedBps)
  }

  @Test
  fun `N65 a drop that leaves the output where it was leaves the encoder's target where it was`() {
    // A clean link's drop restores 1_500_000, where it was: 1_050_000 stands, inside 5% of 1_000_000, until a connect.
    val kept = BitrateRegulator.afterDrop(Regulation(1_500_000, askedBps = 1_050_000, ratioPermille = 1_500, settleFromMs = 0), 10_000)
    assertEquals(1_050_000, kept.askedBps)
    assertNull(kept.settleFromMs)
  }

  @Test
  fun `N65 a session starts at 1_0, asking the encoder its start rate`() {
    val started = BitrateRegulator.sessionStarted()
    assertEquals(1_000, started.ratioPermille)
    assertEquals(Encode.START_BPS, started.askedBps)
  }

  @Test
  fun `N65 the overshoot word`() {
    assertEquals("overshoot", BitrateMove.OVERSHOOT.wire)
  }
}
