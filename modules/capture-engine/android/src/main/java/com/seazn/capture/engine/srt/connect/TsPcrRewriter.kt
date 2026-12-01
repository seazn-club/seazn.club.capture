package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry
import java.nio.ByteBuffer

/**
 * N63: each PCR the SRT sink sends is the frame's own decode time less [LEAD_MS], so an access unit reaches the receiver
 * before its DTS on the PCR's timeline, as ISO/IEC 13818-1 requires, while its lag between the camera and the muxer stays
 * within the lead of the steady lag: a frame whose lag rises more than that (a spike at a lock) still arrives late on
 * it, where under the muxer's own clock every frame arrived late. StreamPack 3.2.1 stamps the PCR with the
 * uptime at mux (`Pes.write`: `TimeUtils.currentTime()`, Pes.kt:35–39) while the PES carries the capture time, so on the
 * wire the PTS always trails the PCR: R-903R's tap measured 10 to 863 ms, about 106 on average, and most at a lock, a
 * focus change and the slate. This rewrites the bytes in place on their way to libsrt, without forking StreamPack.
 *
 * The rule, for each whole 188-byte TS packet from the buffer's position whose adaptation field carries a PCR
 * (PCR_flag): when the same packet starts a PES (payload_unit_start, `00 00 01`) whose header holds a PTS, the PCR's
 * 33-bit 90 kHz base becomes its DTS, or its PTS when it has no DTS, less 63,000 (700 ms), wrapped to 33 bits, with the
 * 6 reserved bits set and extension 0. PTS, DTS, payloads, tables and packets with no PCR are never touched, and neither
 * is the buffer's position or limit. 3.2.1 puts the PCR on the first video stream only (`TsMuxer.addStreams`:
 * `pcrPid`), and on the first TS packet of each of its PES, whose header always fits beside it: a PES small enough to
 * fit one TS packet loses its PCR flag to 3.2.1's stuffing (N57), and the SRT path pads every frame past that anyway.
 * So the fallback below never fires on 3.2.1's output (`TsPcrRewriterTest`, every frame size from 1 to 400 bytes; the
 * R-903R tap: 10,127 PCRs, each beside a video PTS, none with a DTS). It is there for a PCR with no timestamp beside it:
 * that PCR moves by the offset the last rewrite applied (new less original), so the clock keeps its lead and its order;
 * with no rewrite yet it passes as it came. Both are counted. The offset outlives a reconnect: the next connection's
 * first fallback is better off with the last lead than with the wall clock's.
 *
 * Each connection says, in one line at its close, `ts-pcr {count, ms, failed}`: the PCRs rewritten, the most the
 * timestamp the rule read trailed the original PCR (ms, null when none was rewritten; negative if it led throughout),
 * and the fallbacks. A connection with neither says nothing, and nothing is said with no connection held. The muxer's
 * coroutine writes while the sink opens and closes on others, so every call holds the lock, as [SrtStartGate] does.
 * Imports nothing Android, so core's tests run it.
 */
class TsPcrRewriter(private val line: (RecordEntry) -> Unit) {
  private var held = false
  private var count = 0
  private var failed = 0

  /** The most the read timestamp trailed the original PCR on this connection, in 90 kHz ticks, or null before a rewrite. */
  private var trailMost: Long? = null

  /** The last rewrite's new PCR less its original, for the fallback; null before the first. */
  private var offset: Long? = null

  /** A new connection: the last one's line is said, and this one counts from none. */
  @Synchronized
  fun connected() {
    ended()
    held = true
    count = 0
    failed = 0
    trailMost = null
  }

  /** The sink closed. */
  @Synchronized
  fun closed() = ended()

  /** Rewrites, in place, every PCR in [buffer]'s whole TS packets from its position. */
  @Synchronized
  fun rewrite(buffer: ByteBuffer) {
    var at = buffer.position()
    while (at + TS_PACKET <= buffer.limit()) {
      if (carriesPcr(buffer, at)) clock(buffer, at)
      at += TS_PACKET
    }
  }

  private fun clock(buffer: ByteBuffer, at: Int) {
    val original = base(buffer, at + PCR_AT)
    val decode = decodeTime(buffer, at)
    if (decode == null) {
      failed += 1
      offset?.let { write(buffer, at + PCR_AT, original + it) }
      return
    }
    val rewritten = decode - LEAD_TICKS
    write(buffer, at + PCR_AT, rewritten)
    offset = rewritten - original
    count += 1
    val trail = signed((original - decode) and MASK_33)
    trailMost = maxOf(trailMost ?: trail, trail)
  }

  private fun ended() {
    if (held && (count > 0 || failed > 0)) {
      line(RecordEntry("ts-pcr", listOf("count" to count, "ms" to trailMost?.let { it / TICKS_PER_MS }, "failed" to failed)))
    }
    held = false
  }

  /** A TS packet whose adaptation field is long enough for a PCR and says it has one. */
  private fun carriesPcr(buffer: ByteBuffer, at: Int): Boolean =
    buffer.get(at) == SYNC &&
      buffer.get(at + 3).toInt() and HAS_ADAPTATION != 0 &&
      buffer.get(at + 4).toInt() and 0xFF >= PCR_FIELD &&
      buffer.get(at + 5).toInt() and PCR_FLAG != 0

  /** The DTS, or the PTS when there is none, of a PES this packet starts after its adaptation field; null for none. */
  private fun decodeTime(buffer: ByteBuffer, at: Int): Long? {
    if (buffer.get(at + 1).toInt() and PAYLOAD_START == 0 || buffer.get(at + 3).toInt() and HAS_PAYLOAD == 0) return null
    val pes = at + TS_HEADER + 1 + (buffer.get(at + 4).toInt() and 0xFF)
    val end = at + TS_PACKET
    if (pes + PES_PTS + TIMESTAMP > end) return null
    if (buffer.get(pes) != ZERO || buffer.get(pes + 1) != ZERO || buffer.get(pes + 2) != ONE) return null
    return when (buffer.get(pes + PES_FLAGS).toInt() shr 6 and 0x3) {
      PTS_ONLY -> timestamp(buffer, pes + PES_PTS)
      PTS_AND_DTS -> if (pes + PES_DTS + TIMESTAMP > end) null else timestamp(buffer, pes + PES_DTS)
      else -> null
    }
  }

  private fun byte(buffer: ByteBuffer, at: Int): Long = buffer.get(at).toLong() and 0xFF

  /** A PES timestamp: 3 bits, 15 and 15, each group followed by a marker bit. */
  private fun timestamp(buffer: ByteBuffer, at: Int): Long =
    ((byte(buffer, at) shr 1 and 0x7) shl 30) or
      (byte(buffer, at + 1) shl 22) or
      ((byte(buffer, at + 2) shr 1) shl 15) or
      (byte(buffer, at + 3) shl 7) or
      (byte(buffer, at + 4) shr 1)

  /** A PCR's 33-bit base: the field's first 33 bits. */
  private fun base(buffer: ByteBuffer, at: Int): Long =
    (byte(buffer, at) shl 25) or (byte(buffer, at + 1) shl 17) or (byte(buffer, at + 2) shl 9) or (byte(buffer, at + 3) shl 1) or
      (byte(buffer, at + 4) shr 7)

  /**
   * A PCR of [base]'s low 33 bits, its 6 reserved bits set and extension 0, written over the 6 bytes at [at] without moving
   * the buffer. The low 33 bits are the 90 kHz clock's wrap: a base under 0 is written as 2^33 plus it, one past 2^33 as
   * it less 2^33.
   */
  private fun write(buffer: ByteBuffer, at: Int, base: Long) {
    buffer.put(at, (base shr 25).toByte())
    buffer.put(at + 1, (base shr 17).toByte())
    buffer.put(at + 2, (base shr 9).toByte())
    buffer.put(at + 3, (base shr 1).toByte())
    buffer.put(at + 4, ((base and 1).toInt() shl 7 or RESERVED).toByte())
    buffer.put(at + 5, 0)
  }

  /** A 33-bit difference read as signed: half the range ahead, half behind. */
  private fun signed(difference: Long): Long = if (difference >= HALF_33) difference - WRAP_33 else difference

  companion object {
    /**
     * How far each PCR runs ahead of its frame's decode time: ffmpeg's MPEG-TS muxer's `-muxdelay` default, which OBS
     * keeps, and which Cloudflare already takes from those encoders (ffmpeg 9 on a libx264 stream puts every DTS 700 ms
     * after its PCR; with no B-frames, as here, that DTS is the PTS). The lead is decoder buffering on top of SRT's own
     * delay, not a share of it, so it costs end-to-end delay one for one. The trade is 200 ms more delay than the first
     * cut's 500 ms for margin against lag spikes: a frame whose lag rises more than the lead above the steady lag still
     * arrives late on the PCR's timeline, and R-S645 lost about 4 s at a lock's start, where the pipeline's lag jumped
     * about 0.47 s on top of its steady lag, close to 500 ms. The controller's ruling (2026-12-01, after R-S645), not
     * the owner's.
     */
    const val LEAD_MS = 700L
    private const val TICKS_PER_MS = 90L
    private const val LEAD_TICKS = LEAD_MS * TICKS_PER_MS
    private const val MASK_33 = 0x1FFFFFFFFL
    private const val WRAP_33 = 0x200000000L
    private const val HALF_33 = 0x100000000L
    private const val TS_PACKET = 188
    private const val TS_HEADER = 4
    private const val SYNC: Byte = 0x47
    private const val ZERO: Byte = 0
    private const val ONE: Byte = 1
    private const val PAYLOAD_START = 0x40
    private const val HAS_ADAPTATION = 0x20
    private const val HAS_PAYLOAD = 0x10
    private const val PCR_FLAG = 0x10

    /** The adaptation field's flags byte and the PCR's 6 bytes. */
    private const val PCR_FIELD = 7
    private const val PCR_AT = 6
    private const val RESERVED = 0x7E
    private const val PES_FLAGS = 7
    private const val PES_PTS = 9
    private const val PES_DTS = 14
    private const val TIMESTAMP = 5
    private const val PTS_ONLY = 0b10
    private const val PTS_AND_DTS = 0b11
  }
}
