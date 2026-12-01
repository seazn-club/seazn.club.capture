package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * N65's room (owner direction, 2026-12-01: raise only when the output fits what the link has shown it carries): within
 * 60 s of a cut, a raise takes the output to no more than 90% of the most egress the link carried cleanly in the last
 * 60 s. Out of that window a raise probes, as F-P5-7 tests it, since a link that has failed nothing has shown no limit
 * above what it was offered. The room never holds a raise under two floors, N53's range, so recovery from the floor
 * is N53's alone. Every number is worked by hand.
 */
class BitrateRegulatorRoomTest {
  private val latency = 2_000

  private fun reading(egress: Long?, dropped: Long = 0, lost: Long = 0, buffer: Int? = 50) =
    LinkSample(dropped, lost, buffer, null, egress, bytes = 0)

  /** Clean readings of [egress] every second from [fromMs] to [toMs]: the last state, and each move with when. */
  private fun run(start: Regulation, fromMs: Long, toMs: Long, egress: Long) = run(start, fromMs, toMs) { egress }

  /** As [run], the egress of each reading [egress] of the state before it. */
  private fun run(start: Regulation, fromMs: Long, toMs: Long, egress: (Regulation) -> Long): Pair<Regulation, List<Pair<Long, Regulated>>> {
    var state = start
    val moves = mutableListOf<Pair<Long, Regulated>>()
    for (t in fromMs..toMs step 1_000) {
      val regulated = BitrateRegulator.regulate(state, reading(egress(state)), t, Transport.SRT, latency)
      if (regulated.move != null) moves += t to regulated
      state = regulated.state
    }
    return state to moves
  }

  @Test
  fun `N65 within 60 s of a cut, an output at 90 percent of the best clean carry gets no raise until the minute ends`() {
    // Cut at 0 to 1_200_000; clean from 1 s at 1_250_000 of egress. The cut's 30 s wait ends at 30_000; 90% of 1_250_000
    // is 1_125_000, under the output: nothing raises. At 60_000 the cut is a minute old and the raise probes: 20% of
    // 1_200_000 is 1_440_000, and the interval's mean 1_250_000 passes 1200k's gate, (1_200_000 + 128_000) × 115 / 100 ×
    // 70 / 100 = 1_069_040.
    val (_, moves) = run(Regulation(1_200_000, lastCutAtMs = 0), 1_000, 60_000, 1_250_000)
    assertEquals(listOf(60_000L to 1_440_000), moves.map { it.first to it.second.state.targetBps })
    assertEquals(BitrateMove.RAISE, moves.single().second.move)
  }

  @Test
  fun `N65 room above the output gives the raise, and caps it at 90 percent of the best clean carry`() {
    // The link carried 1_500_000 cleanly 5 s before the cut, 35 s before the raise at 30_000: inside the minute. The
    // step's 1_440_000 is over 90% of it, 1_350_000, so the raise is 1_350_000.
    val start = Regulation(1_200_000, lastCutAtMs = 0, carried = listOf(Carried(-5_000, 1_500_000)))
    val (_, moves) = run(start, 1_000, 30_000, 1_250_000)
    assertEquals(listOf(30_000L to 1_350_000), moves.map { it.first to it.second.state.targetBps })
    // With 1_700_000 carried, 90% is 1_530_000, over the step: the full 20%, 1_440_000.
    val roomy = Regulation(1_200_000, lastCutAtMs = 0, carried = listOf(Carried(-5_000, 1_700_000)))
    assertEquals(1_440_000, run(roomy, 1_000, 30_000, 1_250_000).first.targetBps)
  }

  @Test
  fun `N65 a carry older than the minute is no room`() {
    // The cut at 10_000 keeps the room to 70_000. 1_700_000 carried at −1_000 is 60 s old at the first reading, 59_000,
    // and goes; the raise falls due at 69_000 (10 s clean), where 90% of 1_250_000, 1_125_000, holds the output at
    // 1_200_000. At 70_000 the cut is a minute old and the raise probes. Kept, the old carry would raise at 69_000.
    val start = Regulation(1_200_000, lastCutAtMs = 10_000, carried = listOf(Carried(-1_000, 1_700_000)))
    val (_, moves) = run(start, 59_000, 70_000, 1_250_000)
    assertEquals(listOf(70_000L to 1_440_000), moves.map { it.first to it.second.state.targetBps })
  }

  @Test
  fun `N65 a reading with drops, loss or a backlog is carried by no one, and a clean one is`() {
    val start = Regulation(1_200_000, lastCutAtMs = 0)
    for (choke in listOf(reading(3_000_000, lost = 5), reading(3_000_000, dropped = 3), reading(3_000_000, buffer = 1_200))) {
      assertEquals(emptyList(), BitrateRegulator.regulate(start, choke, 40_000, Transport.SRT, latency).state.carried, "$choke")
    }
    assertEquals(listOf(Carried(40_000, 1_250_000)), BitrateRegulator.regulate(start, reading(1_250_000), 40_000, Transport.SRT, latency).state.carried)
    assertEquals(emptyList(), BitrateRegulator.regulate(start, reading(null), 40_000, Transport.SRT, latency).state.carried, "no egress")
  }

  @Test
  fun `N65 with no cut in the minute a raise probes, as F-P5-7 tests it`() {
    // Clean from 1 s at 1_250_000, no cut ever: the raise at 11_000 is 20% of 1_000_000, over 90% of what was carried.
    val (_, moves) = run(Regulation(1_000_000), 1_000, 11_000, 1_250_000)
    assertEquals(listOf(11_000L to 1_200_000), moves.map { it.first to it.second.state.targetBps })
  }

  /** The link carries the output and SRT's headers, 4% over it, at whatever the regulator asks. */
  private val follows = { state: Regulation -> state.targetBps.toLong() * 104 / 100 }

  @Test
  fun `N65 the room never holds a raise under two floors, so recovery from the floor is N53's`() {
    // A floor cut at 0; the link carries 520_000 at 500_000, and 90% of that, 468_000, is under the floor. N53's raises,
    // 30 s after the cut and 10 s apart, go: 600_000 (gate 505_540, carried 520_000), 720_000 (gate 586_040, carried
    // 624_000) and 864_000 (gate 682_640, carried 748_800), each under the room's least, two floors.
    val (state, moves) = run(Regulation(500_000, lastCutAtMs = 0), 1_000, 59_000, follows)
    assertEquals(listOf(30_000L to 600_000, 40_000L to 720_000, 50_000L to 864_000), moves.map { it.first to it.second.state.targetBps })
    assertEquals(864_000, state.targetBps)
  }

  @Test
  fun `N65 over two floors the room holds a raise to two floors when the link has carried less`() {
    // Cut at 0 to 900_000; the link carries 936_000, and 90% of that is 842_400. The raise at 30_000 would be 1_080_000:
    // the room holds it to its least, 1_000_000 (gate 900k: (900_000 + 128_000) × 115 / 100 × 70 / 100 = 827_540).
    val (_, moves) = run(Regulation(900_000, lastCutAtMs = 0), 1_000, 30_000, follows)
    assertEquals(listOf(30_000L to 1_000_000), moves.map { it.first to it.second.state.targetBps })
  }

  @Test
  fun `N65 a new network forgets what the old link carried`() {
    val reset = BitrateRegulator.newNetwork(Regulation(1_200_000, lastCutAtMs = 0, carried = listOf(Carried(-5_000, 1_500_000))))
    assertTrue(reset.carried.isEmpty())
  }

  @Test
  fun `N65 the carry is kept for a minute and no longer`() {
    // A clean reading at 70_000 drops the one at 10_000 (60 s old) and keeps the one at 10_001.
    val start = Regulation(1_200_000, carried = listOf(Carried(10_000, 1_000_000), Carried(10_001, 1_100_000)))
    val next = BitrateRegulator.regulate(start, reading(1_250_000), 70_000, Transport.SRT, latency).state
    assertEquals(listOf(Carried(10_001, 1_100_000), Carried(70_000, 1_250_000)), next.carried)
  }
}
