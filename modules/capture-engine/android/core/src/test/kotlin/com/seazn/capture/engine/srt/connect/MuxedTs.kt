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
 *   `MediaCodecEncoder.createFrame` passes `dtsInUs = null`.
 * - `Psi.write` (Psi.kt:41): the table as payload, no adaptation field, no stuffing flag.
 * Each emitted buffer is a copy of bytes [0, limit), as `TSOutputCallback.writePacket` rewinds it for the sink.
 */
internal class MuxedTs {
  private val counters = mutableMapOf<Int, Int>()

  fun pes(pid: Int, streamId: Int, size: Int, key: Boolean, pcr: Boolean = pid == VIDEO_PID): List<Muxed> =
    pes(pid, streamId, ByteArray(size) { (it % 251).toByte() }, key, pcr)

  /** The same, carrying [body] as the frame, so a test can demux the frame back (N57). */
  fun pes(pid: Int, streamId: Int, body: ByteArray, key: Boolean, pcr: Boolean = pid == VIDEO_PID): List<Muxed> {
    val flags = ((if (key) 1 shl 6 else 0) or (if (pcr) 1 shl 4 else 0)).toByte()
    val adaptation = ByteBuffer.wrap(if (pcr) byteArrayOf(7, flags, 0, 0, 0, 0, 0x7E, 0) else byteArrayOf(1, flags))
    val payloadLength = body.size + 5 + 3
    val header =
      ByteBuffer.wrap(
        byteArrayOf(0, 0, 1, streamId.toByte(), (payloadLength shr 8).toByte(), payloadLength.toByte(), 0x81.toByte(), 0x80.toByte(), 5, 0x21, 0, 1, 0, 1),
      )
    val payload = ByteBuffer.wrap(body)
    return write(pid, payload, adaptation, header, stuffingForLastPacket = true)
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
  }
}
