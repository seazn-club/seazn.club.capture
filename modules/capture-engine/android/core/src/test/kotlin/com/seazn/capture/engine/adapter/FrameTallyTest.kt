package com.seazn.capture.engine.adapter

import kotlin.test.Test
import kotlin.test.assertEquals

class FrameTallyTest {
  @Test
  fun `F-P5-4 only encoded frames that reached the endpoint count, video apart from audio`() {
    val tally = FrameTally()
    tally.begin(3)
    repeat(30) { tally.counted("video/avc", 4_000) }
    repeat(47) { tally.counted("audio/mp4a-latm", 300) }
    tally.counted(null, 10)
    assertEquals(FrameCount(30, 47), tally.read(3))
    assertEquals(30L * 4_000 + 47 * 300 + 10, tally.bytes(3))
  }

  @Test
  fun `a new attempt starts from zero, and an old attempt reads nothing`() {
    val tally = FrameTally()
    tally.begin(1)
    tally.counted("video/avc", 1)
    tally.begin(2)
    assertEquals(FrameCount(0, 0), tally.read(2))
    assertEquals(null, tally.read(1))
  }

  // RootEncoder copy, item 3 (N70): a repeat of the last frame is an encoded frame, but no camera frame. The video count
  // the stall watch reads is the encoded frames less the repeats drawn, never lower than it has read before.

  @Test
  fun `repeats drawn are not camera frames, so a camera stall reads flat`() {
    val tally = FrameTally()
    tally.begin(1)
    repeat(30) { tally.counted("video/avc", 4_000) }
    repeat(10) {
      tally.repeated()
      tally.counted("video/avc", 500)
    }
    assertEquals(FrameCount(30, 0), tally.read(1))
    assertEquals(30L * 4_000 + 10 * 500, tally.bytes(1), "a repeat's bytes are sent bytes")
  }

  @Test
  fun `a repeat counted before its encoded frame never moves the count back`() {
    val tally = FrameTally()
    tally.begin(1)
    repeat(30) { tally.counted("video/avc", 1) }
    assertEquals(FrameCount(30, 0), tally.read(1))
    repeat(5) { tally.repeated() } // drawn, not yet out of the encoder: 30 − 5 = 25
    assertEquals(FrameCount(30, 0), tally.read(1))
    repeat(5) { tally.counted("video/avc", 1) }
    assertEquals(FrameCount(30, 0), tally.read(1))
    repeat(3) { tally.counted("video/avc", 1) } // the camera's again
    assertEquals(FrameCount(33, 0), tally.read(1))
  }

  @Test
  fun `repeats count in their own attempt, and none before any`() {
    val tally = FrameTally()
    tally.repeated() // no attempt yet: dropped, not thrown
    tally.begin(1)
    tally.counted("video/avc", 1)
    assertEquals(FrameCount(1, 0), tally.read(1), "the repeat before the attempt is in no attempt")
    tally.repeated()
    tally.begin(2)
    tally.counted("video/avc", 1)
    assertEquals(FrameCount(1, 0), tally.read(2), "attempt 1's repeat is not attempt 2's")
  }

  @Test
  fun `before any attempt nothing is counted, and an old attempt's bytes read nothing`() {
    val tally = FrameTally()
    tally.counted("video/avc", 500) // no attempt yet: dropped, not thrown
    assertEquals(null, tally.read(1))
    assertEquals(null, tally.bytes(1))
    tally.begin(1)
    tally.counted("video/avc", 7)
    assertEquals(FrameCount(1, 0), tally.read(1), "the frame before the attempt is in no attempt")
    tally.begin(2)
    assertEquals(null, tally.bytes(1))
    assertEquals(0L, tally.bytes(2))
  }
}
