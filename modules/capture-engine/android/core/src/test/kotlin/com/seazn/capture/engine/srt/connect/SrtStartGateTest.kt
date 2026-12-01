package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.AUDIO
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.AUDIO_PID
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.PAT_PID
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.VIDEO
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.VIDEO_PID
import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Stall fix B (N55), as fixed after review C1: each SRT connection's media starts at a video keyframe, never at the
 * capture clock. The packets are built the way StreamPack 3.2.1's muxer builds them ([MuxedTs], a port of `TS.write`):
 * a frame of more than 7 TS packets is several SRT packets, and NONE of them has `isFirstPacketFrame` (TS.kt:139 sets it
 * only when a flush happens at the first TS packet), so the gate reads a frame's start from the buffer itself.
 *
 * The rule: a frame's first SRT packet starts with the TS packet carrying payload_unit_start. A table (PAT, PMT, SDT:
 * no adaptation field) always passes. A video PES whose adaptation field has random_access opens the connection.
 * Before that, every other frame is dropped, AUDIO INCLUDED: the connection starts with the picture, and an audio frame's
 * random_access (every AAC frame has it) never opens it. A frame's later packets take its first packet's answer.
 */
class SrtStartGateTest {
  private val lines = mutableListOf<RecordEntry>()
  private var nowMs = 1_000L
  private val gate = SrtStartGate({ lines += it }) { nowMs }
  private val ts = MuxedTs()

  private fun keyframe(size: Int = 6_000) = ts.pes(VIDEO_PID, VIDEO, size, key = true)

  private fun delta(size: Int = 1_500) = ts.pes(VIDEO_PID, VIDEO, size, key = false)

  private fun audio(size: Int = 300) = ts.pes(AUDIO_PID, AUDIO, size, key = true)

  private fun pat() = ts.psi(PAT_PID)

  private fun admitted(frame: List<Muxed>) = frame.map { gate.admits(it.buffer) }

  @Test
  fun `the fixture is StreamPack's packetisation - a big frame is several SRT packets, none flagged as the first`() {
    val frame = keyframe()
    assertTrue(frame.size >= 3, "6,000 bytes is over 7 TS packets: ${frame.size}")
    assertEquals(List(frame.size) { false }, frame.map { it.isFirstPacketFrame }, "TS.kt:139, packetIndicator == 0 at a flush")
    assertEquals(0x40, frame.first().buffer.get(1).toInt() and 0x40, "the first SRT packet starts with payload_unit_start")
    assertTrue(frame.drop(1).all { it.buffer.get(1).toInt() and 0x40 == 0 }, "the later ones never do")
    assertTrue(pat().single().isFirstPacketFrame, "a table is one TS packet, so it is flagged")
    assertTrue(delta(100).single().isFirstPacketFrame, "and so is a tiny frame: the flag means one-packet, not first")
    assertEquals(listOf<Byte>(1, 0x40), audio().first().buffer.let { listOf(it.get(4), it.get(5)) }, "audio: no PCR, [1, flags]")
    assertEquals(listOf<Byte>(7, 0x50), keyframe().first().buffer.let { listOf(it.get(4), it.get(5)) }, "video carries the PCR")
  }

  @Test
  fun `a multi-packet keyframe opens the connection, and everything after it passes`() {
    gate.connected()
    assertEquals(List(keyframe().size) { true }, admitted(keyframe()))
    assertTrue(admitted(delta()).all { it }, "a delta frame")
    assertTrue(admitted(audio()).all { it }, "audio")
    assertTrue(admitted(delta(100)).all { it }, "a tiny P-frame (one TS packet, under 157 bytes) after open passes")
    assertTrue(admitted(pat()).all { it })
  }

  @Test
  fun `before the first keyframe, delta frames, tiny frames and audio are dropped and the tables pass`() {
    gate.connected()
    assertTrue(admitted(delta()).none { it }, "a delta frame, every packet")
    assertTrue(admitted(delta(100)).none { it }, "a tiny P-frame is media, never read as a table")
    assertTrue(admitted(audio()).none { it }, "audio, though every AAC frame has random_access")
    assertTrue(admitted(pat()).all { it }, "a PAT passes: the receiver needs it to read the keyframe")
  }

  @Test
  fun `a periodic PAT in the middle of a GOP does not open the connection`() {
    gate.connected()
    assertTrue(admitted(pat()).all { it })
    assertTrue(admitted(delta()).none { it }, "the delta frame after the PAT is still dropped")
    assertTrue(admitted(keyframe()).all { it })
  }

  @Test
  fun `a reconnect closes the gate again - a restart never resumes mid-GOP`() {
    gate.connected()
    admitted(keyframe())
    gate.connected()
    assertTrue(admitted(delta()).none { it })
    assertTrue(admitted(keyframe()).all { it })
  }

  @Test
  fun `each connection counts its own drops`() {
    gate.connected()
    val first = admitted(delta()).size + admitted(delta()).size
    gate.connected()
    val second = admitted(audio()).size
    admitted(keyframe())
    assertEquals(
      listOf("never-opened" to first, "opened" to second),
      lines.map { line -> line.fields.toMap().let { it["state"] to it["dropped"] } },
      "the second connection's count starts again",
    )
  }

  @Test
  fun `a reconnect in the middle of a frame drops that frame's tail`() {
    gate.connected()
    val frame = keyframe()
    assertTrue(gate.admits(frame.first().buffer))
    gate.connected()
    assertTrue(frame.drop(1).none { gate.admits(it.buffer) }, "its head went on the old connection")
  }

  @Test
  fun `a connection's first packet that is a frame's tail is dropped`() {
    gate.connected()
    assertFalse(gate.admits(delta()[1].buffer))
  }

  @Test
  fun `the gate's opening is one line - how many packets it dropped and how long it waited`() {
    gate.connected()
    val dropped = delta().size + audio().size + delta(100).size
    admitted(delta())
    admitted(audio())
    admitted(pat())
    nowMs += 1_250
    admitted(delta(100))
    admitted(keyframe())
    admitted(keyframe())
    assertEquals(listOf(RecordEntry("srt-gate", listOf("state" to "opened", "dropped" to dropped, "ms" to 1_250L))), lines)
  }

  @Test
  fun `a connection that ends without opening says so - once, and only when it dropped something`() {
    gate.connected()
    admitted(pat())
    gate.connected()
    assertEquals(emptyList(), lines, "nothing dropped, nothing to say")
    val dropped = admitted(delta()).size
    nowMs += 400
    gate.closed()
    gate.closed()
    assertEquals(listOf(RecordEntry("srt-gate", listOf("state" to "never-opened", "dropped" to dropped, "ms" to 400L))), lines)
    lines.clear()
    gate.connected()
    admitted(delta())
    admitted(keyframe())
    lines.clear()
    gate.connected()
    assertEquals(emptyList(), lines, "a connection that opened, after drops, ends with nothing more to say")
  }

  @Test
  fun `a keyframe's bytes behind no sync byte, or with no payload_unit_start, are not read as a frame's start`() {
    gate.connected()
    val first = keyframe().first().buffer
    val noSync = ByteBuffer.wrap(first.array().copyOf()).apply { put(0, 0x00) }
    assertFalse(gate.admits(noSync))
    val noStart = ByteBuffer.wrap(first.array().copyOf()).apply { put(1, (get(1).toInt() and 0xBF).toByte()) }
    assertFalse(gate.admits(noStart))
  }

  @Test
  fun `a video PES with no random_access, or random_access with no video stream id, does not open it`() {
    gate.connected()
    val first = keyframe().first().buffer
    val noRandomAccess = ByteBuffer.wrap(first.array().copyOf()).apply { put(5, (get(5).toInt() and 0xBF).toByte()) }
    assertFalse(gate.admits(noRandomAccess))
    val notVideo = ByteBuffer.wrap(first.array().copyOf()).apply { put(4 + 8 + 3, 0xF0.toByte()) }
    assertFalse(gate.admits(notVideo))
    val noPesStart = ByteBuffer.wrap(first.array().copyOf()).apply { put(4 + 8 + 2, 0x02) }
    assertFalse(gate.admits(noPesStart))
  }

  @Test
  fun `it never moves the buffer`() {
    gate.connected()
    val frame = keyframe()
    val at = frame.first().buffer.position()
    gate.admits(frame.first().buffer)
    assertEquals(at, frame.first().buffer.position())
  }

  @Test
  fun `a buffer shorter than a TS header is never a frame's start - dropped while closed, passed once open`() {
    gate.connected()
    assertFalse(gate.admits(ByteBuffer.allocate(0)))
    assertFalse(gate.admits(ByteBuffer.wrap(byteArrayOf(0x47, 0x40))), "a sync byte and payload_unit_start, then nothing")
    admitted(keyframe())
    assertTrue(gate.admits(ByteBuffer.wrap(byteArrayOf(0x47, 0x40))))
  }

  @Test
  fun `a 4-byte start whose header says an adaptation field follows is media, and never read past its end`() {
    gate.connected()
    val headerOnly = byteArrayOf(0x47, 0x41, 0x00, 0x30) // PUSI, PID 256, adaptation field and payload
    assertFalse(gate.admits(ByteBuffer.wrap(headerOnly)), "media before the keyframe: dropped, no throw")
    assertFalse(gate.admits(ByteBuffer.wrap(headerOnly + byteArrayOf(0x07))), "5 bytes: a length and no flags")
    admitted(keyframe())
    assertTrue(gate.admits(ByteBuffer.wrap(headerOnly)), "media after it passes")
    assertTrue(gate.admits(ByteBuffer.wrap(byteArrayOf(0x47, 0x40, 0x00, 0x10))), "and a 4-byte table start too")
  }

  @Test
  fun `a closed sink that never connected says nothing`() {
    gate.closed()
    assertEquals(emptyList(), lines)
  }
}
