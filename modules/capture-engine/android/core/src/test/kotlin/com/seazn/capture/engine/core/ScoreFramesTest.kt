package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Sponsor airtime (spec §6.4.1, §6.4.3): the GL thread's frame facts. A capture asked for is taken on the next camera
 * frame that has the score layer's picture, once; the in-video total grows by each interval between frames with a
 * picture whose score went into a streaming encoder, at most [ScoreFrames.MAX_GAP_MS] an interval.
 */
class ScoreFramesTest {
  @Test
  fun `a ticket is taken once`() {
    val frames = ScoreFrames()
    frames.ask(7)
    assertEquals(7L, frames.frame(1_000, hasPicture = true, inVideo = true))
    assertNull(frames.frame(1_033, hasPicture = true, inVideo = true), "taken already")
    assertNull(frames.frame(1_066, hasPicture = true, inVideo = true))
  }

  @Test
  fun `no picture - the ticket stays for a frame that has one`() {
    val frames = ScoreFrames()
    frames.ask(3)
    assertNull(frames.frame(1_000, hasPicture = false, inVideo = false), "a processor with no picture never takes it")
    assertEquals(3L, frames.frame(1_033, hasPicture = true, inVideo = true))
  }

  @Test
  fun `no ask - no ticket`() {
    assertNull(ScoreFrames().frame(1_000, hasPicture = true, inVideo = true))
  }

  @Test
  fun `in-video adds frame intervals`() {
    val frames = ScoreFrames()
    frames.frame(1_000, hasPicture = true, inVideo = true)
    assertEquals(0L, frames.inVideoTotalMs(), "the first frame has no interval before it")
    frames.frame(1_033, hasPicture = true, inVideo = true)
    frames.frame(1_066, hasPicture = true, inVideo = true)
    frames.frame(1_100, hasPicture = true, inVideo = true)
    assertEquals(100L, frames.inVideoTotalMs())
  }

  @Test
  fun `a 2 s camera stall adds 100`() {
    val frames = ScoreFrames()
    frames.frame(1_000, hasPicture = true, inVideo = true)
    frames.frame(3_000, hasPicture = true, inVideo = true)
    assertEquals(100L, frames.inVideoTotalMs())
  }

  @Test
  fun `out of video adds nothing`() {
    val frames = ScoreFrames()
    frames.frame(1_000, hasPicture = true, inVideo = false)
    frames.frame(1_033, hasPicture = true, inVideo = false)
    frames.frame(1_066, hasPicture = true, inVideo = false)
    assertEquals(0L, frames.inVideoTotalMs())
    // Back in video: only the interval since the last frame with a picture, which was out of video, counts.
    frames.frame(1_099, hasPicture = true, inVideo = true)
    assertEquals(33L, frames.inVideoTotalMs())
  }

  @Test
  fun `frames with no picture neither add nor move the clock's last frame`() {
    val frames = ScoreFrames()
    frames.frame(1_000, hasPicture = true, inVideo = true)
    frames.frame(1_040, hasPicture = false, inVideo = false)
    frames.frame(1_080, hasPicture = false, inVideo = true)
    assertEquals(0L, frames.inVideoTotalMs(), "no picture adds nothing")
    frames.frame(1_090, hasPicture = true, inVideo = true)
    assertEquals(90L, frames.inVideoTotalMs(), "from the last frame with a picture, 1,000, not the last frame, 1,080")
  }

  @Test
  fun `a new ask replaces an untaken one`() {
    val frames = ScoreFrames()
    frames.ask(1)
    frames.ask(2)
    assertEquals(2L, frames.frame(1_000, hasPicture = true, inVideo = true))
    assertNull(frames.frame(1_033, hasPicture = true, inVideo = true), "the replaced ticket is gone")
  }

  @Test
  fun `a clock that steps back adds nothing`() {
    val frames = ScoreFrames()
    frames.frame(1_000, hasPicture = true, inVideo = true)
    frames.frame(990, hasPicture = true, inVideo = true)
    assertEquals(0L, frames.inVideoTotalMs())
  }
}
