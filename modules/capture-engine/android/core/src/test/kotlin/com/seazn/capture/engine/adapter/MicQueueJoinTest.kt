package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.adapter.AudioClock.Next
import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * N74 (R-ZEE5, build 1596): at the lock and at Home the audio encoder admitted 0–18 input buffers a second against the
 * mic's 47, one 1 024-frame chunk per round trip, and the backlog in this queue was the audio's lag on the wire (3.6 s).
 * With a backlog, one take now fills the codec's buffer with every queued chunk that fits and follows on in time from
 * the first, stamped with the first's time: the AAC encoder stamps each frame of a buffer from its input stamp and the
 * samples before it (C2SoftAacEnc). A chunk whose stamp does not follow on (a gap, a drop, a gap's silence that does
 * not end where the next read starts) is never joined: it starts the next take, with its own stamp.
 *
 * Hand-worked at 48 kHz stereo 16-bit: a chunk is 1 024 frames, 4 096 bytes, 21 333.33 µs; stamps as AudioClock gives
 * them from one anchor, 1 000 000 + floor(k × 21 333.33): 1 000 000, 1 021 333, 1 042 666, 1 064 000, 1 085 333,
 * 1 106 666, 1 128 000.
 */
class MicQueueJoinTest {
  private val chunk = 4_096
  private val stamps = listOf(1_000_000L, 1_021_333L, 1_042_666L, 1_064_000L, 1_085_333L, 1_106_666L, 1_128_000L)

  private fun queue() = MicQueue(slotBytes = chunk, slots = 16, bytesPerFrame = 4, sampleRate = 48_000)

  /** Chunk [marker]: its first byte is the marker, so the order given out can be read back. */
  private fun put(queue: MicQueue, marker: Int, ptsUs: Long) =
    queue.put(queue.epoch(), Next.Real(ptsUs), ByteBuffer.allocateDirect(chunk).apply { put(0, marker.toByte()) }, chunk)

  /** One take into a buffer of [room] bytes: the chunks' markers, in order, and the stamp. */
  private fun take(queue: MicQueue, room: Int): Pair<List<Int>, Long>? {
    val buffer = ByteBuffer.allocate(room)
    val pts = queue.take(buffer, waitNanos = 0) ?: return null
    assertEquals(0, buffer.position())
    val markers = (0 until buffer.limit() step chunk).map { buffer.get(it).toInt() }
    return markers to pts
  }

  @Test
  fun `a backlog of 7 into a buffer of 4 chunks goes as 4 then 3, each stamped with its first`() {
    val queue = queue()
    stamps.forEachIndexed { i, pts -> put(queue, i, pts) }
    assertEquals(listOf(0, 1, 2, 3) to 1_000_000L, take(queue, room = 4 * chunk))
    assertEquals(listOf(4, 5, 6) to 1_085_333L, take(queue, room = 4 * chunk), "1 128 000 is 1 µs past 1 085 333 + 42 666: within")
    assertNull(take(queue, room = 4 * chunk))
  }

  @Test
  fun `with no backlog a take is one chunk, as before`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    assertEquals(listOf(0) to 1_000_000L, take(queue, room = 8 * chunk))
  }

  @Test
  fun `a gap breaks the join, and the chunk after it starts the next take with its own stamp`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    put(queue, 1, 1_021_333)
    put(queue, 2, 1_047_666) // 5 ms late: an unfilled gap under AudioClock's 30 ms
    put(queue, 3, 1_068_999)
    assertEquals(listOf(0, 1) to 1_000_000L, take(queue, room = 8 * chunk))
    assertEquals(listOf(2, 3) to 1_047_666L, take(queue, room = 8 * chunk))
  }

  @Test
  fun `a stamp 2 ms off either way still follows on, past 2 ms it does not`() {
    for ((pts, joined) in listOf(1_023_333L to true, 1_019_333L to true, 1_023_334L to false, 1_019_332L to false)) {
      val queue = queue()
      put(queue, 0, 1_000_000)
      put(queue, 1, pts)
      val first = take(queue, room = 8 * chunk)
      assertEquals(if (joined) listOf(0, 1) else listOf(0), first?.first, "second chunk at $pts")
    }
  }

  @Test
  fun `a gap's silence that ends where the read starts goes with it, one that does not is cut there`() {
    val queue = queue()
    queue.put(queue.epoch(), Next.SilenceFirst(listOf(1_000_000L, 1_021_333L), chunk, 1_042_666L), ByteBuffer.allocateDirect(chunk).apply { put(0, 7) }, chunk)
    assertEquals(listOf(0, 0, 7) to 1_000_000L, take(queue, room = 8 * chunk))
    queue.put(queue.epoch(), Next.SilenceFirst(listOf(2_000_000L), chunk, 2_030_000L), ByteBuffer.allocateDirect(chunk).apply { put(0, 9) }, chunk)
    assertEquals(listOf(0) to 2_000_000L, take(queue, room = 8 * chunk), "the read starts 8.7 ms after the silence ends")
    assertEquals(listOf(9) to 2_030_000L, take(queue, room = 8 * chunk))
  }

  @Test
  fun `a room that ends inside a chunk takes its whole frames and leaves the rest stamped later`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    put(queue, 1, 1_021_333)
    val buffer = ByteBuffer.allocate(chunk + chunk / 2) // 1 536 frames of room
    assertEquals(1_000_000L, queue.take(buffer, waitNanos = 0))
    assertEquals(chunk + chunk / 2, buffer.limit(), "the first chunk and half the second")
    assertEquals(1, buffer.get(chunk).toInt())
    val rest = ByteBuffer.allocate(8 * chunk)
    assertEquals(1_031_999L, queue.take(rest, waitNanos = 0), "1 021 333 + 512 frames (10 666 µs), as the queue cuts a chunk")
    assertEquals(chunk / 2, rest.limit())
  }

  @Test
  fun `an empty take after a joined one waits as before, and a clear ends the backlog`() {
    val queue = queue()
    stamps.take(3).forEachIndexed { i, pts -> put(queue, i, pts) }
    queue.clear()
    put(queue, 5, 2_000_000)
    assertEquals(listOf(5) to 2_000_000L, take(queue, room = 8 * chunk), "nothing from before the clear")
  }
}
