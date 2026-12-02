package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N65 (R-SRRA, build 1549, 2026-12-01): VBR overshot the encoder's target 1.4-1.6 times (the tap: 1.35M gave about
 * 1.84 Mb/s, 1.8M 2.6-3.0, 0.5M about 0.8), so a 1.8M target choked a link that carried 3.2 Mb/s. The regulator's target
 * is now the desired output, what should go out, and the encoder is asked that over the measured ratio of its output to
 * its target. Every number is worked by hand: ratios in thousandths, each settled reading moving it half the way to a
 * sample over it and a tenth of the way to one under it (fix round 1, review item 1; integer division, toward zero), and
 * a re-ask when the target it would ask is 5% or more from the one it has.
 */
class BitrateRegulatorOvershootTest {
  private val latency = 2_000

  private fun reading(media: Long?, egress: Long? = 4_000_000, buffer: Int? = 50, dropped: Long = 0) =
    LinkSample(dropped, 0, buffer, null, egress, bytes = 0, mediaBps = media)

  private fun regulated(state: Regulation, sample: LinkSample, nowMs: Long, flowing: Boolean = true, transport: Transport = Transport.SRT) =
    BitrateRegulator.regulate(state, sample, nowMs, transport, latency, measurable = flowing)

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
  fun `N65 a settled reading over the ratio moves it half the way to its sample, and a 5 percent change re-asks`() {
    // Asked 1_000_000, settled since 0. 1_080_000 of media is a sample of 1_080: 1_000 + 80 × 50 / 100 = 1_040. It would
    // ask 1_000_000_000 / 1_040 = 961_538, 38_462 off, under 5% of 1_000_000 (50_000): the encoder keeps 1_000_000.
    val first = regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 1_080_000), 5_000)
    assertEquals(1_040, first.state.ratioPermille)
    assertEquals(1_000_000, first.state.askedBps)
    assertNull(first.move)
    // 1_040 + 40 × 50 / 100 = 1_060; 1_000_000_000 / 1_060 = 943_396, 56_604 off: asked, and said as overshoot.
    val second = regulated(first.state, reading(media = 1_080_000), 6_000)
    assertEquals(1_060, second.state.ratioPermille)
    assertEquals(943_396, second.state.askedBps)
    assertEquals(6_000L, second.state.settleFromMs)
    assertEquals(BitrateMove.OVERSHOOT, second.move)
    assertEquals(1_000_000, second.state.targetBps, "the desired output did not move")
  }

  @Test
  fun `N65 fix round 1 - a quiet picture turning busy closes most of the gap in two settled samples`() {
    // Review item 1: the encoder now sends 1.5 times its target, and the ratio was 1.15 from a quieter picture. 1_500_000
    // of output is asked 1_500_000_000 / 1_150 = 1_304_347, which sends 1_956_520 (1.30 times). A failed 1_875_000
    // caps raises at 1_500_000, so only the ratio moves.
    val failed = FailedRate(1_875_000, 0)
    fun busy(state: Regulation, nowMs: Long) = regulated(state, reading(media = state.askedBps.toLong() * 3 / 2), nowMs)
    val start = Regulation(1_500_000, askedBps = 1_304_347, ratioPermille = 1_150, settleFromMs = 0, failed = failed)
    // 1_956_520_000 / 1_304_347 = 1_499.99: a sample of 1_499. 1_150 + 349 × 50 / 100 = 1_324, asking 1_132_930.
    val first = busy(start, 5_000)
    assertEquals(1_324, first.state.ratioPermille)
    assertEquals(1_132_930, first.state.askedBps)
    // The re-ask starts the 2 s: nothing at 6_000. At 7_000 the sample is 1_500: 1_324 + 176 × 50 / 100 = 1_412, asking
    // 1_062_322, which sends 1_593_483: within 10% of 1_500_000 after two settled samples.
    val second = busy(busy(first.state, 6_000).state, 7_000)
    assertEquals(1_412, second.state.ratioPermille)
    assertEquals(1_062_322, second.state.askedBps)
    assertTrue(second.state.askedBps.toLong() * 3 / 2 <= 1_650_000, "output ${second.state.askedBps.toLong() * 3 / 2}")
    // At 9_000: 1_412 + 88 × 50 / 100 = 1_456, 1_030_219, inside 5%; at 10_000 1_478; at 11_000 1_489 asks 1_007_387.
    var state = busy(busy(second.state, 8_000).state, 9_000).state
    assertEquals(1_456, state.ratioPermille)
    assertEquals(1_062_322, state.askedBps)
    state = busy(busy(state, 10_000).state, 11_000).state
    assertEquals(1_489, state.ratioPermille)
    assertEquals(1_007_387, state.askedBps)
  }

  @Test
  fun `N65 fix round 1 - a busy picture turning quiet relaxes the ratio a tenth at a time`() {
    // The other way, slow on purpose: the encoder now sends 1.15 times its 1_000_000, a sample of 1_150. 1_500 −
    // 350 × 10 / 100 = 1_465 asks 1_023_890, inside 5%; − 315 × 10 / 100 (31) = 1_434, 1_046_025, inside 5%; − 284 ×
    // 10 / 100 (28) = 1_406, 1_066_856: the first re-ask, three samples on, a little softer picture meanwhile.
    var state = Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = 0, failed = FailedRate(1_875_000, 0))
    val ratios = mutableListOf<Int>()
    val asked = mutableListOf<Int>()
    for (t in listOf(5_000L, 6_000L, 7_000L)) {
      state = regulated(state, reading(media = 1_150_000), t).state
      ratios += state.ratioPermille
      asked += state.askedBps
    }
    assertEquals(listOf(1_465, 1_434, 1_406), ratios)
    assertEquals(listOf(1_000_000, 1_000_000, 1_066_856), asked)
  }

  @Test
  fun `N65 a sample is held to 1_0 and 2_0 before it moves the ratio`() {
    // 3_000_000 over 1_000_000 is 3_000, held to 2_000: 1_000 + 1_000 × 50 / 100 = 1_500 (3_000 would make 2_000).
    assertEquals(1_500, regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 3_000_000), 5_000).state.ratioPermille)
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
    assertEquals(1_200, twoSeconds.state.ratioPermille, "2 s on, settled: 1_000 + 400 × 50 / 100")
    // 1_200 asks 1_000_000_000 / 1_200 = 833_333, a re-ask at 5_000 that starts it again: nothing at 6_000, a sample at
    // 7_000 of 1_400_000 over 833_333 = 1_680 (1_400_000_000 / 833_333 = 1_680.0006): 1_200 + 480 × 50 / 100 = 1_440.
    val reasked = regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 1_400_000), 5_000).state
    assertEquals(833_333, reasked.askedBps)
    assertEquals(1_200, regulated(reasked, reading(media = 1_400_000), 6_000).state.ratioPermille)
    assertEquals(1_440, regulated(reasked, reading(media = 1_400_000), 7_000).state.ratioPermille)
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
    assertEquals(1_200, regulated(back, reading(media = 1_400_000), 8_000).state.ratioPermille)
  }

  @Test
  fun `N65 fix round 1 - a second with frames and no bytes at the sink starts the 2 s again, as a frames gap does`() {
    // Review item 8: settled since 0, a reading of no media at 5_000 is the muxer's stall. Bytes at 6_000 start the
    // settle, so 7_000 takes no sample (a catch-up burst would otherwise be one) and 8_000 does: 1_000 + 400 × 50 / 100.
    val stalled = regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = 0), 5_000).state
    assertNull(stalled.settleFromMs)
    assertEquals(1_000, stalled.ratioPermille)
    val back = regulated(stalled, reading(media = 1_400_000), 6_000).state
    assertEquals(6_000L, back.settleFromMs)
    assertEquals(1_000, back.ratioPermille)
    assertEquals(1_000, regulated(back, reading(media = 1_400_000), 7_000).state.ratioPermille)
    assertEquals(1_200, regulated(back, reading(media = 1_400_000), 8_000).state.ratioPermille)
    // No count at all (RTMPS, a sink with none) is no stall: the settle stands.
    assertEquals(0L, regulated(Regulation(1_000_000, settleFromMs = 0), reading(media = null), 5_000).state.settleFromMs)
  }

  @Test
  fun `N65 fix round 1 - a move of the desired output that leaves the target asked where it was keeps the settle`() {
    // Review item 3: at a ratio of 2.0, 1_000_000 of output asks 500_000. Drops cut it to 500_000, which asks
    // 250_000, held to the floor: 500_000 again, so the encoder hears nothing and the settle begun at 4_500 stands.
    val state = Regulation(1_000_000, askedBps = 500_000, ratioPermille = 2_000, settleFromMs = 4_500)
    val cut = regulated(state, reading(media = 1_000_000, dropped = 10), 5_000)
    assertEquals(BitrateMove.DROPS, cut.move)
    assertEquals(500_000, cut.state.targetBps)
    assertEquals(500_000, cut.state.askedBps)
    assertEquals(4_500L, cut.state.settleFromMs)
  }

  @Test
  fun `N65 fix round 1 - the ratio's re-asks are said at most once a minute, with how many there were`() {
    // Review item 2: every re-ask reaches the encoder; the `overshoot` line is said as bitrate-held is, the first in
    // HELD_LINE_MS (60 s) with the count since the last one, this one included. With no reading, nothing but the ratio
    // moves the target asked: each state below asks 5% or more under the one before.
    fun reask(state: Regulation, desired: Int, nowMs: Long) =
      BitrateRegulator.regulate(state.copy(targetBps = desired), null, nowMs, Transport.SRT, latency)
    val first = BitrateRegulator.regulate(Regulation(950_000, askedBps = 1_000_000), null, 5_000, Transport.SRT, latency)
    assertEquals(BitrateMove.OVERSHOOT, first.move)
    assertEquals(1, first.overshoot)
    assertEquals(5_000L, first.state.overshootSaidAtMs)
    // 900_000 is 50_000 under 950_000 (5.3%), at 30_000: the encoder is asked it, and nothing is said.
    val second = reask(first.state, 900_000, 30_000)
    assertEquals(900_000, second.state.askedBps)
    assertNull(second.move)
    assertNull(second.overshoot)
    assertEquals(1, second.state.overshootAsks)
    // 59_999 ms after the line: still nothing said.
    val third = reask(second.state, 850_000, 64_999)
    assertEquals(850_000, third.state.askedBps)
    assertNull(third.move)
    assertEquals(2, third.state.overshootAsks)
    // A minute after the line: said, with the three re-asks since the last line.
    val fourth = reask(third.state, 800_000, 65_000)
    assertEquals(800_000, fourth.state.askedBps)
    assertEquals(BitrateMove.OVERSHOOT, fourth.move)
    assertEquals(3, fourth.overshoot)
    assertEquals(0, fourth.state.overshootAsks)
    assertEquals(65_000L, fourth.state.overshootSaidAtMs)
    // And the next minute starts from it.
    val fifth = reask(fourth.state, 760_000, 70_000)
    assertNull(fifth.move)
    assertEquals(1, fifth.state.overshootAsks)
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
      // Fix round 1: a re-ask is the target asked moving; its line is said at most once a minute.
      if (next.state.askedBps != state.askedBps) reasks += 1
      state = next.state
    }
    assertEquals(1_500_000, state.targetBps)
    // A sample is 1_500, or 1_499 when 1.5 × asked rounds down; half a gap of 1 rounds to nothing, and a tenth of 1 under
    // it too, so the ratio stops at 1_498 to 1_500 (fix round 1: a tenth of a rising gap stopped it at 1_490).
    assertTrue(state.ratioPermille in 1_498..1_500, "ratio ${state.ratioPermille}")
    // The encoder's target only falls, and stays within 5% of the one it would ask, 1_500_000_000 / 1_498 = 1_001_335
    // at most: under 1_001_335 / 0.95 = 1_054_036.8. So the output, 1.5 × asked, is 1_500_000 to 1_581_054.
    val output = state.askedBps.toLong() * 3 / 2
    assertTrue(output in 1_500_000L..1_581_054L, "output $output, asked ${state.askedBps}")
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
    val held = Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = 4_000, overshootAsks = 2, overshootSaidAtMs = 3_000)
    val attempt = BitrateRegulator.attemptStarted(held)
    assertEquals(1_500, attempt.ratioPermille)
    assertEquals(1_000_000, attempt.askedBps)
    assertNull(attempt.settleFromMs)
    // Fix round 1: the overshoot line's minute and count are kept, as bitrate-held's are.
    assertEquals(2, attempt.overshootAsks)
    assertEquals(3_000L, attempt.overshootSaidAtMs)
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
