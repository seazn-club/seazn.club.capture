package com.seazn.capture.engine.core

import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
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
    assertTrue(gate.shut(running).confirmed, "the GL thread ran the no-op")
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
    val (confirmed, ms) = timed { gate.shut(running).confirmed }
    assertTrue(confirmed, "200 ms is inside the bound")
    assertTrue(ms >= 150, "the confirm waited for the draw before it: $ms ms")
  }

  @Test
  fun `a GL thread stuck in a draw is not confirmed after 500 ms, and the gate stays shut`() {
    val gate = EncoderGate()
    gl.execute { Thread.sleep(5_000) } // R-0ZXK's dequeueBuffer, for the test's purposes
    val (confirm, ms) = timed { gate.shut(running) }
    assertFalse(confirm.confirmed)
    assertTrue(ms in 500L..2_000L, "the bound is 500 ms: $ms")
    assertEquals(500L, EncoderGate.CONFIRM_MS)
    assertFalse(gate.drawsEncoder(streaming = true))
    Thread.sleep(300)
    assertFalse(confirm.confirmed, "read again later, still stuck")
    assertNull(confirm.confirmedMs)
  }

  /**
   * Review minor 2: 500 ms cannot tell a slow GL thread from a stuck one (lock starvation holds one for 0.3 to 2 s), so
   * the confirm is read again after the stop and the close, and a thread that has run the no-op by then was slow.
   */
  @Test
  fun `a GL thread slow past the bound is not confirmed at it, and is when read again once it has caught up`() {
    val gate = EncoderGate()
    gl.execute { Thread.sleep(900) } // a draw held up past the bound, then done
    val confirm = gate.shut(running)
    assertFalse(confirm.confirmed, "500 ms in, the draw still runs")
    assertNull(confirm.confirmedMs, "no time until it runs")
    gl.submit {}.get(5, TimeUnit.SECONDS) // the GL thread ran a later post: the no-op before it too
    assertTrue(confirm.confirmed, "slow, not stuck")
    // Review minor 5: from the shut to the no-op's run, past the bound too.
    val ms = assertNotNull(confirm.confirmedMs)
    assertTrue(ms in 600L..3_000L, "the draw's 900 ms, less the start: $ms")
    assertFalse(gate.drawsEncoder(streaming = true), "shut all the same, until a new surface")
  }

  @Test
  fun `a GL thread that has quit refuses the post - not confirmed, at once, nor ever`() {
    val gate = EncoderGate()
    val (confirm, ms) = timed { gate.shut { false } }
    assertFalse(confirm.confirmed)
    assertTrue(ms < 400, "no wait for a post that was never queued: $ms")
    assertFalse(gate.drawsEncoder(streaming = true))
    gl.submit {}.get(5, TimeUnit.SECONDS)
    assertFalse(confirm.confirmed, "a no-op never queued never runs")
  }

  @Test
  fun `a second stop before the new surface confirms again, and one new surface opens it`() {
    val gate = EncoderGate()
    assertTrue(gate.shut(running).confirmed)
    assertTrue(gate.shut(running).confirmed)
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
   * Review minor 1 and its re-review: StreamPack stops a stream on its own when its endpoint closes, flushing the encoder
   * with no stop of ours. The capture closes the gate at once, waiting for no confirm, and only the reset's new surface
   * opens it: through the flush, however long, nothing is drawn into the encoder.
   */
  @Test
  fun `closed for a stop StreamPack makes on its own - nothing waited for, shut through the flush, opened by the reset's surface`() {
    val gate = EncoderGate()
    gate.added(Any())
    gl.execute { Thread.sleep(2_000) } // a GL thread busy in a draw: a close never waits for it
    val (_, ms) = timed { gate.close(running) }
    assertTrue(ms < 400, "nothing waited for: $ms")
    assertFalse(gate.drawsEncoder(streaming = true), "nothing into the surface being flushed")
    Thread.sleep(200) // the flush, while the output still reads streaming
    assertFalse(gate.drawsEncoder(streaming = true), "still shut: no time opens it")
    gl.submit { gate.added(Any()) }.get(5, TimeUnit.SECONDS) // the self-stop's reset, its add after the close
    assertTrue(gate.drawsEncoder(streaming = true), "the reset's new surface opens it")
  }

  /**
   * Re-review of minor 3: a surface the gate never had is not always the encoder after this stop's reset. A previous
   * reset's add, held up on a slow GL thread, can run after the next shut, before that stop's flush: it opens nothing.
   * Only an add the GL thread runs after the shut's no-op opens the gate (posts run in order, so the reset's add, made
   * after the shut, does).
   */
  @Test
  fun `an add queued before a shut's confirm opens nothing, though the gate never had its surface - one after it does`() {
    val gate = EncoderGate()
    gate.added(Any())
    gl.execute { Thread.sleep(200) } // a slow GL thread
    gl.execute { gate.added(Any()) } // a previous reset's add, still queued
    assertTrue(gate.shut(running).confirmed)
    assertFalse(gate.drawsEncoder(streaming = true), "the late add ran before the confirm: shut through the next flush")
    gl.submit { gate.added(Any()) }.get(5, TimeUnit.SECONDS) // this stop's reset
    assertTrue(gate.drawsEncoder(streaming = true))
  }

  /** Re-review of minor 3, for a close: an add queued before it opens nothing, the reset's after it does. */
  @Test
  fun `an add queued before a close opens nothing - one after it does`() {
    val gate = EncoderGate()
    gate.added(Any())
    gl.execute { Thread.sleep(200) }
    gl.execute { gate.added(Any()) } // a previous reset's add, still queued
    gate.close(running)
    val between = gl.submit<Boolean> { gate.drawsEncoder(streaming = true) }.get(5, TimeUnit.SECONDS)
    assertFalse(between, "the late add ran before the close's marker: shut")
    gl.submit { gate.added(Any()) }.get(5, TimeUnit.SECONDS) // the self-stop's reset
    assertTrue(gate.drawsEncoder(streaming = true))
  }

  /** A shut whose confirm never runs (a GL thread that has quit) is never opened by an add: only a new streamer helps. */
  @Test
  fun `after a shut the GL thread never confirmed, no add opens the gate`() {
    val gate = EncoderGate()
    gate.shut { false }
    gate.added(Any())
    assertFalse(gate.drawsEncoder(streaming = true))
  }

  /**
   * Review minor 3: StreamPack re-adds the surfaces it already gave (`VideoInput.updateOutputSurfaces`: removeAll, then
   * the same ones again, at a source's or a config's change). A re-add is not the encoder after a reset: only a surface
   * the gate has never had opens it. (An add posted before a shut that lands after it is the shut's GL marker's: an add
   * that runs before the marker opens nothing, whatever surface it brings.)
   */
  @Test
  fun `a surface the gate has had before opens nothing - only one it never had does`() {
    val gate = EncoderGate()
    val old = Any()
    gate.added(old) // the encoder's first surface
    assertTrue(gate.shut(running).confirmed)
    gate.added(old) // the same surface again, after a removeAll
    assertFalse(gate.drawsEncoder(streaming = true), "the old surface is the one being flushed")
    gate.added(Any()) // the reset's new surface
    assertTrue(gate.drawsEncoder(streaming = true))
    assertTrue(gate.shut(running).confirmed)
    gate.added(old)
    assertFalse(gate.drawsEncoder(streaming = true), "never again, however many resets since")
  }
}
