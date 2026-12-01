package com.seazn.capture.engine.adapter

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Stall fix D (the on-air stall diagnosis §4 D): the largest capture→endpoint lag of each wall-clock second, said once
 * that second is over and only when it passed 500 ms. A starved collector (a lock, a wake, a focus change) holds frames
 * and releases them in a burst; the burst's second carries the hold.
 */
class PipelineLagTest {
  @Test
  fun `a second whose largest lag passed 500 ms is said at the first frame of a later second`() {
    val lag = PipelineLag()
    assertNull(lag.frame(lagMs = 40, nowMs = 10_000))
    assertNull(lag.frame(lagMs = 1_800, nowMs = 10_400))
    assertNull(lag.frame(lagMs = 600, nowMs = 10_999), "the second is not over")
    assertEquals(1_800L, lag.frame(lagMs = 30, nowMs = 11_000))
  }

  @Test
  fun `a second at or under 500 ms says nothing`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 500, nowMs = 10_000)
    assertNull(lag.frame(lagMs = 30, nowMs = 11_000))
    lag.frame(lagMs = 501, nowMs = 11_500)
    assertEquals(501L, lag.frame(lagMs = 30, nowMs = 12_000))
  }

  @Test
  fun `a hold with no frames at all is said by the burst's own second`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 40, nowMs = 10_000)
    // Nothing for 2 s, then the held frames all at once.
    assertNull(lag.frame(lagMs = 2_000, nowMs = 12_100), "the quiet second before it was 40")
    assertNull(lag.frame(lagMs = 1_900, nowMs = 12_150))
    assertEquals(2_000L, lag.frame(lagMs = 40, nowMs = 13_000))
  }

  @Test
  fun `each second is said once, and a new attempt forgets the second it was in`() {
    val lag = PipelineLag()
    lag.frame(lagMs = 900, nowMs = 10_000)
    assertEquals(900L, lag.frame(lagMs = 30, nowMs = 11_000))
    assertNull(lag.frame(lagMs = 30, nowMs = 12_000), "the 900 was said already")
    lag.frame(lagMs = 900, nowMs = 12_500)
    lag.newAttempt()
    assertNull(lag.frame(lagMs = 30, nowMs = 13_000), "the old attempt's second is gone")
  }

  @Test
  fun `the limit is 500 ms`() {
    assertEquals(500L, PipelineLag.LIMIT_MS)
  }
}
