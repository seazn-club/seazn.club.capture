package com.seazn.capture.engine.srt.connect

import java.nio.ByteBuffer

/** One SRT packet as StreamPack 3.2.1's `TS.write` hands it on: `SrtPacket(buffer, packetIndicator == 0, isLast, ts)`. */
internal data class Muxed(val buffer: ByteBuffer, val isFirstPacketFrame: Boolean, val isLastPacketFrame: Boolean)

/**
 * A port of StreamPack 3.2.1's MPEG-TS packetisation, so the gate's tests meet the buffers the sink is given, never
 * hand-set flags (review of 8698db4e, C1). Ported line for line from the 3.2.1 source:
 * - `TS.write` (TS.kt:42–152): one pooled buffer of 7 TS packets (`MuxerConst.MAX_OUTPUT_PACKET_NUMBER`) per call,
 *   flushed when full or at the frame's last TS packet; payload_unit_start on the call's first TS packet only; the
 *   flag `packetIndicator == 0`, so only a frame flushed at its first TS packet (a frame of one TS packet) has it.
 *   The last packet's stuffing (`stuffingForLastPacket`) rewrites bytes 4 on, as 3.2.1 does, adaptation field included.
 * - `Pes.write` (Pes.kt:34–60): an adaptation field (`AdaptationField`: length, flags with random_access = keyframe,
 *   and on the PCR stream only the PCR flag and 6 PCR bytes; `TsMuxer` makes the first video stream `pcrPid`, so audio
 *   gets [1, flags]) and the PES header (`PesHeader`: 00 00 01 id, length, 0x81, 0x80, 5, PTS). Never a DTS: 3.2.1's
 *   `MediaCodecEncoder.createFrame` passes `dtsInUs = null`; [dtsUs] builds the header `PesHeader` writes when one is
 *   given (0xC0, 10, PTS then DTS), for N63's rule.
 * - The clocks, in microseconds as 3.2.1 takes them: the PCR is `AdaptationField.addClockReference` of [pcrUs] (3.2.1
 *   passes `TimeUtils.currentTime()`, the uptime at mux), and PTS and DTS are `PesHeader.addTimestamp`; both through
 *   `TSTimeUtils` (90 kHz base masked to 33 bits, 27 MHz extension). At 0 they are the bytes this fixture always wrote.
 * - `Psi.write` (Psi.kt:41): the table as payload, no adaptation field, no stuffing flag.
 * Each emitted buffer is a copy of bytes [0, limit), as `TSOutputCallback.writePacket` rewinds it for the sink.
 */
internal class MuxedTs {
  private val counters = mutableMapOf<Int, Int>()

  fun pes(
    pid: Int,
    streamId: Int,
    size: Int,
    key: Boolean,
    pcr: Boolean = pid == VIDEO_PID,
    pcrUs: Long = 0,
    ptsUs: Long = 0,
    dtsUs: Long? = null,
  ): List<Muxed> = pes(pid, streamId, ByteArray(size) { (it % 251).toByte() }, key, pcr, pcrUs, ptsUs, dtsUs)

  /** The same, carrying [body] as the frame, so a test can demux the frame back (N57). */
  fun pes(
    pid: Int,
    streamId: Int,
    body: ByteArray,
    key: Boolean,
    pcr: Boolean = pid == VIDEO_PID,
    pcrUs: Long = 0,
    ptsUs: Long = 0,
    dtsUs: Long? = null,
  ): List<Muxed> {
    val flags = ((if (key) 1 shl 6 else 0) or (if (pcr) 1 shl 4 else 0)).toByte()
    val adaptation = ByteBuffer.wrap(if (pcr) byteArrayOf(7, flags) + clockReference(pcrUs) else byteArrayOf(1, flags))
    val headerData = if (dtsUs == null) timestamp(ptsUs, 0b0010) else timestamp(ptsUs, 0b0011) + timestamp(dtsUs, 0b0001)
    val payloadLength = body.size + headerData.size + 3
    val timestamps = if (dtsUs == null) 0x80 else 0xC0
    val header =
      ByteBuffer.wrap(
        byteArrayOf(0, 0, 1, streamId.toByte(), (payloadLength shr 8).toByte(), payloadLength.toByte(), 0x81.toByte(), timestamps.toByte(), headerData.size.toByte()) +
          headerData,
      )
    val payload = ByteBuffer.wrap(body)
    return write(pid, payload, adaptation, header, stuffingForLastPacket = true)
  }

  /** 3.2.1's `AdaptationField.addClockReference`: base >> 1 as an int, then the base's low bit, 6 reserved ones, the extension. */
  private fun clockReference(us: Long): ByteArray {
    val base = (us * 9 / 100) and MASK_33
    val extension = us * 27 % 300
    val high = base shr 1
    val low = ((base and 1) shl 15) or (0b111111L shl 9) or (extension and 0x1FF)
    return byteArrayOf((high shr 24).toByte(), (high shr 16).toByte(), (high shr 8).toByte(), high.toByte(), (low shr 8).toByte(), low.toByte())
  }

  /** 3.2.1's `PesHeader.addTimestamp`: the four prefix bits, then the 33-bit 90 kHz value in 3, 15 and 15 bits, each with a marker. */
  private fun timestamp(us: Long, prefix: Int): ByteArray {
    val value = (us * 9 / 100) and MASK_33
    val first = ((prefix and 0xF) shl 4) or ((value shr 29) and 0xE).toInt() or 1
    val middle = ((value shr 14) and 0xFFFE) or 1
    val last = ((value shl 1) and 0xFFFE) or 1
    return byteArrayOf(first.toByte(), (middle shr 8).toByte(), middle.toByte(), (last shr 8).toByte(), last.toByte())
  }

  /** A PAT, PMT or SDT: [table] after the pointer field. */
  fun psi(pid: Int, table: ByteArray = byteArrayOf(0x00, 0xB0.toByte(), 0x0D, 0x00, 0x01, 0xC1.toByte(), 0, 0, 0, 1, 0xF0.toByte(), 0)): List<Muxed> =
    write(pid, ByteBuffer.wrap(byteArrayOf(0) + table), null, null, stuffingForLastPacket = false)

  private fun write(pid: Int, payload: ByteBuffer?, adaptationField: ByteBuffer?, specificHeader: ByteBuffer?, stuffingForLastPacket: Boolean): List<Muxed> {
    val out = mutableListOf<Muxed>()
    val payloadLimit = payload?.limit() ?: 0
    var payloadUnitStart = true
    var adaptationIndicator = adaptationField != null
    val payloadIndicator = payload != null
    var packetIndicator = 0
    val buffer = ByteBuffer.allocate(PACKET * MAX_PACKETS)
    while (payload?.hasRemaining() == true || adaptationIndicator) {
      buffer.limit(buffer.position() + PACKET)
      buffer.put(0x47)
      buffer.put(((if (payloadUnitStart) 1 shl 6 else 0) or (pid shr 8)).toByte())
      payloadUnitStart = false
      buffer.put(pid.toByte())
      val counter = counters[pid] ?: 0
      val control = when {
        adaptationIndicator && payloadIndicator -> 0b11 shl 4
        adaptationIndicator -> 0b10 shl 4
        else -> 0b01 shl 4
      }
      buffer.put((control or (counter and 0xF)).toByte())
      counters[pid] = (counter + 1) and 0xF
      if (adaptationIndicator) {
        buffer.put(adaptationField!!)
        adaptationIndicator = false
      }
      specificHeader?.let { buffer.put(it) }
      payload?.let {
        if (stuffingForLastPacket && buffer.remaining() > it.remaining()) {
          val headerSize = buffer.position() % PACKET
          val first = buffer.position() / PACKET * PACKET
          buffer.position(first + 3)
          buffer.put((buffer[first + 3].toInt() or (1 shl 5)).toByte())
          buffer.position(first + 4)
          val stuffing = PACKET - it.remaining() - headerSize - 1
          buffer.put(stuffing.toByte())
          if (stuffing >= 1) {
            buffer.put(0)
            repeat(stuffing - 1) { buffer.put(0xFF.toByte()) }
          }
        }
        it.limit(it.position() + buffer.remaining().coerceAtMost(it.remaining()))
        buffer.put(it)
        it.limit(payloadLimit)
      }
      while (buffer.hasRemaining()) buffer.put(0xFF.toByte())
      val isLast = payload?.let { !it.hasRemaining() } ?: true
      if (buffer.limit() == buffer.capacity() || isLast) {
        val copy = ByteBuffer.wrap(buffer.array().copyOfRange(0, buffer.limit()))
        out += Muxed(copy, packetIndicator == 0, isLast)
        buffer.rewind()
      }
      packetIndicator++
    }
    return out
  }

  companion object {
    const val PACKET = 188
    const val MAX_PACKETS = 7
    const val VIDEO_PID = 256
    const val AUDIO_PID = 257
    const val PAT_PID = 0
    const val VIDEO = 0xE0
    const val AUDIO = 0xC0
    private const val MASK_33 = 0x1FFFFFFFFL // TSTimeUtils.PCR_BASE_MASK
  }
}
