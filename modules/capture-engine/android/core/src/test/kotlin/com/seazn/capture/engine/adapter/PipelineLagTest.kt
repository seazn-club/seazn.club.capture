package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Stall fix D (the on-air stall diagnosis §4 D): the largest capture→endpoint lag of each wall-clock second, said once
 * that second is over and only when it passed 500 ms. A starved collector (a lock, a wake, a focus change) holds frames
 * and releases them in a burst; the burst's second carries the hold. Review M6: after 10 lines in a row, one per 10 s
 * (the largest lag since the last line, and how many seconds it covers) until a second under the limit, which is one
 * line saying it cleared, with the largest lag not yet said. Round 3 (the controller's): the cap is by time, so once 10
 * seconds in 60 passed the limit, in a row or not, it is one line per 10 s.
 */
class PipelineLagTest {
  private fun said(lagMs: Long) = RecordEntry("pipeline-lag", listOf("lagMs" to lagMs))

  /** Seconds [from] until [to] (exclusive), each with one frame of [lagMs] at its start: the lines said. */
  private fun PipelineLag.seconds(from: Long, to: Long, lagMs: (Long) -> Long): List<Pair<Long, RecordEntry>> =
    (from until to).mapNotNull { s -> frame(lagMs(s), s * 1_000)?.let { s to it } }
  @Test
  fun `a second whose largest lag passed 500 ms is said at the first frame of a later second`() {
    val lag = PipelineLag()
    assertNull(lag.frame(lagMs = 40, nowMs = 10_000))
    assertNull(lag.frame(lagMs = 1_800, nowMs = 10_400))
    assertNull(lag.frame(lagMs = 600, nowMs = 10_999), "the second is not over")
    assertEquals(said(1_800), lag.frame(lagMs = 30, nowMs = 11_000))
  }

  @Test
  fun `a second at or under 500 ms says nothing`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 500, nowMs = 10_000)
    assertNull(lag.frame(lagMs = 30, nowMs = 11_000))
    lag.frame(lagMs = 501, nowMs = 11_500)
    assertEquals(said(501), lag.frame(lagMs = 30, nowMs = 12_000))
  }

  @Test
  fun `a hold with no frames at all is said by the burst's own second`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 40, nowMs = 10_000)
    // Nothing for 2 s, then the held frames all at once.
    assertNull(lag.frame(lagMs = 2_000, nowMs = 12_100), "the quiet second before it was 40")
    assertNull(lag.frame(lagMs = 1_900, nowMs = 12_150))
    assertEquals(said(2_000), lag.frame(lagMs = 40, nowMs = 13_000))
  }

  @Test
  fun `each second is said once, and a new attempt forgets the second it was in`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 900, nowMs = 10_000)
    assertEquals(said(900), lag.frame(lagMs = 30, nowMs = 11_000))
    assertNull(lag.frame(lagMs = 30, nowMs = 12_000), "the 900 was said already")
    lag.frame(lagMs = 900, nowMs = 12_500)
    lag.newAttempt()
    assertNull(lag.frame(lagMs = 30, nowMs = 13_000), "the old attempt's second is gone")
  }

  @Test
  fun `after 10 lines in a row it says one per 10 s, then one line when it clears`() {
    val lag = PipelineLag()
    // Seconds 100 to 134 each lag 2,000 - s ms (falling, so each line's largest is its own); 135 is under the limit.
    val lines = lag.seconds(100, 137) { s -> if (s < 135) 2_000 - s else 30 }
    assertEquals((100L..109L).map { (it + 1) to said(2_000 - it) }, lines.take(10), "the first 10, each said at the next second")
    assertEquals(
      listOf(
        120L to RecordEntry("pipeline-lag", listOf("lagMs" to 1_890L, "count" to 10)),
        130L to RecordEntry("pipeline-lag", listOf("lagMs" to 1_880L, "count" to 10)),
        136L to RecordEntry("pipeline-lag", listOf("state" to "cleared", "count" to 35, "lagMs" to 1_870L)),
      ),
      lines.drop(10),
      "then 10 s apart, with the largest since the last line and its seconds, and the clear with the 5 s not yet said",
    )
    // A standing lag again within 60 s is capped from its first second: 10 s after the last line said, then each 10 s.
    val again = lag.seconds(137, 158) { 900 }
    assertEquals(
      listOf(
        140L to RecordEntry("pipeline-lag", listOf("lagMs" to 900L, "count" to 3)),
        150L to RecordEntry("pipeline-lag", listOf("lagMs" to 900L, "count" to 10)),
      ),
      again,
    )
  }

  @Test
  fun `a clear with nothing held says a lag of 0`() {
    val lag = PipelineLag()
    // 100 to 119 over, said at 101 to 110, then at 120 (for 110 to 119); 120 is under.
    val lines = lag.seconds(100, 122) { s -> if (s < 120) 900 else 30 }
    assertEquals(120L to RecordEntry("pipeline-lag", listOf("lagMs" to 900L, "count" to 10)), lines[10])
    assertEquals(121L to RecordEntry("pipeline-lag", listOf("state" to "cleared", "count" to 20, "lagMs" to 0L)), lines[11])
  }

  @Test
  fun `a lag over and under the limit each second is capped once 10 seconds in 60 passed it`() {
    val lag = PipelineLag()
    // Even seconds from 100 lag 600 + s, odd ones 30: one second in two over, for two minutes.
    val lines = lag.seconds(100, 221) { s -> if (s % 2 == 0L) 600 + s else 30 }
    assertEquals((100L..118L step 2).map { (it + 1) to said(600 + it) }, lines.take(10), "the first 10 over, each said")
    assertEquals(
      (129L..219L step 10).map { it to RecordEntry("pipeline-lag", listOf("lagMs" to 600 + it - 1, "count" to 5)) },
      lines.drop(10),
      "then one line per 10 s, each with the largest of its 5 seconds over",
    )
  }

  @Test
  fun `a second over 60 s ago is out of the window`() {
    val lag = PipelineLag()
    // 100 to 108 over (9), then 155, then 160: at 160 the window is 101 to 159, which holds 9, so 160 is said.
    val over = setOf(100L, 101, 102, 103, 104, 105, 106, 107, 108, 155, 160)
    val lines = lag.seconds(100, 162) { s -> if (s in over) 900 else 30 }
    assertEquals(over.map { (it + 1) to said(900) }, lines)
  }

  @Test
  fun `the cap lifts once fewer than 10 seconds in 60 passed the limit`() {
    val lag = PipelineLag()
    lag.seconds(100, 122) { s -> if (s < 120) 900 else 30 }
    // 120 to 178 under; from 179 the window of 60 holds no second over, so a new lag says each second again.
    lag.seconds(122, 179) { 30 }
    val later = lag.seconds(179, 183) { 700 }
    assertEquals(listOf(180L to said(700), 181L to said(700), 182L to said(700)), later)
  }

  @Test
  fun `a run of 10 or fewer says each second and no clear, and a run 60 s later says its own 10`() {
    val lag = PipelineLag()
    val first = lag.seconds(100, 112) { s -> if (s < 110) 900 else 30 }
    assertEquals(10, first.size, "ten lines")
    assertEquals(List(10) { said(900) }, first.map { it.second }, "and no clear")
    val second = lag.seconds(171, 185) { 800 }
    assertEquals(List(10) { said(800) }, second.map { it.second }, "a new run says its own first 10, then is capped")
  }

  @Test
  fun `the limit is 500 ms`() {
    assertEquals(500L, PipelineLag.LIMIT_MS)
  }
}
