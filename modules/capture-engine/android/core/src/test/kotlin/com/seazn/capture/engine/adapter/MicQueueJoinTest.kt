package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.adapter.AudioClock.Next
import com.seazn.capture.engine.core.RecordEntry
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

  /**
   * Review N74 I1: on the device each read is stamped from its own `getTimestamp`, so under load the stamps jitter. Six
   * reads of 1 024 frames, each with a timestamp whose newest frame is the read's last, so `t_first = nanoTime - 21 333 333
   * ns`: 1 000 000, then 1.5 ms late, 1.5 ms early, 4 ms late (each against the previous end), then 4.5 ms late and
   * 4.5 ms early. AudioClock lands the first four on the previous end ([AudioClock.FOLLOW_ON_US]), so one take carries
   * them; the fifth and sixth keep their own stamps and start takes of their own.
   */
  @Test
  fun `reads stamped from their own timestamps, jittered within 4 ms, still go in one take`() {
    val clock = AudioClock(48_000, 4, bufferBytes = 24_000 * 4) { error("every read has a timestamp") }
    val queue = queue()
    val nanos = listOf(1_021_333_333L, 1_044_166_333L, 1_062_499_333L, 1_089_333_333L, 1_111_166_333L, 1_127_999_333L)
    nanos.forEachIndexed { k, nanoTime ->
      val pcm = ByteBuffer.allocateDirect(chunk).apply { put(0, k.toByte()) }
      queue.put(queue.epoch(), clock.next(chunk, AudioClock.Stamp(nanoTime, framePosition = (k + 1) * 1_024L)), pcm, chunk)
    }
    assertEquals(listOf(0, 1, 2, 3) to 1_000_000L, take(queue, room = 8 * chunk))
    assertEquals(listOf(4) to 1_089_833L, take(queue, room = 8 * chunk), "4.5 ms late: its own stamp")
    assertEquals(listOf(5) to 1_106_666L, take(queue, room = 8 * chunk), "4.5 ms early: its own stamp")
  }

  /**
   * Review N74 I2: what the device round reads. Chunks 1 000 000 and 1 021 333 follow on; 1 047 666 misses its place
   * (1 042 666) by 5 000 us, near; 1 069 000 follows 1 047 666 (1 us off); 1 150 000 misses 1 090 332 by 59 668 us, a
   * gap. Three takes, five reads, at most two in a take, one near refusal and one gap refusal, the worst 59 668 us; said
   * at most once a minute, the first call starting the minute.
   */
  @Test
  fun `the takes are counted for a report a minute - reads, the most in one take, and the refusals near and far`() {
    val queue = queue()
    listOf(1_000_000L, 1_021_333L, 1_047_666L, 1_069_000L, 1_150_000L).forEachIndexed { i, pts -> put(queue, i, pts) }
    assertNull(queue.joinReport(nowMs = 0), "the minute starts")
    assertEquals(listOf(0, 1) to 1_000_000L, take(queue, room = 8 * chunk))
    assertEquals(listOf(2, 3) to 1_047_666L, take(queue, room = 8 * chunk))
    assertEquals(listOf(4) to 1_150_000L, take(queue, room = 8 * chunk))
    assertNull(queue.joinReport(nowMs = 59_999))
    assertEquals(MicQueue.JoinReport(takes = 3, reads = 5, most = 2, refusedNear = 1, refusedGap = 1, worstMissUs = 59_668), queue.joinReport(nowMs = 60_000))
    assertNull(queue.joinReport(nowMs = 60_001), "the next minute")
    put(queue, 9, 2_000_000)
    assertEquals(listOf(9) to 2_000_000L, take(queue, room = 8 * chunk))
    assertNull(queue.joinReport(nowMs = 119_999))
    assertEquals(MicQueue.JoinReport(takes = 1, reads = 1, most = 1, refusedNear = 0, refusedGap = 0, worstMissUs = 0), queue.joinReport(nowMs = 120_000))
    assertNull(queue.joinReport(nowMs = 180_000), "no take in the minute: nothing to say")
  }

  /**
   * Review N74 I2 (mutation A-11): a miss of up to 10 000 us is near, past it a gap. Each take starts at its own chunk
   * and expects the next 21 333 us on: 1 031 333 misses 1 021 333 by 10 000 (near), 1 057 666 misses 1 052 666 by
   * 5 000 (near), 1 089 000 misses 1 078 999 by 10 001 (a gap).
   */
  @Test
  fun `a miss up to 10 ms is counted near, and past it a gap`() {
    val queue = queue()
    listOf(1_000_000L, 1_031_333L, 1_057_666L, 1_089_000L).forEachIndexed { i, pts -> put(queue, i, pts) }
    assertNull(queue.joinFlush())
    repeat(4) { i -> assertEquals(listOf(i), take(queue, room = 8 * chunk)?.first) }
    assertEquals(MicQueue.JoinReport(takes = 4, reads = 4, most = 1, refusedNear = 2, refusedGap = 1, worstMissUs = 10_001), queue.joinFlush())
  }

  /** Re-review m-A: the line reads the same on a phone set to French: the mean with a dot, never "2,5". */
  @Test
  fun `the takes line has a dot in its mean whatever the phone's locale`() {
    val before = java.util.Locale.getDefault()
    try {
      java.util.Locale.setDefault(java.util.Locale.FRANCE)
      assertEquals(
        "Audio takes: 2 takes, 5 reads, mean 2.5, most 4; refused near 1, gap 0, worst miss 5000 us",
        MicQueue.JoinReport(takes = 2, reads = 5, most = 4, refusedNear = 1, refusedGap = 0, worstMissUs = 5_000).line(),
      )
    } finally {
      java.util.Locale.setDefault(before)
    }
  }

  /** Review N74 I2: a stop says what the minute holds at once; the next minute starts at the next report's call. */
  @Test
  fun `a flush says what is held at once, and the next minute starts at the next call`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    assertNull(queue.joinReport(nowMs = 0))
    assertEquals(listOf(0) to 1_000_000L, take(queue, room = 8 * chunk))
    assertEquals(MicQueue.JoinReport(takes = 1, reads = 1, most = 1, refusedNear = 0, refusedGap = 0, worstMissUs = 0), queue.joinFlush())
    assertNull(queue.joinFlush(), "nothing held")
    assertNull(queue.joinReport(nowMs = 10), "the minute starts again")
    put(queue, 1, 2_000_000)
    assertEquals(listOf(1) to 2_000_000L, take(queue, room = 8 * chunk))
    assertNull(queue.joinReport(nowMs = 60_009))
    assertEquals(MicQueue.JoinReport(takes = 1, reads = 1, most = 1, refusedNear = 0, refusedGap = 0, worstMissUs = 0), queue.joinReport(nowMs = 60_010))
  }

  /**
   * N76 (C): R-60ES has a takes line each minute and none at either Stop. A stop clears the queue before it flushes
   * (ClockedMicSource.stopStream): the clear keeps the counts, so the flush still says them.
   */
  @Test
  fun `N76 a stop's clear keeps the minute's counts for its flush`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    assertNull(queue.joinReport(nowMs = 0))
    take(queue, room = 8 * chunk)
    queue.clear()
    assertEquals(MicQueue.JoinReport(takes = 1, reads = 1, most = 1, refusedNear = 0, refusedGap = 0, worstMissUs = 0), queue.joinFlush())
  }

  /**
   * N76 (C): the line was written, after the machine's `ended`, with no sid, so Send record's attribution (capture-record
   * A2: a window runs through `ended`) and the server's dropped it. The stop's report is the minute's `vendor-log` line, word
   * for word, written as a line about the broadcast (BridgeCore gives it the broadcast's sid).
   */
  @Test
  fun `N76 the stop's report is the minute's vendor-log line, tagged as ClockedMicSource writes it`() {
    val report = MicQueue.JoinReport(takes = 2, reads = 5, most = 4, refusedNear = 1, refusedGap = 0, worstMissUs = 5_000)
    assertEquals(
      RecordEntry(
        "vendor-log",
        listOf("tag" to "ClockedMicSource", "message" to "Audio takes: 2 takes, 5 reads, mean 2.5, most 4; refused near 1, gap 0, worst miss 5000 us", "error" to null),
        "warn",
      ),
      report.entry("ClockedMicSource"),
    )
  }

  /**
   * Review N74 M6: a clear leaves the old chunks' bytes in their slots. A take that empties the ring stops there, though
   * the slot after the last chunk holds one whose stamp would follow on.
   */
  @Test
  fun `a take stops when the ring is empty, never at a cleared chunk that would follow on`() {
    val queue = queue()
    put(queue, 0, 1_000_000)
    put(queue, 1, 1_021_333)
    queue.clear()
    put(queue, 5, 1_000_000)
    assertEquals(listOf(5) to 1_000_000L, take(queue, room = 8 * chunk))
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
