package com.seazn.capture.engine.core

import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N64 (b): StreamPack 3.2.1 flushes and resets the video encoder while its output still reads streaming, so a camera
 * frame the GL thread draws then can block it in `dequeueBuffer` for good (R-0ZXK). The gate stops the encoder's draws
 * before a stop, confirms it on the GL thread within 500 ms (the controller's value), and opens again only when a new
 * encoder surface is added. The viewfinder and the proof reader never read it (the processor's source pins).
 */
class EncoderGateTest {
  /** A GL thread of its own, as the processor's is: posts run there in order. */
  private val gl = Executors.newSingleThreadExecutor()

  private val running: (Runnable) -> Boolean = { gl.execute(it); true }

  @AfterTest
  fun stopThread() {
    gl.shutdownNow()
  }

  /** How long [block] took, in ms, with what it answered. */
  private fun <T> timed(block: () -> T): Pair<T, Long> {
    val from = System.nanoTime()
    val answer = block()
    return answer to TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - from)
  }

  @Test
  fun `open, it draws into an encoder output that streams, and never into one that does not`() {
    val gate = EncoderGate()
    assertTrue(gate.drawsEncoder(streaming = true))
    assertFalse(gate.drawsEncoder(streaming = false))
  }

  @Test
  fun `shut and confirmed, nothing is drawn into the encoder until a new surface is added`() {
    val gate = EncoderGate()
    assertTrue(gate.shut(running), "the GL thread ran the no-op")
    assertFalse(gate.drawsEncoder(streaming = true), "the old surface is being flushed")
    gate.added(Any())
    assertTrue(gate.drawsEncoder(streaming = true), "the encoder's new surface")
  }

  @Test
  fun `the gate is shut before the GL thread's no-op runs, so every frame after it reads it shut`() {
    val gate = EncoderGate()
    var seen: Boolean? = null
    gate.shut { r ->
      gl.execute {
        seen = gate.drawsEncoder(streaming = true)
        r.run()
      }
      true
    }
    assertEquals(false, seen)
  }

  @Test
  fun `a frame being drawn when the gate shuts is waited for - the confirm comes after it`() {
    val gate = EncoderGate()
    gl.execute { Thread.sleep(200) } // a frame's draw, slow
    val (confirmed, ms) = timed { gate.shut(running) }
    assertTrue(confirmed, "200 ms is inside the bound")
    assertTrue(ms >= 150, "the confirm waited for the draw before it: $ms ms")
  }

  @Test
  fun `a GL thread stuck in a draw is not confirmed after 500 ms, and the gate stays shut`() {
    val gate = EncoderGate()
    gl.execute { Thread.sleep(5_000) } // R-0ZXK's dequeueBuffer, for the test's purposes
    val (confirmed, ms) = timed { gate.shut(running) }
    assertFalse(confirmed)
    assertTrue(ms in 500L..2_000L, "the bound is 500 ms: $ms")
    assertEquals(500L, EncoderGate.CONFIRM_MS)
    assertFalse(gate.drawsEncoder(streaming = true))
  }

  @Test
  fun `a GL thread that has quit refuses the post - not confirmed, at once`() {
    val gate = EncoderGate()
    val (confirmed, ms) = timed { gate.shut { false } }
    assertFalse(confirmed)
    assertTrue(ms < 400, "no wait for a post that was never queued: $ms")
    assertFalse(gate.drawsEncoder(streaming = true))
  }

  @Test
  fun `a second stop before the new surface confirms again, and one new surface opens it`() {
    val gate = EncoderGate()
    assertTrue(gate.shut(running))
    assertTrue(gate.shut(running))
    assertFalse(gate.drawsEncoder(streaming = true))
    gate.added(Any())
    assertTrue(gate.drawsEncoder(streaming = true))
  }

  @Test
  fun `a surface added while open leaves it open - the encoder's first surface, before air`() {
    val gate = EncoderGate()
    gate.added(Any())
    gate.added(Any())
    assertTrue(gate.drawsEncoder(streaming = true))
  }

  /**
   * Review minor 3: StreamPack re-adds the surfaces it already gave (`VideoInput.updateOutputSurfaces`: removeAll, then
   * the same ones again, at a source's or a config's change), and an add posted before a shut can land after it. Neither
   * is the encoder after a reset: only a surface the gate has never had opens it.
   */
  @Test
  fun `a surface the gate has had before opens nothing - only one it never had does`() {
    val gate = EncoderGate()
    val old = Any()
    gate.added(old) // the encoder's first surface
    assertTrue(gate.shut(running))
    gate.added(old) // the same surface again, after a removeAll
    assertFalse(gate.drawsEncoder(streaming = true), "the old surface is the one being flushed")
    gate.added(Any()) // the reset's new surface
    assertTrue(gate.drawsEncoder(streaming = true))
    assertTrue(gate.shut(running))
    gate.added(old)
    assertFalse(gate.drawsEncoder(streaming = true), "never again, however many resets since")
  }
}
