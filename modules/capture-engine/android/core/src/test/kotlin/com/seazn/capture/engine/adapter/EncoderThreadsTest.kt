package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Shared
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N66 (focus-edge A/V design, "Proof"): the thread each encoder's MediaCodec events arrive on, once per encoder per
 * broadcast: `encoder-thread {source, word}`. The glue hears every dispatch the codec's callbacks make onto the encoder's
 * own dispatcher, on the thread that makes it; only the first after each arm is a line.
 */
class EncoderThreadsTest {
  private fun line(source: String, thread: String) = RecordEntry("encoder-thread", listOf("source" to source, "word" to thread))

  @Test
  fun `its kind is listed and its keys are plain words`() {
    val list = Shared.read("scrub/allow-list.json")
    assertTrue(list.getJSONObject("kinds").has("encoder-thread"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) } }
    assertTrue(plain.containsAll(listOf("source", "word")))
  }

  @Test
  fun `nothing is said before the first arm`() {
    assertNull(EncoderThreads().seen(video = true, thread = "main"))
  }

  @Test
  fun `the first dispatch of each encoder after an arm is one line, and the rest are none`() {
    val threads = EncoderThreads()
    threads.arm()
    assertEquals(line("video", "media-default"), threads.seen(video = true, thread = "media-default"))
    assertNull(threads.seen(video = true, thread = "main"), "the video encoder is said once")
    assertEquals(line("audio", "main"), threads.seen(video = false, thread = "main"), "main is said as it is: that is the finding")
    assertNull(threads.seen(video = false, thread = "media-default"))
  }

  @Test
  fun `a second broadcast's arm says each again, once`() {
    val threads = EncoderThreads()
    threads.arm()
    threads.seen(video = true, thread = "a")
    threads.arm()
    assertEquals(line("video", "b"), threads.seen(video = true, thread = "b"))
    assertEquals(line("audio", "c"), threads.seen(video = false, thread = "c"))
    threads.arm()
    threads.arm()
    assertEquals(line("audio", "d"), threads.seen(video = false, thread = "d"), "two arms are one")
    assertNull(threads.seen(video = false, thread = "e"))
  }
}
