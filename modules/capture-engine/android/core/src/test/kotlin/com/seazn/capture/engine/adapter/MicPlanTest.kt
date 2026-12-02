package com.seazn.capture.engine.adapter

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N71: the sizes of the microphone's own reading, worked by hand. 48 kHz stereo PCM 16 is `StreamerAdapter`'s AUDIO
 * (4 bytes a frame); 44.1 kHz mono is a second shape, so no number is a 48 kHz accident.
 */
class MicPlanTest {
  @Test
  fun `a read is 1024 frames, an AAC frame`() {
    assertEquals(4_096, MicPlan(48_000, 4, 3_840).readBytes)
    assertEquals(2_048, MicPlan(44_100, 2, 3_528).readBytes)
  }

  @Test
  fun `the recording holds 500 ms, or the platform's minimum when that is more`() {
    assertEquals(96_000, MicPlan(48_000, 4, 3_840).recordBufferBytes, "24 000 frames of 4 bytes")
    assertEquals(44_100, MicPlan(44_100, 2, 3_528).recordBufferBytes, "22 050 frames of 2 bytes")
    assertEquals(120_000, MicPlan(48_000, 4, 120_000).recordBufferBytes, "a minimum over 500 ms stands")
  }

  @Test
  fun `the queue holds 4 s of reads, rounded up`() {
    assertEquals(188, MicPlan(48_000, 4, 3_840).queueSlots, "192 000 frames over 1 024 is 187.5")
    assertEquals(173, MicPlan(44_100, 2, 3_528).queueSlots, "176 400 over 1 024 is 172.3")
  }

  @Test
  fun `a take waits two reads at most`() {
    assertEquals(42_666_666L, MicPlan(48_000, 4, 3_840).waitNanos, "2 048 frames at 48 kHz: 42.67 ms")
    assertEquals(46_439_909L, MicPlan(44_100, 2, 3_528).waitNanos, "2 048 frames at 44.1 kHz: 46.44 ms")
  }

  @Test
  fun `a platform minimum longer than two reads is waited instead`() {
    // Review 1 M2: a HAL with 40 ms periods, or bursts, asks a minimum of two periods or more; 19 200 bytes is 100 ms.
    assertEquals(100_000_000L, MicPlan(48_000, 4, 19_200).waitNanos)
  }

  @Test
  fun `the first take after a start waits up to 500 ms`() = assertEquals(500_000_000L, MicPlan(48_000, 4, 3_840).startWaitNanos)

  @Test
  fun `a pause after an empty or failed read is one read`() {
    assertEquals(21L, MicPlan(48_000, 4, 3_840).pauseMs, "1 024 frames at 48 kHz: 21.3 ms")
    assertEquals(23L, MicPlan(44_100, 2, 3_528).pauseMs)
  }
}
