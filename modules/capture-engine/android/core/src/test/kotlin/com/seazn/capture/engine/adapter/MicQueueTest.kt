package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.adapter.AudioClock.Next
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N71: the microphone is read on its own thread into this queue, and the audio encoder takes from it, so a stalled
 * encoder or muxer never stops the mic being read (R-489H). Chunks are 2 frames of 2 bytes here: a 4-byte slot.
 * The silence for a gap goes in first, then the read that found it, each at its own stamp (N66 review M7, moved here
 * from SilenceQueue); a full queue drops its oldest chunk and counts the run of drops as one lost gap; a clear drops
 * everything and refuses any later put from the reader it replaced.
 */
class MicQueueTest {
  // N74: these stamps are on a 1 kHz toy scale, so no join tolerance: MicQueueJoinTest sweeps the join at 48 kHz.
  private fun queue(slots: Int = 4) = MicQueue(slotBytes = 4, slots = slots, bytesPerFrame = 2, sampleRate = 1_000, joinToleranceUs = 0)

  private fun pcm(vararg bytes: Int): ByteBuffer = ByteBuffer.allocateDirect(4).apply { bytes.forEachIndexed { i, b -> put(i, b.toByte()) } }

  /** One take into a 16-byte buffer whose position is 2, with a stale byte a chunk must overwrite: its bytes and stamp. */
  private fun take(queue: MicQueue, room: Int = 14): Pair<List<Byte>, Long>? {
    val buffer = ByteBuffer.allocate(2 + room)
    buffer.position(2) // StreamPack's buffer may start past zero: the bytes go from its position
    buffer.put(2, 9)
    val pts = queue.take(buffer, waitNanos = 0) ?: return null
    assertEquals(2, buffer.position(), "the position is left at the start")
    return ByteArray(buffer.remaining()).also { buffer.duplicate().get(it) }.toList() to pts
  }

  private fun bytes(vararg values: Int): List<Byte> = values.map { it.toByte() }

  @Test
  fun `a real read is given out with its bytes and stamp`() {
    val queue = queue()
    assertTrue(queue.put(queue.epoch(), Next.Real(100), pcm(1, 2, 3, 4), 4))
    assertEquals(bytes(1, 2, 3, 4) to 100L, take(queue))
    assertNull(take(queue), "nothing more")
  }

  @Test
  fun `the silence for a gap goes first, then the read that found it`() {
    val queue = queue()
    queue.put(queue.epoch(), Next.SilenceFirst(listOf(100L, 102L), 4, 104L), pcm(1, 2, 3, 4), 4)
    assertEquals(bytes(0, 0, 0, 0) to 100L, take(queue))
    assertEquals(bytes(0, 0, 0, 0) to 102L, take(queue))
    assertEquals(bytes(1, 2, 3, 4) to 104L, take(queue), "the real read, last")
    assertNull(take(queue))
  }

  @Test
  fun `a read shorter than a chunk keeps its own length`() {
    val queue = queue()
    queue.put(queue.epoch(), Next.Real(7), pcm(5, 6, 7, 8), 2)
    assertEquals(bytes(5, 6) to 7L, take(queue))
  }

  @Test
  fun `a read longer than a slot is cut to it`() {
    val queue = queue()
    val long = ByteBuffer.allocateDirect(6).apply { for (i in 0 until 6) put(i, (i + 1).toByte()) }
    queue.put(queue.epoch(), Next.Real(7), long, 6)
    assertEquals(bytes(1, 2, 3, 4) to 7L, take(queue))
  }

  @Test
  fun `the read's buffer is copied, never moved or kept`() {
    val queue = queue()
    val read = pcm(1, 2, 3, 4)
    queue.put(queue.epoch(), Next.Real(1), read, 4)
    assertEquals(0, read.position(), "the reader's buffer is left as it was")
    read.put(0, 42) // the reader reads into it again
    assertEquals(bytes(1, 2, 3, 4) to 1L, take(queue))
  }

  @Test
  fun `silence written into a reused slot overwrites what it held`() {
    val queue = queue(slots = 2)
    queue.put(queue.epoch(), Next.Real(1), pcm(1, 2, 3, 4), 4)
    queue.put(queue.epoch(), Next.Real(2), pcm(5, 6, 7, 8), 4)
    take(queue)
    take(queue) // both slots held real bytes, and the ring is back at its start
    queue.put(queue.epoch(), Next.SilenceFirst(listOf(5L), 4, 7L), pcm(8, 8, 8, 8), 4)
    assertEquals(bytes(0, 0, 0, 0) to 5L, take(queue), "silence, never the slot's old bytes")
    assertEquals(bytes(8, 8, 8, 8) to 7L, take(queue))
  }

  @Test
  fun `a chunk wider than the room is given out in frame-aligned parts, the rest stamped later`() {
    val queue = queue()
    queue.put(queue.epoch(), Next.Real(100_000), pcm(1, 2, 3, 4), 4)
    assertEquals(bytes(1, 2) to 100_000L, take(queue, room = 3), "3 bytes of room hold one 2-byte frame")
    assertEquals(bytes(3, 4) to 101_000L, take(queue), "the second frame, 1 ms later at 1 kHz")
    assertNull(take(queue))
  }

  @Test
  fun `a room under one frame is a wrong buffer, never no audio`() {
    // Review 1 M4: "nothing queued" and "no room" must not read the same: a too-small input buffer is no silent mic.
    val queue = queue()
    queue.put(queue.epoch(), Next.Real(5), pcm(1, 2, 3, 4), 4)
    assertFailsWith<IllegalArgumentException> { take(queue, room = 1) }
    assertEquals(bytes(1, 2, 3, 4) to 5L, take(queue), "the chunk is still there")
  }

  @Test
  fun `the first take after a start waits for the first read, the next ones their own wait`() {
    // Review 1 I3: the reader's first read lands 40 to 200 ms after a start; the encoder's first take waits for it.
    val queue = queue()
    val epoch = queue.clear()
    val putter = thread {
      Thread.sleep(120)
      queue.put(epoch, Next.Real(42), pcm(1, 2, 3, 4), 4)
    }
    val start = System.nanoTime()
    assertEquals(42L, queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 2_000_000_000))
    val waited = System.nanoTime() - start
    assertTrue(waited in 100_000_000 until 1_500_000_000, "woken by the read, not its own short wait: ${waited / 1_000_000} ms")
    putter.join()
    val next = System.nanoTime()
    assertNull(queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 2_000_000_000))
    assertTrue(System.nanoTime() - next < 1_000_000_000, "only the first take after a start waits that long")
  }

  @Test
  fun `a first take that finds nothing gives up at the start wait, once`() {
    val queue = queue()
    queue.clear()
    val start = System.nanoTime()
    // Re-review m6: a 400 ms start wait against a 10 ms one, so a loaded CI machine has 300 ms of slack either way.
    assertNull(queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 400_000_000))
    assertTrue(System.nanoTime() - start >= 390_000_000, "the start wait, not the short one")
    val next = System.nanoTime()
    assertNull(queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 400_000_000))
    assertTrue(System.nanoTime() - next < 300_000_000, "then the short one: a dead mic is not waited on twice")
    queue.clear()
    val again = System.nanoTime()
    assertNull(queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 400_000_000))
    assertTrue(System.nanoTime() - again >= 390_000_000, "each start waits again")
  }

  @Test
  fun `re-review m4 a clear wakes a waiting take, which then gives nothing`() {
    val queue = queue()
    queue.clear()
    val gave = CountDownLatch(1)
    var answer: Long? = -1L
    var waitedNs = 0L
    val taking = thread {
      val start = System.nanoTime()
      answer = queue.take(ByteBuffer.allocate(8), waitNanos = 10_000_000, startWaitNanos = 5_000_000_000)
      waitedNs = System.nanoTime() - start
      gave.countDown()
    }
    Thread.sleep(50)
    queue.clear()
    assertTrue(gave.await(2, TimeUnit.SECONDS), "woken by the clear itself, not left to its 5 s start wait")
    queue.put(queue.epoch(), Next.Real(9), pcm(1, 2, 3, 4), 4)
    taking.join()
    assertNull(answer, "a take begun before the clear gives nothing of the new start's")
    assertTrue(waitedNs < 2_000_000_000)
    assertEquals(bytes(1, 2, 3, 4) to 9L, take(queue), "the new start's audio is the next take's")
  }

  @Test
  fun `a full queue drops its oldest chunk and counts the run as one`() {
    val queue = queue(slots = 2)
    for (pts in 1L..4L) queue.put(queue.epoch(), Next.Real(pts), pcm(pts.toInt(), 0, 0, 0), 4)
    assertEquals(1, queue.takeOverflows(), "two drops in one run: one gap")
    assertEquals(0, queue.takeOverflows(), "taken")
    assertEquals(bytes(3, 0, 0, 0) to 3L, take(queue))
    assertEquals(bytes(4, 0, 0, 0) to 4L, take(queue))
  }

  @Test
  fun `drops on either side of a take are two runs`() {
    val queue = queue(slots = 1)
    queue.put(queue.epoch(), Next.Real(1), pcm(1, 0, 0, 0), 4)
    queue.put(queue.epoch(), Next.Real(2), pcm(2, 0, 0, 0), 4)
    take(queue)
    queue.put(queue.epoch(), Next.Real(3), pcm(3, 0, 0, 0), 4)
    queue.put(queue.epoch(), Next.Real(4), pcm(4, 0, 0, 0), 4)
    assertEquals(2, queue.takeOverflows())
  }

  @Test
  fun `a clear drops everything and refuses the replaced reader's puts`() {
    val queue = queue()
    val before = queue.epoch()
    queue.put(before, Next.Real(1), pcm(1, 2, 3, 4), 4)
    val after = queue.clear()
    assertEquals(after, queue.epoch(), "the clear answers the new epoch")
    assertNull(take(queue))
    assertFalse(queue.put(before, Next.Real(2), pcm(1, 2, 3, 4), 4), "a put from before the clear")
    assertNull(take(queue), "and nothing of it is queued")
    assertTrue(queue.put(after, Next.Real(3), pcm(1, 2, 3, 4), 4))
    assertEquals(3L, take(queue)?.second)
  }

  @Test
  fun `a clear forgets a run of drops in progress`() {
    val queue = queue(slots = 1)
    queue.put(queue.epoch(), Next.Real(1), pcm(1, 0, 0, 0), 4)
    queue.put(queue.epoch(), Next.Real(2), pcm(2, 0, 0, 0), 4)
    queue.clear()
    queue.put(queue.epoch(), Next.Real(3), pcm(3, 0, 0, 0), 4)
    queue.put(queue.epoch(), Next.Real(4), pcm(4, 0, 0, 0), 4)
    assertEquals(2, queue.takeOverflows(), "the new recording's drop is a run of its own")
  }

  @Test
  fun `an empty queue waits at most the wait, then answers nothing`() {
    val queue = queue()
    val start = System.nanoTime()
    assertNull(queue.take(ByteBuffer.allocate(8), waitNanos = 30_000_000))
    val waited = System.nanoTime() - start
    assertTrue(waited >= 25_000_000, "waited ${waited / 1_000_000} ms")
    assertTrue(waited < 1_000_000_000, "and no longer than it may")
  }

  @Test
  fun `a waiting take is woken by a put`() {
    val queue = queue()
    val epoch = queue.epoch()
    val waiting = CountDownLatch(1)
    val putter = thread {
      waiting.await(1, TimeUnit.SECONDS)
      Thread.sleep(30)
      queue.put(epoch, Next.Real(42), ByteBuffer.allocateDirect(4).apply { put(0, 7) }, 4)
    }
    waiting.countDown()
    val start = System.nanoTime()
    val buffer = ByteBuffer.allocate(8)
    assertEquals(42L, queue.take(buffer, waitNanos = 5_000_000_000))
    assertTrue(System.nanoTime() - start < 2_000_000_000, "woken by the put, not the wait's end")
    assertEquals(7, buffer.get(0).toInt())
    putter.join()
  }
}
