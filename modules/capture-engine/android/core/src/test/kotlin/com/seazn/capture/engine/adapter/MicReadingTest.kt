package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * N71, review 1 (I1, I2, M5): the mic's reader loop, driven through a scripted recording. It asks its flag before every
 * read; a read the stop wakes is the stop; an empty read pauses, an error is kept until bytes come; anything thrown ends
 * the reader with the throwable kept, never escaping; and a recording handed to it at a release is freed by the reader
 * itself, after its last read, so nothing reads a freed recording. 48 kHz stereo: a read is 4 096 bytes.
 */
class MicReadingTest {
  private val plan = MicPlan(48_000, 4, 3_840)

  /** A recording whose reads answer [script] in order, then block until released (the stop's wake answers 0). */
  private class Scripted(vararg script: (ByteBuffer) -> Int) : MicRecording {
    val calls = mutableListOf<String>()
    private val answers = ArrayDeque(script.toList())
    val woken = CountDownLatch(1)
    var stamp: AudioClock.Stamp? = null
    var stampThrows: Throwable? = null

    override fun read(pcm: ByteBuffer, size: Int): Int {
      synchronized(calls) { calls += "read" }
      answers.removeFirstOrNull()?.let { return it(pcm) }
      woken.await(5, TimeUnit.SECONDS)
      return 0
    }

    override fun stamp(): AudioClock.Stamp? {
      synchronized(calls) { calls += "stamp" }
      stampThrows?.let { throw it }
      return stamp
    }

    override fun release() {
      synchronized(calls) { calls += "release" }
    }
  }

  private fun reading(recording: MicRecording, queue: MicQueue = queue()) =
    MicReading(recording, plan, AudioClock(48_000, 4, 96_000) { 5_000_000_000 }, queue, queue.epoch())

  private fun queue() = MicQueue(plan.readBytes, 8, 4, 48_000)

  @Test
  fun `each read is stamped when it lands and queued`() {
    val queue = queue()
    lateinit var reader: MicReading
    val recording = Scripted({ 4_096 }, { _ -> reader.finish(); 0 })
    recording.stamp = AudioClock.Stamp(nanoTime = 1_000_000_000, framePosition = 1_024)
    reader = reading(recording, queue)
    reader.run()
    assertEquals(listOf("read", "stamp", "read"), recording.calls)
    assertEquals(978_666L, queue.take(ByteBuffer.allocate(8_192), 0), "its first sample, 1 024 frames before the stamp")
    assertTrue(reader.exited)
  }

  @Test
  fun `a stop before a read means no read`() {
    val recording = Scripted({ 4_096 })
    val reader = reading(recording)
    reader.finish()
    reader.run()
    assertEquals(emptyList(), recording.calls, "the flag is asked before every read")
  }

  @Test
  fun `a read the stop wakes with 0 or a part is the stop, no error, nothing queued`() {
    for (woke in listOf(0, 12)) {
      val queue = queue()
      lateinit var reader: MicReading
      reader = reading(Scripted({ _ -> reader.finish(); woke }), queue)
      reader.run()
      assertNull(reader.failedCode, "read $woke")
      assertNull(queue.take(ByteBuffer.allocate(8_192), 0), "read $woke")
    }
  }

  @Test
  fun `an error is kept until bytes come again, and an empty read is none`() {
    lateinit var reader: MicReading
    val codes = mutableListOf<Int?>()
    val recording = Scripted({ -6 }, { codes += reader.failedCode; 0 }, { codes += reader.failedCode; 4_096 }, { codes += reader.failedCode; reader.finish(); 0 })
    reader = reading(recording)
    reader.run()
    assertEquals(listOf<Int?>(-6, -6, null), codes)
  }

  @Test
  fun `anything thrown ends the reader, kept, and never escapes`() {
    val boom = IllegalStateException("Unable to retrieve AudioRecord pointer")
    val fromRead = reading(Scripted({ throw boom }))
    fromRead.run()
    assertSame(boom, fromRead.thrown)
    assertTrue(fromRead.exited)
    val recording = Scripted({ 4_096 })
    recording.stampThrows = boom
    val fromStamp = reading(recording)
    fromStamp.run()
    assertSame(boom, fromStamp.thrown, "getTimestamp's throw too")
    assertEquals(listOf("read", "stamp"), recording.calls, "and it ends there")
  }

  @Test
  fun `a recording handed over while the reader runs is freed by it, after its last read`() {
    val recording = Scripted({ 4_096 })
    val reader = reading(recording)
    val running = thread { reader.run() }
    while (synchronized(recording.calls) { recording.calls.size } < 3) Thread.sleep(1) // read, stamp, then blocked in a read
    reader.finish()
    assertFalse(reader.awaitExit(50), "still in its read")
    assertTrue(reader.freesOnExit(), "so the reader frees it")
    recording.woken.countDown()
    assertTrue(reader.awaitExit(2_000))
    running.join()
    assertEquals(listOf("read", "stamp", "read", "release"), recording.calls, "freed once, after the last read")
  }

  @Test
  fun `a reader that has ended leaves the free to its caller`() {
    lateinit var reader: MicReading
    val recording = Scripted({ _ -> reader.finish(); 0 })
    reader = reading(recording)
    reader.run()
    assertTrue(reader.awaitExit(0))
    assertFalse(reader.freesOnExit())
    assertEquals(listOf("read"), recording.calls, "the reader never freed it")
  }

  @Test
  fun `an empty read pauses one read before the next, so a stopped recording never spins the reader`() {
    val recording = Scripted(*Array(100_000) { { _: ByteBuffer -> 0 } })
    val reader = reading(recording)
    val running = thread { reader.run() }
    Thread.sleep(210)
    reader.finish()
    running.join()
    val reads = synchronized(recording.calls) { recording.calls.size }
    assertTrue(reads in 2..150, "about one read per 21 ms, not a spin (thousands; re-review m6 slack): $reads")
  }

  @Test
  fun `a pause is woken by the stop`() {
    val recording = Scripted(*Array(1_000) { { _: ByteBuffer -> 0 } })
    val reader = reading(recording)
    val running = thread { reader.run() }
    Thread.sleep(30)
    val start = System.nanoTime()
    reader.finish()
    assertTrue(reader.awaitExit(2_000))
    assertTrue(System.nanoTime() - start < 500_000_000, "the stop does not wait out the script")
    running.join()
  }
}
