package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.core.EncoderGate
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * N64 (b), review minors 2 and 5: a stop's encoder gate as the capture reads it after the stop and the close. Confirmed
 * with the time the GL thread took when it ran the no-op by then; unconfirmed with no time when it did not; confirmed
 * with no time when nothing was shut.
 */
class StopGateTest {
  /** A GL thread of its own, as the processor's is. */
  private val gl = Executors.newSingleThreadExecutor()

  @AfterTest
  fun stopThread() {
    gl.shutdownNow()
  }

  @Test
  fun `nothing shut reads confirmed, with no time`() {
    assertEquals(StopGate(confirmed = true, ms = null), StopGate.of(null))
  }

  @Test
  fun `a confirm the GL thread ran reads confirmed, with the time from the shut`() {
    gl.execute { Thread.sleep(150) } // a frame's draw, slow
    val confirm = EncoderGate().shut { gl.execute(it); true }
    Thread.sleep(700) // the stop and the close, before the read
    val read = StopGate.of(confirm)
    assertTrue(read.confirmed)
    val ms = assertNotNull(read.ms)
    assertTrue(ms in 100L..600L, "the draw's 150 ms, less the start, never the read's 850: $ms")
  }

  @Test
  fun `a confirm never run reads unconfirmed, with no time`() {
    assertEquals(StopGate(confirmed = false, ms = null), StopGate.of(EncoderGate().shut { false }))
    gl.execute { Thread.sleep(2_000) } // stuck, for the test's purposes
    val stuck = EncoderGate().shut { gl.execute(it); true }
    assertEquals(StopGate(confirmed = false, ms = null), StopGate.of(stuck))
    gl.submit {}.get(5, TimeUnit.SECONDS)
    assertEquals(true, StopGate.of(stuck).confirmed, "read again once it ran")
  }
}
