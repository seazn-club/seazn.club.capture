package com.seazn.capture.engine.srt.connect

import java.nio.ByteBuffer

/**
 * Stall fix B (N55): each SRT connection's media starts at a video keyframe. StreamPack's SrtSink dropped every packet
 * captured before the connection (`connectionTime > packet.ts`), so a restart while the phone was starved threw away
 * up to 1.6 s of frames and could start mid-GOP, which the receiver cannot decode until the next IDR. This gate drops
 * the frames before the connection's first video keyframe, whenever they were captured, and passes everything from it
 * on. The tables (PAT, PMT, SDT) always pass: the receiver needs them to read that keyframe.
 *
 * It reads the MPEG-TS StreamPack 3.2.1's muxer writes, one frame's packets in order (`TsMuxer` is synchronized and
 * `CompositeEndpoint` waits on each packet's write): a frame's first SRT packet starts with the TS packet that
 * has payload_unit_start; a video keyframe's adaptation field has random_access_indicator (`Pes.write`); a PES payload
 * starts `00 00 01 <stream id>`, and video stream ids are 0xE0–0xEF. A frame's later packets take its first's answer.
 * It never moves the buffer. Imports nothing Android, so core's tests run it.
 */
class SrtStartGate {
  /** The connection has sent its first video keyframe. */
  @Volatile private var open = false

  /** The current frame's answer, which its later packets take. */
  @Volatile private var passing = false

  /** A new connection: closed until its first keyframe, and a frame's tail left from the old one is dropped. */
  fun connected() {
    open = false
    passing = false
  }

  /** Whether the sink sends this packet: [firstOfFrame] is SrtPacket's `isFirstPacketFrame`. */
  fun admits(firstOfFrame: Boolean, buffer: ByteBuffer): Boolean {
    if (!firstOfFrame) return passing
    passing =
      open ||
        when (startOf(buffer)) {
          Start.KEYFRAME -> true.also { open = true }
          Start.MEDIA -> false
          Start.OTHER -> true
        }
    return passing
  }

  private enum class Start {
    KEYFRAME,
    MEDIA,
    OTHER,
  }

  /** What the buffer's first TS packet starts: a video keyframe, other media, or anything else (a table). */
  private fun startOf(buffer: ByteBuffer): Start {
    val at = buffer.position()
    val end = minOf(buffer.limit(), at + TS_PACKET)
    if (end - at < TS_HEADER || buffer.get(at) != SYNC) return Start.OTHER
    if (buffer.get(at + 1).toInt() and PAYLOAD_START == 0) return Start.OTHER
    val control = buffer.get(at + 3).toInt() shr 4 and 0x3
    var payload = at + TS_HEADER
    var randomAccess = false
    if (control and HAS_ADAPTATION != 0) {
      val length = buffer.get(payload).toInt() and 0xFF
      if (length > 0 && payload + 1 < end) randomAccess = buffer.get(payload + 1).toInt() and RANDOM_ACCESS != 0
      payload += 1 + length
    }
    if (control and HAS_PAYLOAD == 0 || payload + PES_START > end) return Start.OTHER
    if (buffer.get(payload) != ZERO || buffer.get(payload + 1) != ZERO || buffer.get(payload + 2) != ONE) return Start.OTHER
    val streamId = buffer.get(payload + 3).toInt() and 0xFF
    return if (randomAccess && streamId in VIDEO_STREAMS) Start.KEYFRAME else Start.MEDIA
  }

  private companion object {
    const val TS_PACKET = 188
    const val TS_HEADER = 4
    const val PES_START = 4
    const val SYNC: Byte = 0x47
    const val ZERO: Byte = 0
    const val ONE: Byte = 1
    const val PAYLOAD_START = 0x40
    const val HAS_ADAPTATION = 0x2
    const val HAS_PAYLOAD = 0x1
    const val RANDOM_ACCESS = 0x40
    val VIDEO_STREAMS = 0xE0..0xEF
  }
}
