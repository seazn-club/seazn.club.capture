package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Shared
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * N57's pad is counted per connection, in one line when the connection ends: `ts-pad {count, bytes, ms, source}`, the
 * frames padded, the bytes added, how long after the connect padding started, and which stream (`video`, `audio` or
 * `both`). A connection that padded nothing writes nothing.
 */
class TsPadTallyTest {
  private var now = 1_000L
  private val lines = mutableListOf<RecordEntry>()
  private val tally = TsPadTally({ lines += it }, { now })

  @Test
  fun `a connection's pads are one line at its close, counted from its own connect`() {
    tally.connected()
    now += 4_000
    tally.padded(video = true, added = 150)
    now += 33
    tally.padded(video = true, added = 140)
    tally.padded(video = false, added = 22)
    now += 10_000
    assertEquals(emptyList(), lines, "nothing until the connection ends")
    tally.closed()
    assertEquals(listOf(RecordEntry("ts-pad", listOf("count" to 3, "bytes" to 312L, "ms" to 4_000L, "source" to "both"))), lines)
  }

  @Test
  fun `one stream's pads name it`() {
    tally.connected()
    tally.padded(video = true, added = 10)
    tally.closed()
    tally.connected()
    now += 7
    tally.padded(video = false, added = 30)
    tally.closed()
    assertEquals(listOf("video", "audio"), lines.map { it.fields.toMap()["source"] })
    assertEquals(listOf(0L, 7L), lines.map { it.fields.toMap()["ms"] })
  }

  @Test
  fun `a connection with no pad writes nothing`() {
    tally.connected()
    now += 60_000
    tally.closed()
    assertEquals(emptyList(), lines)
  }

  @Test
  fun `a pad with no connection held is not counted, before the first or after a close`() {
    tally.padded(video = true, added = 99)
    tally.connected()
    tally.closed()
    tally.padded(video = true, added = 99)
    tally.closed()
    assertEquals(emptyList(), lines)
  }

  @Test
  fun `a new connect ends the last one's count, and a second close writes nothing more`() {
    tally.connected()
    tally.padded(video = true, added = 5)
    tally.connected() // no close between: the sink reopened
    tally.padded(video = false, added = 7)
    tally.closed()
    tally.closed()
    assertEquals(listOf(listOf<Any?>(1, 5L, "video"), listOf<Any?>(1, 7L, "audio")), lines.map { it.fields.toMap().let { f -> listOf(f["count"], f["bytes"], f["source"]) } })
  }

  @Test
  fun `the kind is in the allow-list, every key is the contract's, and source is a plain word`() {
    tally.connected()
    tally.padded(video = true, added = 5)
    tally.closed()
    val list = Shared.read("scrub/allow-list.json")
    assertTrue(list.getJSONObject("kinds").has("ts-pad"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val known = plain + list.getJSONObject("scalars").keySet()
    assertEquals(emptyList(), lines.single().fields.map { it.first }.filter { it !in known })
    assertTrue("source" in plain, "a word is allowed only under a plain key")
  }
}
