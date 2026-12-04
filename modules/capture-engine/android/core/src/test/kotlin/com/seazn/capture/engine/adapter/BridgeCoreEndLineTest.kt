package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.RecordEntry
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N76 (C, D): the capture's lines at a broadcast's end (its Stop's keyframe, the mic's last takes, the SRT drain) are
 * written after the machine's `ended`, since the machine's Stop is immediate. With no sid, capture-record's rule A2 files
 * a line only inside a pairing window, and a window runs through `ended`: Send record and the server dropped every one of
 * them (R-60ES: no `Audio takes` line at either Stop). [BridgeCore.endLine] writes such a line with the sid of the
 * broadcast held, or of the last one held, which rule A1 files by its sid whenever it comes.
 */
class BridgeCoreEndLineTest : BridgeCoreTestKit() {
  private fun lastOf(kind: String) = lines().last { it.getString("kind") == kind }

  private fun broadcastSid() = lastOf("broadcast-start").getString("sid")

  @Test
  fun `a line about the broadcast past its ended carries the broadcast's sid`() {
    live()
    val sid = broadcastSid()
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    assertTrue("ended" in kinds(), "the machine's Stop is immediate: ${kinds()}")
    core.endLine(RecordEntry("keyframe", listOf("cause" to "stop", "state" to "written", "ms" to 41L)))
    scheduler.advanceBy(0)
    val line = lastOf("keyframe")
    assertEquals(sid, line.getString("sid"))
    assertEquals("stop", line.getString("cause"))
    assertTrue(kinds().indexOf("ended") < kinds().lastIndexOf("keyframe"), "written after the ended, as on the phone")
  }

  @Test
  fun `on air it carries the broadcast held, and a plain line still carries none`() {
    live()
    core.endLine(RecordEntry("keyframe", listOf("cause" to "focus-lost")))
    core.log("info", "transition", mapOf("state" to "focus-lost"))
    scheduler.advanceBy(0)
    assertEquals(broadcastSid(), lastOf("keyframe").getString("sid"))
    assertFalse(lastOf("transition").has("sid"), "only the lines the capture names as the broadcast's")
  }

  /** A made-up second broadcast sid in the schemas' uuid pattern. */
  private val second = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"

  /** On a court code (O5), whose Stop ends the match and keeps the pairing, so one pairing holds two broadcasts. */
  private fun liveOnCourt() {
    core.start()
    core.report(Input.Network(true))
    ready()
    pair(wire = PairWire.valid() + ("court" to "Court 2"))
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
  }

  private fun stopThenGoLiveAs(sid: String) {
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(1_000)
    platform.answer = { request -> PairWire.answer(request).let { if (it is HttpOutcome.Answered) it.copy(body = it.body.replace(PairWire.SID, sid)) else it } }
    ready()
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
  }

  @Test
  fun `review M3 a second broadcast's sid replaces the first's, on air and past its ended`() {
    liveOnCourt()
    assertEquals(PairWire.SID, core.endSid())
    stopThenGoLiveAs(second)
    assertEquals(second, broadcastSid(), "the fixture's second broadcast: ${kinds()}")
    assertEquals(second, core.endSid(), "the broadcast held now")
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    core.endLine(RecordEntry("keyframe", listOf("cause" to "stop")))
    scheduler.advanceBy(0)
    assertEquals(second, lastOf("keyframe").getString("sid"), "the last held, past its ended")
  }

  @Test
  fun `review M2 the sid an event took is written, whatever is held at the write`() {
    liveOnCourt()
    val taken = core.endSid()
    stopThenGoLiveAs(second)
    core.endLine(RecordEntry("srt-drain", listOf("state" to "emptied")), taken)
    scheduler.advanceBy(0)
    assertEquals(PairWire.SID, lastOf("srt-drain").getString("sid"), "the old Stop's drain names the old broadcast")
  }

  @Test
  fun `review M2 a new pair forgets the last code's broadcast`() {
    live()
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(0)
    core.send(mapOf("kind" to "reset")) // a stream code's Stop ends the pairing; JS resets to Idle
    scheduler.advanceBy(0)
    assertEquals(PairWire.SID, core.endSid(), "a release's lines after the pairing's end are still its last broadcast's")
    pair()
    assertEquals(null, core.endSid(), "another pairing's lines name none of the last one's broadcasts: ${kinds()}")
    core.endLine(RecordEntry("srt-drain", listOf("state" to "emptied")))
    scheduler.advanceBy(0)
    assertFalse(lastOf("srt-drain").has("sid"))
  }

  @Test
  fun `before any broadcast it is a plain line, with no sid`() {
    core.start()
    pair()
    core.endLine(RecordEntry("srt-drain", listOf("state" to "emptied", "ms" to 0L)))
    scheduler.advanceBy(0)
    assertFalse(lastOf("srt-drain").has("sid"), lastOf("srt-drain").toString())
  }

  @Test
  fun `its level and fields are written as they came`() {
    live()
    core.endLine(RecordEntry("vendor-log", listOf("tag" to "ClockedMicSource", "message" to "Audio takes: 1 takes", "error" to null), "warn"))
    scheduler.advanceBy(0)
    val line = lastOf("vendor-log")
    assertEquals("warn", line.getString("level"))
    assertEquals("ClockedMicSource", line.getString("tag"))
    assertEquals(broadcastSid(), line.getString("sid"))
  }
}
