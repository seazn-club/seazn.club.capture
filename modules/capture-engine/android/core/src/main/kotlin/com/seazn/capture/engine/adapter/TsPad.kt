package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer

/**
 * N57: StreamPack 3.2.1's `TS.write` stuffs a PES's last TS packet from byte 4 (TS.kt:103–123), so a frame whose whole
 * PES fits one TS packet loses its adaptation field and PES header (its `00 00 01` start and its PTS) and a receiver
 * skips it. A still picture under a VBR encoder makes such P-frames (libx264's did, N57's B1), and a silent microphone
 * may make such AAC frames (ffmpeg's encoder's did; on the phone, R-QDX4 padded audio frames as well as video, most
 * likely in the slate's 18 s of digital silence rather than the quiet room around it, how many of each unread). One
 * packet holds 162 payload bytes on the video (PCR) stream and 168 on audio (188,
 * less the 4-byte header, the 8- or 2-byte adaptation field and the 14-byte PES header), so a frame of [MIN_BYTES] spans
 * two packets on either, and its last packet, never its first, takes the stuffing, which 3.2.1 writes correctly there.
 * This pads a frame under that, before the muxer, with bytes every decoder is required to ignore, and never forks
 * StreamPack:
 * - H.264 (ITU-T H.264 7.3.2.7, 7.4.1.2.3): one filler-data NAL unit (`00 00 00 01`, header `0x0C`, `0xFF` bytes,
 *   `0x80`) after the access unit's last byte, which follows its slice as the standard requires. Only a non-key frame:
 *   a keyframe's SPS and PPS are put first by `TsMuxer` and it is never small. Only Annex-B as MediaCodec writes it (a
 *   start code first) with a slice in it; anything else is left as it came.
 * - AAC (ISO/IEC 14496-3 4.4.2.1, 4.5.2.9): fill elements (`ID_FIL`) ahead of the raw_data_block's own elements:
 *   seven empty ones (7 bits each) and one escaped one (15 bits) make 8 whole bytes, then its 14 to 269 payload bytes,
 *   so the frame's own bits stay byte-aligned. The payload is an extension_payload of type `EXT_FIL` (0000), whose
 *   remaining bits are `other_bits`, any value, skipped unread; we write 4 zero bits and then 0xA5 bytes, the values
 *   `EXT_FILL_DATA` (0001) requires of its `fill_nibble` and `fill_byte`s. Kept as `EXT_FIL`, the bytes proven on 3.2.1's
 *   bytecode (N57's B1), since `EXT_FILL_DATA` adds only a value a decoder may check (review minor 5). The raw block
 *   cannot be walked to its `ID_END` without decoding it, so the fill goes first; a decoder reads fill elements wherever
 *   they stand. An empty frame is left alone.
 * Pure: no Android, so the JVM tests run it through a port of 3.2.1's writer. It returns a fresh array's buffer and never
 * calls `ByteBuffer.flip`, whose covariant return a JDK 17 build would bind and an older Android may lack.
 */
object TsPad {
  /** 168 bytes fit one audio packet (162 video); one more spans two on either stream. */
  const val MIN_BYTES = 169

  /** [frame] from its position to its limit, padded to at least [MIN_BYTES]; null to send it as it is. Never moves it. */
  fun h264(frame: ByteBuffer, key: Boolean): ByteBuffer? {
    val size = frame.remaining()
    if (key || size >= MIN_BYTES || !annexB(frame) || !hasSlice(frame)) return null // empty: no start code
    val filler = maxOf(MIN_BYTES - size, FILLER_MIN)
    val out = ByteArray(size + filler)
    frame.duplicate().get(out, 0, size)
    START_CODE.copyInto(out, size)
    out[size + START_CODE.size] = FILLER_HEADER
    out.fill(FF, size + START_CODE.size + 1, out.size - 1)
    out[out.size - 1] = TRAILING_BITS
    return ByteBuffer.wrap(out)
  }

  /** [frame], a raw AAC block from its position to its limit, padded to at least [MIN_BYTES]; null to send it as it is. */
  fun aac(frame: ByteBuffer): ByteBuffer? {
    val size = frame.remaining()
    if (size == 0 || size >= MIN_BYTES) return null
    val fill = maxOf(MIN_BYTES - size, FILL_MIN)
    val payload = fill - EMPTY_FILLS.size - 1 // the escaped fill's own count of bytes: 14 + escape
    val out = ByteArray(fill + size)
    EMPTY_FILLS.copyInto(out)
    out[EMPTY_FILLS.size] = (payload - ESCAPED).toByte()
    out[EMPTY_FILLS.size + 1] = EXT_FIL
    out.fill(FILL_BYTE, EMPTY_FILLS.size + 2, fill)
    frame.duplicate().get(out, fill, size)
    return ByteBuffer.wrap(out)
  }

  /** MediaCodec writes every access unit from a start code: `00 00 01` or `00 00 00 01`. */
  private fun annexB(frame: ByteBuffer): Boolean {
    val at = frame.position()
    val end = frame.limit()
    fun zero(i: Int) = i < end && frame.get(i) == ZERO
    fun one(i: Int) = i < end && frame.get(i) == ONE
    return zero(at) && zero(at + 1) && (one(at + 2) || zero(at + 2) && one(at + 3))
  }

  /** A coded slice among the access unit's NAL units (types 1 to 5): a filler NAL may not come before one. */
  private fun hasSlice(frame: ByteBuffer): Boolean {
    val end = frame.limit()
    var i = frame.position()
    while (i + 3 < end) {
      if (frame.get(i) == ZERO && frame.get(i + 1) == ZERO && frame.get(i + 2) == ONE) {
        if (frame.get(i + 3).toInt() and NAL_TYPE in SLICES) return true
        i += 3
      } else {
        i++
      }
    }
    return false
  }

  private const val ZERO: Byte = 0
  private const val ONE: Byte = 1
  private const val NAL_TYPE = 0x1F
  private val SLICES = 1..5
  private val START_CODE = byteArrayOf(0, 0, 0, 1)

  /** forbidden_zero_bit 0, nal_ref_idc 0, nal_unit_type 12 (filler data). */
  private const val FILLER_HEADER: Byte = 0x0C
  private const val FF: Byte = 0xFF.toByte()

  /** rbsp_trailing_bits: the stop bit and alignment zeros. */
  private const val TRAILING_BITS: Byte = 0x80.toByte()

  /** A start code, the header and the trailing bits, with no 0xFF: the smallest filler NAL. */
  private const val FILLER_MIN = 6

  /**
   * `110 0000` seven times (ID_FIL, count 0), then `110 1111` (ID_FIL, count 15: escaped): 56 bits, so the escape byte
   * that follows ends the eighth byte.
   */
  private val EMPTY_FILLS = byteArrayOf(0xC1.toByte(), 0x83.toByte(), 0x06, 0x0C, 0x18, 0x30, 0x6F)

  /** count 15 with an escape byte e is 15 + e - 1 payload bytes. */
  private const val ESCAPED = 14

  /** extension_type EXT_FIL (0000), then the first 4 of its other_bits, zero. */
  private const val EXT_FIL: Byte = 0

  /** The rest of EXT_FIL's other_bits, a byte at a time: `10100101`, EXT_FILL_DATA's fill_byte, though any would do. */
  private const val FILL_BYTE: Byte = 0xA5.toByte()

  /** The 8 header bytes and an escaped fill's smallest payload, 14. */
  private const val FILL_MIN = 22
}
