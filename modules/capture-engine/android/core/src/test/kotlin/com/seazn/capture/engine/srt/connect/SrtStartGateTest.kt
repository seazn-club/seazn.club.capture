package com.seazn.capture.engine.srt.connect

import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Stall fix B (N55): each SRT connection's media starts at a video keyframe, never at the capture clock. The buffers are
 * MPEG-TS as StreamPack 3.2.1's muxer writes them (`TS.write`, `Pes.write`, `AdaptationField`): the first TS packet of a
 * frame has payload_unit_start, a video frame's adaptation field carries random_access_indicator when it is a keyframe,
 * and its payload starts with the PES header `00 00 01 <stream id>`. A table (PAT, PMT, SDT) has no PES header.
 */
class SrtStartGateTest {
  @Test
  fun `before the first keyframe of a connection, video and audio are dropped and the tables pass`() {
    val gate = SrtStartGate()
    gate.connected()
    assertFalse(gate.admits(true, video(key = false)), "a delta frame before any keyframe")
    assertFalse(gate.admits(false, continuation()), "its continuation too")
    assertFalse(gate.admits(true, audio()), "audio before the picture can start")
    assertTrue(gate.admits(true, table()), "a PAT or PMT passes: the receiver needs it to read the keyframe")
    assertTrue(gate.admits(false, continuation()), "and the rest of that table")
  }

  @Test
  fun `the first keyframe opens the connection, and everything after it passes, delta frames and audio included`() {
    val gate = SrtStartGate()
    gate.connected()
    assertTrue(gate.admits(true, video(key = true)))
    assertTrue(gate.admits(false, continuation()))
    assertTrue(gate.admits(true, video(key = false)))
    assertTrue(gate.admits(false, continuation()))
    assertTrue(gate.admits(true, audio()))
  }

  @Test
  fun `a second connection starts closed again - a restart never resumes mid-GOP`() {
    val gate = SrtStartGate()
    gate.connected()
    assertTrue(gate.admits(true, video(key = true)))
    gate.connected()
    assertFalse(gate.admits(true, video(key = false)))
    assertFalse(gate.admits(false, continuation()), "a frame's tail with its head on the old connection")
    assertTrue(gate.admits(true, video(key = true)))
  }

  @Test
  fun `a connection's first packet that is a frame's tail is dropped`() {
    val gate = SrtStartGate()
    gate.connected()
    assertFalse(gate.admits(false, continuation()))
  }

  @Test
  fun `a reconnect in the middle of a frame drops that frame's tail`() {
    val gate = SrtStartGate()
    gate.connected()
    assertTrue(gate.admits(true, video(key = true)))
    gate.connected()
    assertFalse(gate.admits(false, continuation()), "its head went on the old connection")
  }

  @Test
  fun `a keyframe's bytes behind no sync byte, or with no payload_unit_start, are not read as one`() {
    val gate = SrtStartGate()
    gate.connected()
    val unsynced = video(key = true).also { it.put(0, 0x46) }
    assertTrue(gate.admits(true, unsynced), "not TS: passed as it is")
    val unstarted = video(key = true).also { it.put(1, 0x01) }
    assertTrue(gate.admits(true, unstarted), "no PES starts here")
    assertFalse(gate.admits(true, video(key = false)), "neither opened the gate")
  }

  @Test
  fun `an audio frame marked random access is not a keyframe - only a video stream id opens it`() {
    val gate = SrtStartGate()
    gate.connected()
    assertFalse(gate.admits(true, pes(streamId = 0xC0, randomAccess = true)))
    assertTrue(gate.admits(true, pes(streamId = 0xEF, randomAccess = true)), "the last video stream id")
  }

  @Test
  fun `a video frame with no adaptation field is no keyframe`() {
    val gate = SrtStartGate()
    gate.connected()
    assertFalse(gate.admits(true, pes(streamId = 0xE0, randomAccess = false, adaptation = false)))
  }

  @Test
  fun `the gate reads without moving the buffer - the sink sends the same bytes`() {
    val gate = SrtStartGate()
    gate.connected()
    val buffer = video(key = true)
    buffer.position(0)
    gate.admits(true, buffer)
    assertEquals(0, buffer.position())
    assertEquals(TS_PACKET * 7, buffer.remaining())
  }

  @Test
  fun `an empty or short buffer, or one that is not TS, passes and never opens the gate`() {
    val gate = SrtStartGate()
    gate.connected()
    assertTrue(gate.admits(true, ByteBuffer.allocate(0)))
    assertTrue(gate.admits(true, ByteBuffer.wrap(byteArrayOf(0x47, 0x40))))
    assertTrue(gate.admits(true, ByteBuffer.allocate(TS_PACKET)))
    assertFalse(gate.admits(true, video(key = false)), "still closed")
  }

  @Test
  fun `a PES header past the first TS packet is not read - the adaptation field fills it`() {
    val gate = SrtStartGate()
    gate.connected()
    val buffer = ByteBuffer.allocate(TS_PACKET * 2)
    buffer.put(0, 0x47)
    buffer.put(1, 0x40)
    buffer.put(3, 0x30)
    buffer.put(4, 183.toByte()) // adaptation length: the whole packet
    buffer.put(5, 0x40)
    buffer.put(TS_PACKET, 0) // what would be "00 00 01 E0" in the next packet
    buffer.put(TS_PACKET + 1, 0)
    buffer.put(TS_PACKET + 2, 1)
    buffer.put(TS_PACKET + 3, 0xE0.toByte())
    assertTrue(gate.admits(true, buffer), "read as no PES start: a table, so it passes")
    assertFalse(gate.admits(true, video(key = false)), "and it did not open the gate")
  }

  @Test
  fun `before any connect the gate is closed`() {
    assertFalse(SrtStartGate().admits(true, video(key = false)))
  }

  private fun video(key: Boolean) = pes(streamId = 0xE0, randomAccess = key)

  private fun audio() = pes(streamId = 0xC0, randomAccess = false)

  /** One SRT payload of seven TS packets, the first a PES start as `Pes.write` makes it (PCR in the adaptation field). */
  private fun pes(streamId: Int, randomAccess: Boolean, adaptation: Boolean = true): ByteBuffer {
    val buffer = ByteBuffer.allocate(TS_PACKET * 7)
    buffer.put(0x47)
    buffer.put(0x41) // payload_unit_start, PID high bits
    buffer.put(0x00)
    val at: Int
    if (adaptation) {
      buffer.put(0x30) // adaptation field and payload
      buffer.put(7) // flags and a PCR
      buffer.put(((if (randomAccess) 0x40 else 0) or 0x10).toByte())
      repeat(6) { buffer.put(0) }
      at = 4 + 1 + 7
    } else {
      buffer.put(0x10) // payload only
      at = 4
    }
    buffer.put(at, 0)
    buffer.put(at + 1, 0)
    buffer.put(at + 2, 1)
    buffer.put(at + 3, streamId.toByte())
    buffer.position(0)
    return buffer
  }

  /** A PAT as `Psi.write` makes it: payload_unit_start, payload only, a pointer field, then the table. */
  private fun table(): ByteBuffer {
    val buffer = ByteBuffer.allocate(TS_PACKET)
    buffer.put(0, 0x47)
    buffer.put(1, 0x40)
    buffer.put(3, 0x10)
    buffer.put(4, 0) // pointer field
    buffer.put(5, 0) // table id: PAT
    return buffer
  }

  /** A TS packet with no payload_unit_start: a frame's later packets. */
  private fun continuation(): ByteBuffer {
    val buffer = ByteBuffer.allocate(TS_PACKET * 7)
    buffer.put(0, 0x47)
    buffer.put(1, 0x01)
    buffer.put(3, 0x10)
    return buffer
  }

  private companion object {
    const val TS_PACKET = 188
  }
}
