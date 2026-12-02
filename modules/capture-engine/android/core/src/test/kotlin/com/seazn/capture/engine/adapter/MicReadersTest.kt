package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * N71, review 1 I1: never two readers on one recording, and nothing reads a freed one. A stopped reader is kept until it
 * has ended; a start waits for it, and refuses while it lives. At a release the recording is the caller's to free once
 * its reader has ended, else the reader's own, when it ends.
 */
class MicReadersTest {
  private val plan = MicPlan(48_000, 4, 3_840)

  /** A recording whose reads block until [woken], then answer 0, the stop's wake. */
  private class Blocking : MicRecording {
    val woken = CountDownLatch(1)
    @Volatile var reads = 0
    @Volatile var released = 0

    override fun read(pcm: ByteBuffer, size: Int): Int {
      reads += 1
      woken.await(5, TimeUnit.SECONDS)
      return 0
    }

    override fun stamp(): AudioClock.Stamp? = null

    override fun release() {
      released += 1
    }
  }

  private fun reading(recording: MicRecording): MicReading {
    val queue = MicQueue(plan.readBytes, 4, 4, 48_000)
    return MicReading(recording, plan, AudioClock(48_000, 4, 96_000), queue, queue.epoch())
  }

  /** Started on a thread of its own, and in its first read. */
  private fun started(readers: MicReaders, recording: Blocking): MicReading {
    val it = reading(recording)
    readers.start(it)
    thread { it.run() }
    while (recording.reads == 0) Thread.sleep(1)
    return it
  }

  @Test
  fun `a stop keeps the reader it stopped, which a start waits for`() {
    val readers = MicReaders()
    val recording = Blocking()
    val first = started(readers, recording)
    assertSame(first, readers.current)
    assertFalse(readers.mayStart(0), "a reader runs: no second")
    assertSame(first, readers.stop())
    assertNull(readers.current)
    assertFalse(readers.mayStart(30), "its read is still in flight: no second reader")
    assertFailsWith<IllegalStateException> { readers.start(reading(recording)) }
    recording.woken.countDown()
    assertTrue(readers.mayStart(2_000), "it ended")
    readers.start(reading(recording))
  }

  @Test
  fun `a start with nothing before it may go at once`() {
    val readers = MicReaders()
    assertTrue(readers.mayStart(0))
    assertNull(readers.stop(), "a stop with no reader stops nothing")
  }

  @Test
  fun `a reader still running at a release frees the recording itself`() {
    val readers = MicReaders()
    val recording = Blocking()
    val first = started(readers, recording)
    readers.stop()
    assertFalse(readers.callerFrees(), "the reader still reads: it frees")
    recording.woken.countDown()
    assertTrue(first.awaitExit(2_000))
    assertEquals(1, recording.released)
    assertTrue(readers.mayStart(0), "the release forgets it")
  }

  @Test
  fun `a reader that has ended leaves the free to the caller`() {
    val readers = MicReaders()
    val recording = Blocking()
    val first = started(readers, recording)
    readers.stop()
    recording.woken.countDown()
    assertTrue(first.awaitExit(2_000))
    assertTrue(readers.callerFrees())
    assertEquals(0, recording.released, "the reader never frees it")
  }

  @Test
  fun `a release with no reader is the caller's`() = assertTrue(MicReaders().callerFrees())

  @Test
  fun `a running reader is stopped by the release's stop`() {
    val readers = MicReaders()
    val recording = Blocking()
    val first = started(readers, recording)
    assertFalse(readers.callerFrees(), "the current reader is the one that frees")
    recording.woken.countDown()
    assertTrue(first.awaitExit(2_000), "it was told to stop")
    assertEquals(1, recording.released)
  }
}
