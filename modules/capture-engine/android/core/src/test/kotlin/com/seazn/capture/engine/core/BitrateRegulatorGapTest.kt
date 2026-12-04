package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * RootEncoder copy, item 2 (owner, 2026-12-02): RootEncoder 2.8.2's `QueueAwareBitrateAdapter` raises after 4 clean
 * seconds, each raise closing 25% of the gap to its ceiling and never less than 5%. Ours takes the step and the cadence
 * and keeps every rule of its own (AGENTS §8, N53, N65): the raise's aim is what already bounds it (the 3000k ceiling,
 * 80% of a failed rate within its hold, N65's room), the smallest raise stays 100k, and a cut still waits 30 s. Every
 * number here is worked by hand from that rule (whole b/s, rounded down), never read back from the code.
 */
class BitrateRegulatorGapTest {
  private val latency = 2_000

  private fun reading(egress: Long? = 4_000_000) = LinkSample(0, 0, 50, null, egress, bytes = 0)

  /** The targets each raise reached, and when, one clean reading a second from [fromMs] to [toMs]. */
  private fun raises(start: Regulation, fromMs: Long, toMs: Long): List<Pair<Long, Int>> {
    var state = start
    val seen = mutableListOf<Pair<Long, Int>>()
    for (t in fromMs..toMs step 1_000) {
      val before = state.targetBps
      state = BitrateRegulator.next(state, reading(), t, Transport.SRT, latency)
      if (state.targetBps != before) seen += t to state.targetBps
    }
    return seen
  }

  @Test
  fun `from the start rate each raise closes a quarter of the gap to 3000k, every 4 clean seconds`() {
    // 1_500_000 + (3_000_000 − 1_500_000) × 25% = 1_875_000 at 5 s (the clean interval began at 1 s); then
    // 1_875_000 + 281_250 = 2_156_250; + 210_937 = 2_367_187; + 158_203 = 2_525_390; then 5% binds (126_269 > 118_652):
    // 2_651_659; 2_784_241; 2_923_453; and 3_069_625 held to the ceiling, at 33 s, where today's 20% per 10 s is at 41 s.
    val expected =
      listOf(5_000L to 1_875_000, 9_000L to 2_156_250, 13_000L to 2_367_187, 17_000L to 2_525_390, 21_000L to 2_651_659, 25_000L to 2_784_241, 29_000L to 2_923_453, 33_000L to 3_000_000)
    assertEquals(expected, raises(BitrateRegulator.sessionStarted(), 1_000, 120_000), "and nothing after the ceiling")
  }

  @Test
  fun `from the floor a carrying link reaches 3000k in 10 raises, 40 s, where 20 percent per 10 s took 100 s`() {
    // Owner, 2026-10-27: "make sure that do we reach that always 3000k". 500_000 + 2_500_000 × 25% = 1_125_000, then
    // 1_593_750, 1_945_312, 2_208_984, 2_406_738, 2_555_053 (the gap's 25% still binds), 2_682_805, 2_816_945, 2_957_792
    // (5% binds from 2_555_053), and 3_000_000.
    val steps = listOf(1_125_000, 1_593_750, 1_945_312, 2_208_984, 2_406_738, 2_555_053, 2_682_805, 2_816_945, 2_957_792, 3_000_000)
    assertEquals((0 until 10).map { 5_000L + it * 4_000L }.zip(steps), raises(Regulation(Encode.FLOOR_BPS), 1_000, 200_000))
  }

  @Test
  fun `the step is the largest of a quarter of the gap, 5 percent of the target and 100k`() {
    // The aim is the ceiling here. A quarter of the gap: 1_500_000 → 375_000. 5%: 2_800_000 → 140_000 (the gap's 50_000).
    assertEquals(375_000, BitrateRegulator.raiseStepBps(1_500_000, Encode.CEILING_BPS))
    assertEquals(140_000, BitrateRegulator.raiseStepBps(2_800_000, Encode.CEILING_BPS))
    // Conflict C2-1, ours wins: 100k, where the gap's 75_000 and 5%'s 50_000 are both under it.
    assertEquals(100_000, BitrateRegulator.raiseStepBps(1_000_000, 1_300_000))
    // An aim at or under the target leaves the least step: 5% of 2_600_000 is 130_000, over 100k.
    assertEquals(100_000, BitrateRegulator.raiseStepBps(1_300_000, 1_300_000))
    assertEquals(130_000, BitrateRegulator.raiseStepBps(2_600_000, 1_000_000))
  }

  @Test
  fun `a low cap aims the gap for its hold and 5 min after, N53's repeat window, though it caps only for the hold (C2-5)`() {
    // 1_000_000 failed at 0: a cap of 800_000, under two floors, so it holds raises 60 s (N53), and a failure from 60 s to
    // 360 s is a repeat. From 60 s the raise may pass the cap, but its gap is measured to it until 360 s, so the probe is
    // the least step, not a quarter of the way to 3000k. At 360 s the aim is the ceiling.
    val state = Regulation(800_000, failed = FailedRate(1_000_000, 0))
    assertEquals(800_000, BitrateRegulator.raiseCap(state, 59_999))
    assertEquals(Encode.CEILING_BPS, BitrateRegulator.raiseCap(state, 60_000))
    assertEquals(800_000, BitrateRegulator.raiseAim(state, 60_000))
    assertEquals(800_000, BitrateRegulator.raiseAim(state, 359_999))
    assertEquals(Encode.CEILING_BPS, BitrateRegulator.raiseAim(state, 360_000))
    // A repeat's longer hold (120 s) moves the window with it: to 420 s.
    val repeated = Regulation(800_000, failed = FailedRate(1_000_000, 0, repeats = 1))
    assertEquals(800_000, BitrateRegulator.raiseAim(repeated, 419_999))
    assertEquals(Encode.CEILING_BPS, BitrateRegulator.raiseAim(repeated, 420_000))
    // A cap of two floors or more aims for its 5-min hold only, as it caps: 1_500_000 failed, a cap of 1_200_000.
    val high = Regulation(800_000, failed = FailedRate(1_500_000, 0))
    assertEquals(1_200_000, BitrateRegulator.raiseAim(high, 299_999))
    assertEquals(Encode.CEILING_BPS, BitrateRegulator.raiseAim(high, 300_000))
    // The raise itself at 61 s: 800_000 + 100_000, where the ceiling's gap would have given 800_000 + 550_000.
    val raised = BitrateRegulator.regulate(state.copy(cleanSinceMs = 50_000), reading(), 61_000, Transport.SRT, latency)
    assertEquals(BitrateMove.RAISE, raised.move)
    assertEquals(900_000, raised.state.targetBps)
  }

  @Test
  fun `the aim is also N65's room within a minute of a cut`() {
    // A cut at 0, a clean carry of 1_200_000 at 1 s: the room is 1_200_000 × 90% = 1_080_000, under the ceiling.
    val state = Regulation(700_000, lastCutAtMs = 0, carried = listOf(Carried(1_000, 1_200_000)))
    assertEquals(1_080_000, BitrateRegulator.raiseAim(state, 30_000))
    assertEquals(Encode.CEILING_BPS, BitrateRegulator.raiseAim(state, 60_000))
  }

  @Test
  fun `a raise is due 4 clean seconds after the clean interval began, not before`() {
    val start = BitrateRegulator.sessionStarted()
    assertEquals(emptyList(), raises(start, 1_000, 4_000))
    assertEquals(listOf(5_000L to 1_875_000), raises(start, 1_000, 5_000))
  }

  @Test
  fun `after a cut the gap closes on 80 percent of the failed rate, and the 30 s wait stands`() {
    // F-P5-7's cap: 1_752_000 × 80% = 1_401_600. The cut at 0 holds raises to 30 s (conflict C2-3, ours wins), though
    // the link has been clean since 1 s: 1_000_000 + max(401_600 × 25% = 100_400, 50_000, 100_000) = 1_100_400 at 30 s,
    // then 1_200_400, 1_300_400, 1_400_400 (100k binds), then 1_401_600, held to the cap.
    val start = Regulation(1_000_000, lastCutAtMs = 0, failed = FailedRate(1_752_000, 0))
    assertEquals(emptyList(), raises(start, 1_000, 29_000), "a cut waits 30 s")
    val expected = listOf(30_000L to 1_100_400, 34_000L to 1_200_400, 38_000L to 1_300_400, 42_000L to 1_400_400, 46_000L to 1_401_600)
    assertEquals(expected, raises(start, 1_000, 200_000))
  }

  /**
   * Review 1, m7, ruling C2-6: a cut is still sized from the last 10 clean readings, 10 s at one a second, as before the
   * 4 s cadence; it now may hold three targets of a climb, not two. Each reading carries the egress expected of the target
   * it was read at, (target + 128_000) × 115 / 100: 1_872_200 at 1_500_000 (1 s to 5 s), 2_303_450 at 1_875_000 (6 s to
   * 9 s), 2_626_887 at 2_156_250 (10 s). A backlog at 11 s: a quarter off is 1_617_187; the egress sizing, the mean
   * (5 × 1_872_200 + 4 × 2_303_450 + 2_626_887) / 10 = 2_120_168, × 80 / 115 = 1_474_899, less 128_000, is 1_346_899,
   * the deeper, so it binds: what the link carried cleanly in the last 10 s.
   */
  @Test
  fun `a cut right after a 4 s climb is sized from the last 10 s of clean egress, three targets of it (C2-6)`() {
    var state = BitrateRegulator.sessionStarted()
    for (t in 1_000L..10_000L step 1_000) {
      state = BitrateRegulator.next(state, reading(egress = Encode.expectedEgressBps(state.targetBps)), t, Transport.SRT, latency)
    }
    assertEquals(2_156_250, state.targetBps)
    val backlog = LinkSample(0, 0, 1_200, null, Encode.expectedEgressBps(state.targetBps), bytes = 0)
    assertEquals(1_346_899, BitrateRegulator.next(state, backlog, 11_000, Transport.SRT, latency).targetBps)
  }

  @Test
  fun `a quiet picture still holds, since the 4 s interval must pass the tested gate`() {
    // F-P5-7's gate at 1_500_000: (1_500_000 + 128_000) × 1.15 × 0.7 = 1_310_540, rounded up.
    var state = BitrateRegulator.sessionStarted()
    for (t in 1_000L..60_000L step 1_000) state = BitrateRegulator.next(state, reading(egress = 1_310_539), t, Transport.SRT, latency)
    assertEquals(1_500_000, state.targetBps)
    var tested = BitrateRegulator.sessionStarted()
    for (t in 1_000L..5_000L step 1_000) tested = BitrateRegulator.next(tested, reading(egress = 1_310_540), t, Transport.SRT, latency)
    assertEquals(1_875_000, tested.targetBps)
  }
}
