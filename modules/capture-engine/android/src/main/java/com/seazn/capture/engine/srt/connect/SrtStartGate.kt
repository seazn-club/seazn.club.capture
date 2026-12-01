package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry
import java.nio.ByteBuffer

/**
 * Stall fix B (N55): each SRT connection's media starts at a video keyframe. StreamPack's SrtSink dropped every packet
 * captured before the connection (`connectionTime > packet.ts`), so a restart while the phone was starved threw away
 * up to 1.6 s of frames and could start mid-GOP, which the receiver cannot decode until the next IDR. This gate drops
 * the frames before the connection's first video keyframe, whenever they were captured, and passes everything from it
 * on. Audio before that keyframe is dropped too: the connection starts with the picture. The tables (PAT, PMT, SDT)
 * always pass: the receiver needs them to read that keyframe.
 *
 * It reads the buffers StreamPack 3.2.1's muxer hands the sink, one frame's packets in order (`TsMuxer` is synchronized
 * and `CompositeEndpoint` waits on each packet's write). Each `TS.write` call fills a fresh buffer of up to 7 TS
 * packets, and only the call's first TS packet has payload_unit_start (TS.kt:50–68), so a frame's first SRT packet is
 * the one whose first TS packet has the sync byte and payload_unit_start. SrtPacket's `isFirstPacketFrame` is NOT
 * that: TS.kt:139 sets it only when a flush happens at the first TS packet, a frame of one TS packet (review C1). A
 * table has no adaptation field (`Psi.write`); a PES always has one (`Pes.write`), with random_access on a keyframe
 * (every AAC frame has it too), then the header `00 00 01 <stream id>`; video stream ids are 0xE0–0xEF. A frame's later
 * packets pass once the connection is open, and are dropped before: a table is one TS packet, so it never has any.
 *
 * Review I2: the drops are counted per connection, and said in one line, `srt-gate {state, dropped, ms}`: `opened` at
 * the keyframe, or `never-opened` when a connection that dropped something ends without one. Once open, a connection
 * passes everything until the next, so a gate never closes again under one connection. It never moves the buffer.
 * Imports nothing Android, so core's tests run it.
 */
class SrtStartGate(private val line: (RecordEntry) -> Unit, private val clock: () -> Long) {
  /** The connection has sent its first video keyframe. */
  @Volatile private var open = false

  /** A connection is held: [connected] was called and nothing has ended it. */
  @Volatile private var held = false

  @Volatile private var dropped = 0

  @Volatile private var connectedAtMs = 0L

  /** A new connection: closed until its first keyframe, so a frame's tail left from the old one is dropped. */
  @Synchronized
  fun connected() {
    ended()
    open = false
    held = true
    dropped = 0
    connectedAtMs = clock()
  }

  /** The sink closed: a connection that never opened says what it dropped. */
  @Synchronized
  fun closed() = ended()

  /** Whether the sink sends this packet. */
  @Synchronized
  fun admits(buffer: ByteBuffer): Boolean {
    val passing =
      open ||
        when (startOf(buffer)) {
          Start.KEYFRAME -> opened()
          Start.TABLE -> true
          Start.MEDIA, Start.TAIL -> false
        }
    if (!passing) dropped += 1
    return passing
  }

  private fun opened(): Boolean {
    open = true
    line(RecordEntry("srt-gate", listOf("state" to OPENED, "dropped" to dropped, "ms" to clock() - connectedAtMs)))
    return true
  }

  private fun ended() {
    if (held && !open && dropped > 0) {
      line(RecordEntry("srt-gate", listOf("state" to NEVER_OPENED, "dropped" to dropped, "ms" to clock() - connectedAtMs)))
    }
    held = false
  }

  private enum class Start {
    KEYFRAME,
    MEDIA,
    TABLE,
    TAIL,
  }

  /** What the buffer's first TS packet is: a frame's tail, a table, a video keyframe, or other media. */
  private fun startOf(buffer: ByteBuffer): Start {
    val at = buffer.position()
    val end = minOf(buffer.limit(), at + TS_PACKET)
    if (end - at < TS_HEADER || buffer.get(at) != SYNC) return Start.TAIL
    if (buffer.get(at + 1).toInt() and PAYLOAD_START == 0) return Start.TAIL
    val control = buffer.get(at + 3).toInt() shr 4 and 0x3
    if (control and HAS_ADAPTATION == 0) return Start.TABLE
    // A start with an adaptation field is a PES; with no byte for the field's length it is media, never read past.
    if (end - at < TS_HEADER + 1) return Start.MEDIA
    val length = buffer.get(at + TS_HEADER).toInt() and 0xFF
    val randomAccess = length > 0 && at + TS_HEADER + 1 < end && buffer.get(at + TS_HEADER + 1).toInt() and RANDOM_ACCESS != 0
    val payload = at + TS_HEADER + 1 + length
    if (!randomAccess || payload + PES_START > end) return Start.MEDIA
    if (buffer.get(payload) != ZERO || buffer.get(payload + 1) != ZERO || buffer.get(payload + 2) != ONE) return Start.MEDIA
    return if (buffer.get(payload + 3).toInt() and 0xFF in VIDEO_STREAMS) Start.KEYFRAME else Start.MEDIA
  }

  companion object {
    const val OPENED = "opened"
    const val NEVER_OPENED = "never-opened"
    private const val TS_PACKET = 188
    private const val TS_HEADER = 4
    private const val PES_START = 4
    private const val SYNC: Byte = 0x47
    private const val ZERO: Byte = 0
    private const val ONE: Byte = 1
    private const val PAYLOAD_START = 0x40
    private const val HAS_ADAPTATION = 0x2
    private const val RANDOM_ACCESS = 0x40
    private val VIDEO_STREAMS = 0xE0..0xEF
  }
}
