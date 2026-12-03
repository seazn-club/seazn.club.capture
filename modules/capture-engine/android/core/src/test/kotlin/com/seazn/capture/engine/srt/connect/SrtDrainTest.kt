package com.seazn.capture.engine.srt.connect

import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N75: at a broadcast's Stop the sink closed its socket at once, and libsrt in live mode does not linger (SRTO_LINGER
 * off), so what its send buffer held was lost. The drain waits, polling every [SrtDrain.POLL_MS], for the send
 * buffer's bytes to reach 0, at most [SrtDrain.BOUND_MS]; then the socket closes. A clock of its own: each pause moves
 * it by what was asked.
 */
class SrtDrainTest {
  private var now = 0L
  private val pauses = mutableListOf<Long>()
  private val drain = SrtDrain(nowMs = { now }) { ms -> pauses += ms; now += ms }

  private fun reads(vararg left: Long?): () -> Long? {
    val queue = ArrayDeque(left.toList())
    return { queue.removeFirstOrNull() ?: 0 }
  }

  @Test
  fun `a buffer that empties is waited out, polled every 20 ms`() = runTest {
    assertEquals(SrtDrain.Outcome(drained = true, ms = 40, leftBytes = 0), drain.drain(reads(30_000, 12_000, 0)))
    assertEquals(listOf(20L, 20L), pauses)
  }

  @Test
  fun `an empty buffer closes at once`() = runTest {
    assertEquals(SrtDrain.Outcome(drained = true, ms = 0, leftBytes = 0), drain.drain(reads(0)))
    assertEquals(emptyList<Long>(), pauses)
  }

  @Test
  fun `a buffer that never empties is given 2 s, then closed with what it holds`() = runTest {
    val outcome = drain.drain { 50_000 }
    assertEquals(SrtDrain.Outcome(drained = false, ms = 2_000, leftBytes = 50_000), outcome)
    assertEquals(100, pauses.size, "2 000 ms of 20 ms polls")
  }

  @Test
  fun `a reading that fails or is not known closes at once`() = runTest {
    assertEquals(SrtDrain.Outcome(drained = false, ms = 0, leftBytes = null), drain.drain { throw IllegalStateException("made up") })
    assertEquals(SrtDrain.Outcome(drained = false, ms = 0, leftBytes = null), drain.drain { null })
    assertEquals(emptyList<Long>(), pauses)
  }
}
