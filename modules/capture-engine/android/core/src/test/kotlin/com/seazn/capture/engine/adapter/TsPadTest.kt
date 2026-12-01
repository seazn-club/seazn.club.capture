package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.srt.connect.MuxedTs
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N57 (R-NDKT's VOD stopped on the slate: a 1280×720 still at 30 fps makes P-frames of a few dozen bytes). StreamPack
 * 3.2.1's `TS.write` stuffs a PES's last TS packet from byte 4 (TS.kt:103–123). On a PES's only packet that overwrites
 * the adaptation field and the PES header it has just written, so a frame whose PES payload fits one TS packet loses
 * its `00 00 01` start and its PTS, and a receiver skips it. [MuxedTs] is 3.2.1's writer ported line for line (the aar's
 * classes are Java 18, which core's JDK 17 cannot load; the scratch proof ran the real bytecode, results doc).
 *
 * Each expectation is worked from ISO/IEC 13818-1 and the 3.2.1 header sizes by hand, never from [TsPad]: a TS packet
 * is 188 bytes, its header 4; the PES header 3.2.1 writes is 14 (start code and id 4, length 2, flags 2, header length
 * 1, PTS 5); the adaptation field is 8 on the PCR stream (video: length, flags, 6 PCR bytes) and 2 on audio. So one
 * packet holds 162 payload bytes of video and 168 of audio, and a payload under that is mangled. AAC goes in as ADTS
 * (7 bytes, `protection_absent`), so a raw AAC frame under 161 bytes is mangled.
 *
 * The demuxer, the NAL splitter and the AAC element reader here are this test's own, from the specs.
 */
class TsPadTest {
  // ---- B1: the corruption, on 3.2.1's writer ----

  @Test
  fun `B1 a video frame under one packet's 162 bytes loses its PES start, and one of 162 comes out whole`() {
    for (size in listOf(20, 60, 161)) {
      val frame = slice(size)
      assertEquals(emptyList(), video(frame), "a $size-byte P-frame: its unit has no 00 00 01, so it is skipped")
    }
    for (size in listOf(162, 163, 400)) {
      val frame = slice(size)
      assertEquals(listOf(frame.toList()), video(frame).map { it.toList() }, "a $size-byte P-frame comes out as it went in")
    }
  }

  @Test
  fun `B1 an audio frame whose ADTS payload is under 168 bytes is lost, and one of 168 comes out whole`() {
    for (raw in listOf(6, 20, 160)) assertEquals(emptyList(), audio(adts(aacBytes(raw))), "a $raw-byte AAC frame")
    for (raw in listOf(161, 300)) assertEquals(listOf(adts(aacBytes(raw)).toList()), audio(adts(aacBytes(raw))).map { it.toList() })
  }

  @Test
  fun `B1 the mangled packet keeps the frame's bytes but neither the PES header nor its PTS, and ends in 0xFF`() {
    val frame = slice(40)
    val packet = bytes(MuxedTs().pes(MuxedTs.VIDEO_PID, MuxedTs.VIDEO, frame, key = false))
    assertEquals(188, packet.size, "one TS packet")
    val payloadAt = 4 + 1 + (packet[4].toInt() and 0xFF)
    // 188 - 4 header - 8 adaptation - 14 PES header = 162 room; 40 bytes leave 122, written as an adaptation field
    // from byte 4 (1 + 121), so the frame lands at 126 and the 22 header bytes it displaced end the packet as 0xFF.
    assertEquals(126, payloadAt)
    assertContentEquals(frame, packet.copyOfRange(126, 166))
    assertTrue(packet.copyOfRange(166, 188).all { it == 0xFF.toByte() })
    assertEquals(-1, packet.indexOfSequence(byteArrayOf(0, 0, 1, MuxedTs.VIDEO.toByte())), "no PES start anywhere")
  }

  // ---- B2: the pad ----

  @Test
  fun `every P-frame from 6 to 168 bytes comes out of 3,2,1's writer whole once padded, the slice first and untouched`() {
    for (size in 6..168) {
      val frame = slice(size)
      val padded = assertPadded(TsPad.h264(ByteBuffer.wrap(frame), key = false), "size $size")
      val units = video(padded)
      assertEquals(1, units.size, "size $size: one PES")
      assertContentEquals(padded, units.single())
      val nals = nals(padded)
      assertContentEquals(frame.copyOfRange(4, frame.size), nals.first(), "the slice NAL is first and as it was")
      assertEquals(2, nals.size)
      assertFiller(nals.last())
      assertTrue(padded.size >= 169, "size $size: spans two packets on either PID (162 + 7 of slack)")
    }
  }

  @Test
  fun `the pad brings a frame to 169 bytes, or adds the six-byte filler NAL when less is missing`() {
    assertEquals(169, TsPad.h264(ByteBuffer.wrap(slice(20)), key = false)!!.remaining())
    assertEquals(169, TsPad.h264(ByteBuffer.wrap(slice(163)), key = false)!!.remaining())
    // 00 00 00 01, the NAL header and the trailing bits are the smallest filler NAL: 6 bytes.
    assertEquals(166 + 6, TsPad.h264(ByteBuffer.wrap(slice(166)), key = false)!!.remaining())
    assertEquals(168 + 6, TsPad.h264(ByteBuffer.wrap(slice(168)), key = false)!!.remaining())
  }

  @Test
  fun `a keyframe, a frame of 169 bytes or more, an empty frame, AVCC bytes and a frame with no slice are left alone`() {
    assertNull(TsPad.h264(ByteBuffer.wrap(slice(20, type = 5)), key = true), "a keyframe: its SPS and PPS go first, TsMuxer's")
    assertNull(TsPad.h264(ByteBuffer.wrap(slice(20)), key = true), "whatever its NAL type, the key flag rules")
    assertNull(TsPad.h264(ByteBuffer.wrap(slice(169)), key = false))
    assertNull(TsPad.h264(ByteBuffer.wrap(slice(400)), key = false))
    assertNull(TsPad.h264(ByteBuffer.allocate(0), key = false))
    val avcc = byteArrayOf(0, 0, 0, 16, 0x41) + ByteArray(15) { 0x5A }
    assertNull(TsPad.h264(ByteBuffer.wrap(avcc), key = false), "no start code: not Annex-B, never guessed at")
    val late = byteArrayOf(0x41, 0x5A, 0x5A) + slice(20)
    assertNull(TsPad.h264(ByteBuffer.wrap(late), key = false), "bytes before the first start code: not as MediaCodec writes it")
    val seiOnly = byteArrayOf(0, 0, 0, 1, 0x06) + ByteArray(15) { 0x5A }
    assertNull(TsPad.h264(ByteBuffer.wrap(seiOnly), key = false), "a filler NAL must follow a slice (H.264 7.4.1.2.3)")
  }

  @Test
  fun `a frame with a three-byte start code, any slice type, an SEI before its slice, or trailing zeros is padded after its last byte`() {
    val three = byteArrayOf(0, 0, 1, 0x41) + ByteArray(30) { 0x6B }
    val padded3 = assertPadded(TsPad.h264(ByteBuffer.wrap(three), key = false), "three-byte start code")
    assertContentEquals(three, padded3.copyOfRange(0, three.size))
    val idr = slice(30, type = 5)
    assertEquals(listOf(5, 12), nals(assertPadded(TsPad.h264(ByteBuffer.wrap(idr), key = false), "an IDR slice not flagged key")).map { it[0].toInt() and 0x1F })
    val partition = slice(30, type = 2)
    assertEquals(listOf(2, 12), nals(assertPadded(TsPad.h264(ByteBuffer.wrap(partition), key = false), "slice data partition A")).map { it[0].toInt() and 0x1F })
    val sei = byteArrayOf(0, 0, 0, 1, 0x06, 0x05, 0x01, 0x7F, 0x80.toByte()) + slice(30)
    val paddedSei = assertPadded(TsPad.h264(ByteBuffer.wrap(sei), key = false), "SEI then slice")
    assertContentEquals(sei, paddedSei.copyOfRange(0, sei.size))
    assertEquals(listOf(6, 1, 12), nals(paddedSei).map { it[0].toInt() and 0x1F })
    val zeros = slice(30) + byteArrayOf(0, 0)
    val paddedZeros = assertPadded(TsPad.h264(ByteBuffer.wrap(zeros), key = false), "trailing zeros")
    assertEquals(listOf(1, 12), nals(paddedZeros).map { it[0].toInt() and 0x1F })
  }

  @Test
  fun `the input buffer is only read, from its position, and called twice gives the same pad`() {
    val frame = slice(30)
    val held = ByteBuffer.allocate(50)
    held.position(7)
    held.put(frame)
    held.position(7)
    held.limit(37)
    val first = assertPadded(TsPad.h264(held, key = false), "offset buffer")
    assertEquals(7, held.position())
    assertEquals(37, held.limit())
    assertContentEquals(frame, first.copyOfRange(0, 30))
    assertContentEquals(first, assertPadded(TsPad.h264(held, key = false), "second call"))
  }

  @Test
  fun `every AAC frame from 1 to 168 bytes comes out of 3,2,1's writer whole once padded, the frame's bits intact`() {
    for (size in 1..168) {
      val raw = aacBytes(size)
      val padded = assertPadded(TsPad.aac(ByteBuffer.wrap(raw)), "size $size")
      assertEquals(listOf(adts(padded).toList()), audio(adts(padded)).map { it.toList() }, "size $size")
      val rest = fillsThenRest(padded)
      assertContentEquals(raw, rest, "size $size: after the fill elements, byte-aligned, the frame as the encoder made it")
      assertTrue(padded.size >= 169)
    }
  }

  @Test
  fun `an AAC pad is the fill elements' 22 bytes at least, and none for 169 bytes or more or an empty frame`() {
    assertEquals(169, TsPad.aac(ByteBuffer.wrap(aacBytes(10)))!!.remaining())
    assertEquals(147 + 22, TsPad.aac(ByteBuffer.wrap(aacBytes(147)))!!.remaining())
    assertEquals(150 + 22, TsPad.aac(ByteBuffer.wrap(aacBytes(150)))!!.remaining(), "seven empty fills and one of 14 bytes")
    assertNull(TsPad.aac(ByteBuffer.wrap(aacBytes(169))))
    assertNull(TsPad.aac(ByteBuffer.allocate(0)), "an empty frame has no element to keep: a fill alone ends no block")
  }

  // ---- helpers: this test's own, from the specs ----

  private fun assertPadded(buffer: ByteBuffer?, what: String): ByteArray {
    val padded = buffer ?: error("$what: not padded")
    val out = ByteArray(padded.remaining())
    padded.duplicate().get(out)
    return out
  }

  /** An Annex-B access unit of [size] bytes: a 4-byte start code, a NAL of [type] (non-IDR slice), then bytes with no zero. */
  private fun slice(size: Int, type: Int = 1): ByteArray = byteArrayOf(0, 0, 0, 1, (0x40 or type).toByte()) + ByteArray(size - 5) { (0x11 + it % 200).toByte() }

  private fun aacBytes(size: Int): ByteArray = ByteArray(size) { (0x21 + it * 7 % 223).toByte() }

  /** ISO/IEC 13818-7 ADTS, as 3.2.1's `ADTS` writes it for AAC LC 48 kHz stereo: 7 bytes, no CRC. */
  private fun adts(raw: ByteArray): ByteArray {
    val length = raw.size + 7
    val header =
      byteArrayOf(
        0xFF.toByte(), 0xF1.toByte(), (1 shl 6 or (3 shl 2)).toByte(), (2 shl 6 or (length shr 11)).toByte(),
        (length shr 3).toByte(), (length and 7 shl 5 or 0x1F).toByte(), 0xFC.toByte(),
      )
    return header + raw
  }

  private fun video(frame: ByteArray) = demux(bytes(MuxedTs().pes(MuxedTs.VIDEO_PID, MuxedTs.VIDEO, frame, key = false)), MuxedTs.VIDEO_PID)

  private fun audio(frame: ByteArray) = demux(bytes(MuxedTs().pes(MuxedTs.AUDIO_PID, MuxedTs.AUDIO, frame, key = true)), MuxedTs.AUDIO_PID)

  private fun bytes(muxed: List<com.seazn.capture.engine.srt.connect.Muxed>): ByteArray {
    val out = ByteArrayOutputStream()
    muxed.forEach { out.write(it.buffer.array(), 0, it.buffer.limit()) }
    return out.toByteArray()
  }

  /**
   * ISO/IEC 13818-1 as a receiver reads it: a unit starts at payload_unit_start, its payload after the adaptation field
   * (control bits 0b1x: a length byte, then that many); a unit that does not open `00 00 01` is skipped. Each unit is
   * returned as its PES payload, cut at PES_packet_length.
   */
  private fun demux(ts: ByteArray, pid: Int): List<ByteArray> {
    assertEquals(0, ts.size % 188)
    val units = mutableListOf<ByteArrayOutputStream>()
    var current: ByteArrayOutputStream? = null
    for (at in ts.indices step 188) {
      assertEquals(0x47.toByte(), ts[at])
      if ((ts[at + 1].toInt() and 0x1F shl 8 or (ts[at + 2].toInt() and 0xFF)) != pid) continue
      val control = ts[at + 3].toInt() shr 4 and 3
      var payload = at + 4
      if (control and 2 != 0) payload += 1 + (ts[at + 4].toInt() and 0xFF)
      if (control and 1 == 0 || payload >= at + 188) continue
      if (ts[at + 1].toInt() and 0x40 != 0) current = ByteArrayOutputStream().also { units += it }
      current?.write(ts, payload, at + 188 - payload)
    }
    return units.mapNotNull { unit ->
      val pes = unit.toByteArray()
      if (pes.size < 9 || pes[0] != 0.toByte() || pes[1] != 0.toByte() || pes[2] != 1.toByte()) return@mapNotNull null
      val length = (pes[4].toInt() and 0xFF shl 8) or (pes[5].toInt() and 0xFF)
      val start = 9 + (pes[8].toInt() and 0xFF)
      pes.copyOfRange(start, 6 + length)
    }
  }

  /** The NAL units of an Annex-B unit, each from its header byte, start codes and the zeros before them dropped. */
  private fun nals(au: ByteArray): List<ByteArray> {
    val starts = mutableListOf<Int>()
    var i = 0
    while (i + 2 < au.size) {
      if (au[i] == 0.toByte() && au[i + 1] == 0.toByte() && au[i + 2] == 1.toByte()) {
        starts += i + 3
        i += 3
      } else {
        i++
      }
    }
    return starts.mapIndexed { n, from ->
      var to = if (n + 1 < starts.size) starts[n + 1] - 3 else au.size
      while (n + 1 < starts.size && to > from && au[to - 1] == 0.toByte()) to--
      au.copyOfRange(from, to)
    }
  }

  /** H.264 7.3.2.7: a filler-data NAL is header 0x0C (forbidden 0, nal_ref_idc 0, type 12), 0xFF bytes, then 0x80. */
  private fun assertFiller(nal: ByteArray) {
    assertEquals(0x0C.toByte(), nal.first())
    assertEquals(0x80.toByte(), nal.last())
    assertTrue(nal.copyOfRange(1, nal.size - 1).all { it == 0xFF.toByte() })
  }

  /**
   * ISO/IEC 14496-3 4.4.2.1 raw_data_block, read up to its first element that is not a fill: each element's 3-bit id;
   * ID_FIL (6) is a 4-bit count, 15 escaping to 14 + an 8-bit count, then that many bytes of extension_payload, here
   * EXT_FIL (0000) and its other_bits, as TsPad writes them: 4 zero bits, then 0xA5 bytes. The rest must start on a byte,
   * and is returned.
   */
  private fun fillsThenRest(block: ByteArray): ByteArray {
    var bit = 0
    fun read(n: Int): Int {
      var v = 0
      repeat(n) {
        v = v shl 1 or (block[bit / 8].toInt() shr (7 - bit % 8) and 1)
        bit++
      }
      return v
    }
    var fills = 0
    while (bit % 8 != 0 || bit / 8 < block.size && block[bit / 8].toInt() and 0xE0 == 0xC0) {
      assertEquals(6, read(3), "a fill element")
      var count = read(4)
      if (count == 15) count += read(8) - 1
      if (count > 0) {
        assertEquals(0, read(4), "EXT_FIL")
        assertEquals(0, read(4), "other_bits, the first 4")
        repeat(count - 1) { assertEquals(0xA5, read(8), "other_bits, a byte") }
      }
      fills++
    }
    assertTrue(fills > 0)
    return block.copyOfRange(bit / 8, block.size)
  }

  private fun ByteArray.indexOfSequence(sequence: ByteArray): Int =
    (0..size - sequence.size).firstOrNull { at -> sequence.indices.all { this[at + it] == sequence[it] } } ?: -1
}
