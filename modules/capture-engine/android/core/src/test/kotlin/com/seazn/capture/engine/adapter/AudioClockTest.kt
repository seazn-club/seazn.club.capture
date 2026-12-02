package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.adapter.AudioClock.GapReport
import com.seazn.capture.engine.adapter.AudioClock.Next
import com.seazn.capture.engine.adapter.AudioClock.Stamp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Focus-edge A/V design (2026-12-02), "The rules": every audio buffer is stamped with its FIRST sample's capture time on
 * the monotonic clock, `t_first = nanoTime − (framePosition − framesReadBefore) × 1e9 / rate`; a stamp at or before the
 * previous one moves to the previous end; a failed timestamp continues from the previous end; a gap over
 * max(1.5 × buffer, 30 ms) and up to 2 s is filled with silence stamped from the previous end. 48 kHz stereo PCM 16
 * (`StreamerAdapter.AUDIO`): 4 bytes a frame, and a 20 ms buffer is 960 frames, 3 840 bytes.
 */
class AudioClockTest {
  private val ms20 = 960 * 4 // bytes in 20 ms

  private fun clock(now: Long = NO_NOW) = AudioClock(48_000, 4) { now }

  /** The pts of a [Next] that must be a plain real buffer. */
  private fun real(next: Next): Long = (next as Next.Real).ptsUs

  @Test
  fun `stampsTheFirstSampleNotTheNewest`() {
    val clock = clock()
    assertEquals(900_000L, real(clock.next(4_800 * 4, Stamp(nanoTime = 1_000_000_000, framePosition = 4_800))), "the first buffer: its newest frame at 1 s")
    // 4 800 frames read before; the mic's newest frame is 9 600: this buffer's first sample is 4 800 frames, 100 ms, back.
    // StreamPack's stamp would be nanoTime itself, 1.1 s.
    assertEquals(1_000_000L, real(clock.next(4_800 * 4, Stamp(nanoTime = 1_100_000_000, framePosition = 9_600))))
  }

  @Test
  fun `backlogDoesNotShiftLaterStamps`() {
    val clock = clock()
    val t0 = 3_000_000_000L
    // Buffer k's first sample was captured at t0 + k × 20 ms. The reads fall behind: the mic runs 0, 480, 960, 1 920 frames
    // past what each read leaves, and getTimestamp reports the newest frame's time.
    val backlogs = listOf(0L, 480L, 960L, 1_920L, 1_920L, 0L)
    val stamps =
      backlogs.mapIndexed { k, backlog ->
        val newest = (k + 1) * 960L + backlog
        real(clock.next(ms20, Stamp(nanoTime = t0 + newest * 1_000_000_000L / 48_000, framePosition = newest)))
      }
    assertEquals(List(backlogs.size) { k -> t0 / 1_000 + k * 20_000L }, stamps, "one buffer's duration apart, whatever the backlog")
  }

  @Test
  fun `fallsBackToPreviousEndWhenNoTimestamp`() {
    val clock = clock(now = 99_000_000_000)
    val first = real(clock.next(ms20, Stamp(nanoTime = 1_000_000_000, framePosition = 960)))
    assertEquals(980_000L, first)
    assertEquals(1_000_000L, real(clock.next(ms20, null)), "the previous end, never the clock now")
    assertEquals(1_020_000L, real(clock.next(ms20, null)))
  }

  @Test
  fun `the first buffer with no timestamp ends at the monotonic now, and later ones follow it`() {
    val clock = clock(now = 5_000_000_000)
    assertEquals(4_980_000L, real(clock.next(ms20, null)), "the newest frame taken as captured now")
    assertEquals(5_000_000L, real(clock.next(ms20, null)))
  }

  @Test
  fun `neverGoesBackwards`() {
    val clock = clock()
    assertEquals(980_000L, real(clock.next(ms20, Stamp(1_000_000_000, 960))))
    // A stamp at the previous one, and one before it: each moves to the previous end.
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_000_000_000, 1_920))), "at the previous stamp")
    assertEquals(1_020_000L, real(clock.next(ms20, Stamp(900_000_000, 2_880))), "before it")
  }

  @Test
  fun `a stamp inside the previous buffer is kept, so a fast mic clock never pushes audio ahead`() {
    val clock = clock()
    assertEquals(980_000L, real(clock.next(ms20, Stamp(1_000_000_000, 960))))
    // 1 ms short of the previous end: after the previous stamp, so it stands.
    assertEquals(999_000L, real(clock.next(ms20, Stamp(1_019_000_000, 1_920))))
  }

  @Test
  fun `fillsAGapWithSilenceStampedFromThePreviousEnd`() {
    val clock = clock()
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_020_000_000, 960))))
    // The mic lost 400 ms: this buffer's first sample was captured at 1.42 s, 400 ms after the previous end.
    val next = clock.next(ms20, Stamp(1_440_000_000, 1_920))
    assertEquals(Next.SilenceFirst(List(20) { 1_020_000L + it * 20_000L }, 1_420_000L), next)
    assertEquals(1_440_000L, real(clock.next(ms20, Stamp(1_460_000_000, 2_880))), "and the buffer after it runs on")
  }

  @Test
  fun `doesNotFillAGapOverTwoSeconds`() {
    val clock = clock()
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_020_000_000, 960))))
    assertEquals(3_120_000L, real(clock.next(ms20, Stamp(3_140_000_000, 1_920))), "2.1 s: the stream's own rules apply")
    assertEquals(GapReport(filledMs = 0, count = 0, lost = 1), clock.gapReport(0), "not filled, and recorded")
  }

  @Test
  fun `a gap of exactly two seconds is filled`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    val next = clock.next(ms20, Stamp(3_040_000_000, 1_920)) as Next.SilenceFirst
    assertEquals(100, next.silentPtsUs.size)
    assertEquals(3_020_000L, next.ptsUs)
  }

  @Test
  fun `smallJitterIsNotAGap`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    // The threshold for 20 ms buffers is 30 ms (1.5 × 20 = 30, and the floor is 30): 29 and exactly 30 are not gaps.
    assertEquals(1_049_000L, real(clock.next(ms20, Stamp(1_069_000_000, 1_920))), "29 ms late")
    assertEquals(1_099_000L, real(clock.next(ms20, Stamp(1_119_000_000, 2_880))), "exactly 30 ms late")
    assertEquals(null, clock.gapReport(0))
  }

  @Test
  fun `the threshold grows with the buffer, 1·5 buffers when that is over 30 ms`() {
    val clock = clock()
    val ms40 = 1_920 * 4
    clock.next(ms40, Stamp(1_040_000_000, 1_920))
    assertEquals(1_090_000L, real(clock.next(ms40, Stamp(1_130_000_000, 3_840))), "50 ms late is under 60 ms")
    assertEquals(Next.SilenceFirst(listOf(1_130_000L), 1_191_000L), clock.next(ms40, Stamp(1_231_000_000, 5_760)), "61 ms late is over it")
  }

  @Test
  fun `the threshold is never under 30 ms, however small the buffer`() {
    val clock = clock()
    val ms10 = 480 * 4
    clock.next(ms10, Stamp(1_010_000_000, 480))
    assertEquals(1_035_000L, real(clock.next(ms10, Stamp(1_045_000_000, 960))), "25 ms late: over 1.5 × 10 ms, under 30 ms")
  }

  @Test
  fun `reportsAtMostOnceAMinute`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    clock.next(ms20, Stamp(1_440_000_000, 1_920)) // 400 ms filled
    assertEquals(GapReport(filledMs = 400, count = 1, lost = 0), clock.gapReport(10_000), "the first gap is reported at once")
    clock.next(ms20, Stamp(1_560_000_000, 2_880)) // 100 ms filled
    assertNull(clock.gapReport(30_000), "a minute has not passed")
    assertNull(clock.gapReport(69_999))
    assertEquals(GapReport(filledMs = 100, count = 1, lost = 0), clock.gapReport(70_000), "what was held, a minute after the last")
    assertNull(clock.gapReport(200_000), "nothing since")
    clock.next(ms20, Stamp(1_680_000_000, 3_840)) // 100 ms filled
    assertEquals(GapReport(filledMs = 100, count = 1, lost = 0), clock.gapReport(200_001), "the minute has passed long since")
  }

  @Test
  fun `a restart counts frames from zero and has no previous buffer`() {
    val clock = clock()
    clock.next(ms20, Stamp(5_020_000_000, 960))
    clock.next(ms20, Stamp(5_040_000_000, 1_920))
    clock.restart()
    // AudioRecord.start zeroes its frames read (AOSP AudioRecord.cpp, start()): the new recording's position counts from 0.
    // Earlier than the old buffers, and seconds after them: neither moved nor filled.
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_020_000_000, 960))))
    clock.restart()
    assertEquals(9_000_000L, real(clock.next(ms20, Stamp(9_020_000_000, 960))))
    assertNull(clock.gapReport(0))
  }

  @Test
  fun `a stamp behind the frames already read is no stamp`() {
    val clock = clock()
    assertEquals(980_000L, real(clock.next(ms20, Stamp(1_000_000_000, 960))))
    // The mic cannot have captured fewer frames than were read: 1 000 < 960 + 960.
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(5_000_000_000, 1_000))), "the previous end, as with no timestamp")
  }

  @Test
  fun `a read shorter than one frame is never a gap to fill`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    assertEquals(1_420_000L, real(clock.next(2, Stamp(1_420_000_000, 960))), "no duration to fill a gap with")
  }

  private companion object {
    /** A clock now that a test must never reach: a stamp at it would be seconds from every expectation. */
    const val NO_NOW = 77_000_000_000L
  }
}
