package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.adapter.AudioClock.Next
import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * N66, review M7: the silence for a gap is given out first, in the read's place, then the rest of it, then the real read
 * it held back, each at its own stamp; a start or a stop clears what is held. An off-by-one here reorders live audio.
 */
class SilenceQueueTest {
  private val real = ByteArray(6) { (it + 1).toByte() }

  /** What [SilenceQueue.Held.into] writes: the bytes from the buffer's position to its limit, and the stamp. */
  private fun written(held: SilenceQueue.Held): Pair<List<Byte>, Long> {
    val buffer = ByteBuffer.allocate(16)
    buffer.position(2) // StreamPack's buffer may start past zero: the bytes go from its position
    buffer.put(2, 9) // a stale byte a silent buffer must overwrite
    val pts = held.into(buffer)
    assertEquals(2, buffer.position(), "the position is left at the start")
    val bytes = ByteArray(buffer.remaining()).also { buffer.duplicate().get(it) }
    return bytes.toList() to pts
  }

  @Test
  fun `the first silent buffer replaces the read, then the rest of the silence, then the real read`() {
    val queue = SilenceQueue()
    val first = queue.afterGap(Next.SilenceFirst(listOf(100L, 120L, 140L), 4, 160L), real)
    assertEquals(List<Byte>(4) { 0 } to 100L, written(first))
    assertEquals(List<Byte>(4) { 0 } to 120L, written(queue.take()!!))
    assertEquals(List<Byte>(4) { 0 } to 140L, written(queue.take()!!))
    assertEquals(real.toList() to 160L, written(queue.take()!!), "the real read, its own length, last")
    assertNull(queue.take(), "nothing more: the next buffer is a read")
  }

  @Test
  fun `one silent buffer queues only the real read`() {
    val queue = SilenceQueue()
    assertEquals(List<Byte>(4) { 0 } to 100L, written(queue.afterGap(Next.SilenceFirst(listOf(100L), 4, 120L), real)))
    assertEquals(real.toList() to 120L, written(queue.take()!!))
    assertNull(queue.take())
  }

  @Test
  fun `a clear drops what is held`() {
    val queue = SilenceQueue()
    queue.afterGap(Next.SilenceFirst(listOf(100L, 120L), 4, 140L), real)
    queue.clear()
    assertNull(queue.take())
    queue.clear() // twice is once
    assertNull(queue.take())
  }

  @Test
  fun `a held buffer longer than the room left is cut to it`() {
    val queue = SilenceQueue()
    val first = queue.afterGap(Next.SilenceFirst(listOf(100L), 4, 120L), real)
    val buffer = ByteBuffer.allocate(5)
    buffer.position(2)
    assertEquals(100L, first.into(buffer))
    assertEquals(3, buffer.remaining(), "3 bytes of room, not 4")
    val small = ByteBuffer.allocate(4)
    queue.take()!!.into(small)
    assertContentEquals(real.copyOf(4), ByteArray(small.remaining()).also { small.duplicate().get(it) })
  }
}
