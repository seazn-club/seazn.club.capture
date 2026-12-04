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

  /** The recording's buffer: 40 ms, 1 920 frames, as a phone's minimum buffer for 48 kHz stereo is about. */
  private fun clock(now: Long = NO_NOW, bufferBytes: Int = 1_920 * 4) = AudioClock(48_000, 4, bufferBytes) { now }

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

  /**
   * A stamp inside the previous buffer, after the previous stamp, stands, so a fast mic clock never pushes audio ahead;
   * since N74 (review I1) only past [AudioClock.FOLLOW_ON_US]: 1 ms short continues from the previous end, which is
   * jitter, and 5 ms short stands.
   */
  @Test
  fun `a stamp inside the previous buffer is kept past 4 ms, so a fast mic clock never pushes audio ahead further`() {
    val clock = clock()
    assertEquals(980_000L, real(clock.next(ms20, Stamp(1_000_000_000, 960))))
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_019_000_000, 1_920))), "999 000: 1 ms short, continues")
    val other = clock()
    assertEquals(980_000L, real(other.next(ms20, Stamp(1_000_000_000, 960))))
    assertEquals(995_000L, real(other.next(ms20, Stamp(1_015_000_000, 1_920))), "5 ms short of 1 000 000: stands")
  }

  @Test
  fun `fillsAGapWithSilenceStampedFromThePreviousEnd`() {
    val clock = clock()
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_020_000_000, 960))))
    // The mic lost 400 ms: this buffer's first sample was captured at 1.42 s, 400 ms after the previous end.
    val next = clock.next(ms20, Stamp(1_440_000_000, 1_920))
    assertEquals(Next.SilenceFirst(List(20) { 1_020_000L + it * 20_000L }, ms20, 1_420_000L), next)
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
    assertEquals(Next.SilenceFirst(listOf(1_130_000L), ms40, 1_191_000L), clock.next(ms40, Stamp(1_231_000_000, 5_760)), "61 ms late is over it")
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
  fun `with no read of a whole frame yet, no gap is filled`() {
    val clock = clock()
    clock.next(2, Stamp(1_000_000_000, 0))
    assertEquals(1_400_000L, real(clock.next(2, Stamp(1_400_000_000, 0))), "no normal size to fill a gap with")
  }

  @Test
  fun `a short read's gap is filled with silence of the normal read's size`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    clock.next(ms20, Stamp(1_040_000_000, 1_920)) // ends at 1.04 s
    // One frame, read 200 ms after the previous end (a read cut short by a stop): 10 silent buffers of 20 ms, not
    // 9 600 of one frame each.
    val next = clock.next(4, Stamp(1_240_000_000 + 20_833, 1_921))
    assertEquals(Next.SilenceFirst(List(10) { 1_040_000L + it * 20_000L }, ms20, 1_240_000L), next)
  }

  @Test
  fun `a gap needing more than 256 silent buffers is left, not filled`() {
    val clock = clock()
    val ms1 = 48 * 4
    clock.next(ms1, Stamp(1_001_000_000, 48)) // 1 ms buffers, ending at 1.001 s
    val filled = clock.next(ms1, Stamp(1_258_000_000, 96)) as Next.SilenceFirst
    assertEquals(256, filled.silentPtsUs.size, "256 ms of 1 ms buffers: filled")
    assertEquals(1_257_000L, filled.ptsUs)
    clock.gapReport(0)
    assertEquals(1_515_000L, real(clock.next(ms1, Stamp(1_516_000_000, 144))), "257 ms: left")
    assertEquals(GapReport(filledMs = 0, count = 0, lost = 1), clock.gapReport(60_000))
  }

  @Test
  fun `a backlog over 2 s is no stamp, and is counted`() {
    // Were AudioRecord.start not to count from zero, the second recording's position would carry the first's frames:
    // seconds to minutes of them. A read delayed at a lock or Home holds up to about 1 s, real (fix round 2, ruling on
    // review N2): so the bound is 2 s of frames, 96 000 at 48 kHz, or the buffer and the read when that is more.
    val atBound = clock(now = 5_000_000_000)
    assertEquals(8_000_000L, real(atBound.next(ms20, Stamp(10_000_000_000, 96_000))), "96 000 frames back: a stamp")
    assertNull(atBound.flush(0), "and nothing counted")
    val over = clock(now = 5_000_000_000)
    assertEquals(4_980_000L, real(over.next(ms20, Stamp(10_000_000_000, 96_001))), "96 001: none, so the monotonic now")
    assertEquals(GapReport(filledMs = 0, count = 0, lost = 0, dropped = 1), over.flush(0), "the refusal is recorded")
  }

  @Test
  fun `a 1 s backlog at a focus edge stamps true`() {
    val clock = clock()
    assertEquals(1_000_000L, real(clock.next(ms20, Stamp(1_020_000_000, 960))))
    // The next read is 1 s late: the mic holds 49 920 frames (1.04 s) past those read, the newest captured at 2.065 s,
    // so this buffer's first sample is at 1.025 s, 5 ms after the previous end (jitter, no gap): its own stamp, not the
    // fallback's 1.02 s.
    assertEquals(1_025_000L, real(clock.next(ms20, Stamp(2_065_000_000, 960 + 49_920))))
    assertNull(clock.flush(0))
  }

  @Test
  fun `a buffer larger than 2 s raises the bound to the buffer and the read`() {
    val clock = clock(now = 5_000_000_000, bufferBytes = 144_000 * 4) // 3 s
    assertEquals(6_980_000L, real(clock.next(ms20, Stamp(10_000_000_000, 144_960))), "3 s and 20 ms back: a stamp")
  }

  @Test
  fun `the fallback counts frames since the last real stamp, so 2 048-frame buffers do not drift`() {
    val clock = clock(bufferBytes = 4_096 * 4)
    val read = 2_048 * 4 // 42 666.67 µs
    assertEquals(1_000_000L, real(clock.next(read, Stamp(1_000_000_000 + 42_666_666, 2_048))))
    // With no timestamp, buffer k starts k × 2 048 frames after the stamp: 42 666, 85 333, 128 000 µs, never
    // 3 × 42 666 = 127 998.
    assertEquals(1_042_666L, real(clock.next(read, null)))
    assertEquals(1_085_333L, real(clock.next(read, null)))
    assertEquals(1_128_000L, real(clock.next(read, null)))
  }

  @Test
  fun `flush reports what is held at once, whatever the minute`() {
    val clock = clock()
    clock.next(ms20, Stamp(1_020_000_000, 960))
    clock.next(ms20, Stamp(1_440_000_000, 1_920)) // 400 ms filled
    assertEquals(GapReport(filledMs = 400, count = 1, lost = 0), clock.gapReport(10_000))
    clock.next(ms20, Stamp(1_560_000_000, 2_880)) // 100 ms filled, held: under a minute since
    assertNull(clock.gapReport(20_000))
    assertEquals(GapReport(filledMs = 100, count = 1, lost = 0), clock.flush(20_000), "a stop says what was held")
    assertNull(clock.flush(20_001), "nothing twice")
    clock.next(ms20, Stamp(1_680_000_000, 3_840)) // 100 ms filled
    assertNull(clock.gapReport(79_999), "the minute counts from the flush")
    assertEquals(GapReport(filledMs = 100, count = 1, lost = 0), clock.gapReport(80_000))
  }

  @Test
  fun `gaps lost elsewhere join the lost count, within the minute`() {
    // N71: the queue the mic is read into drops its oldest audio when full; each run of drops is a gap left unfilled.
    val clock = clock()
    clock.countLost(2)
    assertEquals(GapReport(filledMs = 0, count = 0, lost = 2), clock.gapReport(10_000), "said at once, as any first gap")
    clock.countLost(1)
    assertNull(clock.gapReport(20_000), "held for the minute")
    assertEquals(GapReport(filledMs = 0, count = 0, lost = 1), clock.flush(20_000))
    clock.countLost(0)
    assertNull(clock.flush(30_000), "none is nothing to say")
  }

  /**
   * Review N74 I1: a read stamped from its own timestamp within [AudioClock.FOLLOW_ON_US] (4 ms) of the previous end,
   * either side, continues from it, so the encoder sees audio that follows on; past it, the read keeps its own stamp.
   * 1 024-frame reads, each timestamp's newest frame the read's last: `t_first = nanoTime - 21 333 333 ns`; the ends
   * from one anchor are 21 333 us apart (1 021 333, 1 042 666, 1 064 000, 1 085 333).
   */
  @Test
  fun `N74 a stamp within 4 ms of the previous end continues from it, and one past 4 ms keeps its own`() {
    val clock = clock(bufferBytes = 24_000 * 4)
    fun at(nanoTime: Long, k: Int) = real(clock.next(4_096, Stamp(nanoTime, framePosition = (k + 1) * 1_024L)))
    assertEquals(1_000_000L, at(1_021_333_333, 0))
    assertEquals(1_021_333L, at(1_044_166_333, 1), "1 022 833: 1.5 ms late")
    assertEquals(1_042_666L, at(1_062_499_333, 2), "1 041 166: 1.5 ms early, still after the previous stamp")
    assertEquals(1_064_000L, at(1_089_333_333, 3), "1 068 000: 4 ms late, the bound")
    assertEquals(1_089_833L, at(1_111_166_333, 4), "1 089 833: 4.5 ms past 1 085 333, its own")
    assertEquals(1_106_666L, at(1_127_999_333, 5), "1 106 666: 4.5 ms before 1 111 166, its own")
  }

  /**
   * Review N74 I1: continuing never lets the stamps drift from the mic's clock by more than the bound. The real reads
   * come 22 833 us apart, 1.5 ms more than their length: the second is 1.5 ms late and continues, the third is then 3 ms
   * late and continues, the fourth 4.499 ms late and keeps its own, 1 068 499.
   */
  @Test
  fun `N74 a steady drift is followed back to the real stamp once it passes 4 ms`() {
    val clock = clock(bufferBytes = 24_000 * 4)
    fun at(nanoTime: Long, k: Int) = real(clock.next(4_096, Stamp(nanoTime, framePosition = (k + 1) * 1_024L)))
    assertEquals(1_000_000L, at(1_021_333_333, 0))
    assertEquals(1_021_333L, at(1_044_166_333, 1), "real 1 022 833")
    assertEquals(1_042_666L, at(1_066_999_333, 2), "real 1 045 666")
    assertEquals(1_068_499L, at(1_089_832_333, 3), "real 1 068 499, 4 499 us past 1 064 000")
  }

  private companion object {
    /** A clock now that a test must never reach: a stamp at it would be seconds from every expectation. */
    const val NO_NOW = 77_000_000_000L
  }
}
