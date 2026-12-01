package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Shared
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.AUDIO
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.AUDIO_PID
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.PAT_PID
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.VIDEO
import com.seazn.capture.engine.srt.connect.MuxedTs.Companion.VIDEO_PID
import java.nio.ByteBuffer
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * N63: StreamPack 3.2.1 stamps each video PES's PCR with the uptime at mux (`Pes.write`, `TimeUtils.currentTime()`) while
 * its PTS is the frame's capture time, so on the wire the PTS trails the PCR (R-903R: by 10 to 863 ms). The sink rewrites
 * each PCR to the frame's DTS, or its PTS when it has none, less 700 ms, at the 90 kHz base with extension 0, before
 * libsrt reads the bytes. The packets are [MuxedTs]'s, a port of 3.2.1's `TS.write`, with the clocks 3.2.1 writes. Every
 * expected value here is worked by hand from the inputs (90 kHz = µs × 9 / 100), never by the rewriter.
 */
class TsPcrRewriterTest {
  private val lines = mutableListOf<RecordEntry>()
  private val pcr = TsPcrRewriter { lines += it }
  private val ts = MuxedTs()

  private fun video(wallUs: Long, ptsUs: Long, size: Int = 6_000, key: Boolean = true, dtsUs: Long? = null) =
    ts.pes(VIDEO_PID, VIDEO, size, key, pcrUs = wallUs, ptsUs = ptsUs, dtsUs = dtsUs)

  private fun copies(frame: List<Muxed>) = frame.map { it.buffer.array().copyOf(it.buffer.limit()) }

  private fun rewrite(frame: List<Muxed>): List<Muxed> = frame.onEach { pcr.rewrite(it.buffer) }

  /** The PCR of the TS packet at [at], as ISO/IEC 13818-1 lays it out: a 33-bit base, 6 reserved bits, a 9-bit extension. */
  private fun pcrOf(buffer: ByteBuffer, at: Int = 0): Pair<Long, Int> {
    val f = (0 until 6).map { buffer.get(at + 6 + it).toLong() and 0xFF }
    val base = (f[0] shl 25) or (f[1] shl 17) or (f[2] shl 9) or (f[3] shl 1) or (f[4] shr 7)
    return base to (((f[4] and 1) shl 8) or f[5]).toInt()
  }

  private fun pcrBytes(buffer: ByteBuffer, at: Int = 0) = ByteArray(6) { buffer.get(at + 6 + it) }

  private fun bytes(vararg values: Int) = ByteArray(values.size) { values[it].toByte() }

  private fun said() = lines.map { it.kind to it.fields }

  @Test
  fun `a video frame's PCR becomes its PTS less 700 ms, extension 0, and no other byte of the frame moves`() {
    val frame = video(wallUs = 10_700_011, ptsUs = 10_000_000) // PCR base 963,000 ext 297; PTS 900,000
    assertEquals(963_000L to 297, pcrOf(frame.first().buffer), "the fixture writes 3.2.1's wall-clock PCR")
    assertTrue(frame.size >= 2, "6,000 bytes is several SRT packets: ${frame.size}")
    val before = copies(frame)
    rewrite(frame)
    assertContentEquals(bytes(0x00, 0x06, 0x62, 0xC4, 0x7E, 0x00), pcrBytes(frame.first().buffer), "base 837,000: 900,000 less 63,000")
    val after = copies(frame)
    for (i in before.indices) {
      for (j in before[i].indices) {
        if (i == 0 && j in 6..11) continue
        assertEquals(before[i][j], after[i][j], "SRT packet $i byte $j")
      }
    }
  }

  @Test
  fun `with a DTS, the PCR is the DTS less 700 ms, never the PTS`() {
    val frame = rewrite(video(wallUs = 20_300_000, ptsUs = 20_100_000, dtsUs = 20_000_000)) // DTS 1,800,000
    assertEquals(1_737_000L to 0, pcrOf(frame.first().buffer))
    assertContentEquals(bytes(0x00, 0x0D, 0x40, 0x94, 0x7E, 0x00), pcrBytes(frame.first().buffer))
  }

  @Test
  fun `audio, tables and a frame's later packets pass byte for byte`() {
    val audio = ts.pes(AUDIO_PID, AUDIO, 300, key = true, ptsUs = 10_000_000)
    val pat = ts.psi(PAT_PID)
    val pmt = ts.psi(0x1000, byteArrayOf(0x02, 0xB0.toByte(), 0x17, 0x00, 0x01, 0xC1.toByte(), 0, 0, 0xE1.toByte(), 0, 0xF0.toByte(), 0))
    val frame = video(wallUs = 11_000_000, ptsUs = 10_500_000, size = 20_000, key = false)
    assertTrue(frame.size >= 15, "20,000 bytes is 15 or more SRT packets: ${frame.size}")
    val untouched = audio + pat + pmt + frame.drop(1)
    val before = copies(untouched)
    rewrite(untouched)
    assertEquals(before.map { it.toList() }, copies(untouched).map { it.toList() })
  }

  @Test
  fun `a DTS near the top of 33 bits gives a PCR below it, and the lead is read across the wrap`() {
    pcr.connected()
    // PTS 95,443,717,600 µs = 8,589,934,584 = 2^33 - 8; the PCR 200 ms on, 18,000 ticks later, has wrapped to 17,992
    val frame = rewrite(video(wallUs = 95_443_917_600, ptsUs = 95_443_717_600))
    assertEquals(8_589_871_584L to 0, pcrOf(frame.first().buffer), "2^33 - 8 - 63,000")
    assertContentEquals(bytes(0xFF, 0xFF, 0x84, 0xF0, 0x7E, 0x00), pcrBytes(frame.first().buffer))
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 1, "ms" to 200L, "failed" to 0)), said(), "200 ms behind, never 2^33 ticks")
  }

  @Test
  fun `a DTS under 700 ms wraps the PCR to the top of 33 bits, never below 0`() {
    val frame = rewrite(video(wallUs = 400_000, ptsUs = 100_000)) // PTS 9,000
    assertEquals(8_589_880_592L to 0, pcrOf(frame.first().buffer), "2^33 + 9,000 - 63,000")
    assertContentEquals(bytes(0xFF, 0xFF, 0x96, 0x88, 0x7E, 0x00), pcrBytes(frame.first().buffer))
  }

  @Test
  fun `a PCR with no PES timestamp beside it moves by the last offset, is counted, and the PCR stays monotonic`() {
    pcr.connected()
    val first = rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000)) // 963,000 -> 837,000: offset -126,000
    val bare = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer // PCR 965,970; its PTS would give 873,000
    bare.put(1, (bare.get(1).toInt() and 0xBF).toByte()) // no payload_unit_start: no PES starts here
    pcr.rewrite(bare)
    val third = rewrite(video(wallUs = 10_766_000, ptsUs = 10_066_000)) // PTS 905,940
    val clocks = listOf(pcrOf(first.first().buffer).first, pcrOf(bare).first, pcrOf(third.first().buffer).first)
    assertEquals(listOf(837_000L, 839_970L, 842_940L), clocks, "965,970 less 126,000 between the two rewrites")
    assertContentEquals(bytes(0x00, 0x06, 0x68, 0x91, 0x7E, 0x00), pcrBytes(bare))
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 2, "ms" to 700L, "failed" to 1)), said())
  }

  @Test
  fun `a PES start with no timestamp, or no start code, is the fallback too`() {
    pcr.rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer) // offset -126,000
    val noTimestamp = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer
    noTimestamp.put(4 + 8 + 7, 0x00) // PTS_DTS_flags 00
    val noStartCode = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer
    noStartCode.put(4 + 8 + 2, 0x02)
    val forbidden = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer
    forbidden.put(4 + 8 + 7, 0x40) // PTS_DTS_flags 01, which ISO/IEC 13818-1 forbids
    for (bare in listOf(noTimestamp, noStartCode, forbidden)) {
      pcr.rewrite(bare)
      assertEquals(839_970L to 0, pcrOf(bare), "965,970 less 126,000")
    }
  }

  @Test
  fun `a fallback before any rewrite has no offset to take, so its PCR passes as it came, counted`() {
    pcr.connected()
    val bare = video(wallUs = 10_733_011, ptsUs = 10_400_000).first().buffer
    bare.put(1, (bare.get(1).toInt() and 0xBF).toByte())
    val before = bare.array().copyOf()
    pcr.rewrite(bare)
    assertContentEquals(before, bare.array())
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 0, "ms" to null, "failed" to 1)), said())
  }

  @Test
  fun `the offset outlives a reconnect, so a new connection's first fallback still keeps the lead, and the counts do not`() {
    pcr.connected()
    rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000)) // offset -126,000
    pcr.rewrite(video(wallUs = 10_710_000, ptsUs = 10_400_000).first().buffer.apply { put(1, (get(1).toInt() and 0xBF).toByte()) })
    pcr.connected()
    val bare = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer
    bare.put(1, (bare.get(1).toInt() and 0xBF).toByte())
    pcr.rewrite(bare)
    assertEquals(839_970L to 0, pcrOf(bare))
    pcr.closed()
    assertEquals(
      listOf("ts-pcr" to listOf("count" to 1, "ms" to 700L, "failed" to 1), "ts-pcr" to listOf("count" to 0, "ms" to null, "failed" to 1)),
      said(),
      "the second connection counts from none",
    )
  }

  /** One 188-byte packet: a video PCR of 965,970 whose adaptation field is [length] long, and a PES start after it. */
  private fun widened(length: Int, timestamps: Int): ByteBuffer {
    val packet = ByteBuffer.wrap(video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer.array().copyOf(188))
    val pes = 4 + 1 + length
    packet.put(4, length.toByte())
    for (i in 0 until 188 - pes) packet.put(pes + i, 0x55)
    packet.put(pes, 0).put(pes + 1, 0).put(pes + 2, 1).put(pes + 7, timestamps.toByte())
    return packet
  }

  /** The 5 timestamp bytes 3.2.1 writes for [us], with [prefix]'s four bits. */
  private fun stamp(us: Long, prefix: Int): ByteArray {
    val header = video(wallUs = 0, ptsUs = us).first().buffer
    return ByteArray(5) { header.get(21 + it) }.also { it[0] = ((it[0].toInt() and 0x0F) or (prefix shl 4)).toByte() }
  }

  @Test
  fun `a timestamp that does not fit the packet after its adaptation field is the fallback, never read past it`() {
    pcr.rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer) // offset -126,000
    val pts = widened(length = 170, timestamps = 0x80) // the PES at 175: its PTS would end at 189
    pcr.rewrite(pts)
    assertEquals(839_970L to 0, pcrOf(pts), "965,970 less 126,000")
    val dts = widened(length = 165, timestamps = 0xC0) // the PES at 170: its PTS ends at 184, its DTS would at 189
    pcr.rewrite(dts)
    assertEquals(839_970L to 0, pcrOf(dts))
  }

  @Test
  fun `a timestamp that ends on the packet's last byte is read`() {
    pcr.rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer) // offset -126,000
    val pts = widened(length = 169, timestamps = 0x80) // the PES at 174: its PTS is bytes 183 to 187
    stamp(10_066_000, 0b0010).forEachIndexed { i, b -> pts.put(183 + i, b) } // 905,940
    pcr.rewrite(pts)
    assertEquals(842_940L to 0, pcrOf(pts), "905,940 less 63,000")
    val dts = widened(length = 164, timestamps = 0xC0) // the PES at 169: its DTS is bytes 183 to 187
    stamp(10_100_000, 0b0001).forEachIndexed { i, b -> dts.put(183 + i, b) } // 909,000
    pcr.rewrite(dts)
    assertEquals(846_000L to 0, pcrOf(dts), "909,000 less 63,000; the fallback would give 842,940")
  }

  @Test
  fun `a packet with only an adaptation field starts no PES, whatever follows it`() {
    pcr.rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer) // offset -126,000
    val packet = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer
    packet.put(3, (packet.get(3).toInt() and 0xCF or 0x20).toByte()) // adaptation field only: the PES header after it is not payload
    pcr.rewrite(packet)
    assertEquals(839_970L to 0, pcrOf(packet))
  }

  @Test
  fun `the PCR stays monotonic across a connection while the wall clock's lead swings from 10 to 863 ms`() {
    pcr.connected()
    val leadsMs = listOf(106L, 10L, 480L, 863L, 120L, 710L, 95L, 220L)
    val clocks =
      (0 until 240).map { i ->
        val ptsUs = 60_000_000L + i * 33_333L
        val frame = rewrite(video(wallUs = ptsUs + leadsMs[i % leadsMs.size] * 1_000, ptsUs = ptsUs, size = 2_000, key = i % 60 == 0))
        assertEquals(ptsUs * 9 / 100 - 63_000, pcrOf(frame.first().buffer).first, "frame $i: its PTS less 700 ms")
        pcrOf(frame.first().buffer).first
      }
    assertEquals(clocks.sorted(), clocks, "never backwards")
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 240, "ms" to 863L, "failed" to 0)), said())
  }

  @Test
  fun `3_2_1's packetisation puts a PTS beside every PCR it keeps, and a frame that fits one TS packet keeps none`() {
    pcr.connected()
    for (size in 1..400) for (key in listOf(true, false)) rewrite(video(wallUs = 1_000_000, ptsUs = 500_000, size = size, key = key))
    val tiny = video(wallUs = 1_000_000, ptsUs = 500_000, size = 161, key = false).first().buffer
    val least = video(wallUs = 1_000_000, ptsUs = 500_000, size = 162, key = false).first().buffer
    assertEquals(0, tiny.get(4).toInt(), "161 bytes: 3.2.1's stuffing writes an empty adaptation field over the PCR (N57)")
    assertEquals(listOf<Byte>(7, 0x10), listOf(least.get(4), least.get(5)), "162 bytes fill the first TS packet and keep it")
    pcr.closed()
    // 162 to 400 bytes, key and not: 239 x 2 frames keep a PCR; the 161 x 2 smaller ones lose it to the stuffing
    assertEquals(listOf("ts-pcr" to listOf("count" to 478, "ms" to 500L, "failed" to 0)), said())
  }

  @Test
  fun `a real 3_2_1 packet from R-903R - the fixture writes its headers byte for byte, and its PCR takes the lead`() {
    // The tap's packet 39: a delta frame's first TS packet, PID 32, CC 5, PES length 696 (no credentials: headers only).
    val real = bytes(0x47, 0x40, 0x20, 0x35, 0x07, 0x10, 0xFE, 0xC2, 0x3A, 0x44, 0xFE, 0x1B, 0x00, 0x00, 0x01, 0xE0, 0x02, 0xB8, 0x81, 0x80, 0x05, 0x2F, 0xF6, 0x11, 0x6E, 0xF7)
    // PCR base 8,548,283,529 ext 27 from uptime 94,980,928,101 µs; PTS 8,548,267,899 from 94,980,754,434 µs
    val muxed = ts.pes(32, VIDEO, 688, key = false, pcr = true, pcrUs = 94_980_928_101, ptsUs = 94_980_754_434).first().buffer
    assertContentEquals(real.copyOfRange(4, 26), ByteArray(22) { muxed.get(4 + it) }, "adaptation field, PCR and PES header")
    pcr.rewrite(muxed)
    assertContentEquals(bytes(0xFE, 0xC1, 0xA0, 0xB1, 0xFE, 0x00), pcrBytes(muxed), "8,548,267,899 less 63,000: 8,548,204,899")
  }

  @Test
  fun `only whole TS packets from the buffer's position are read, and the buffer never moves`() {
    val first = video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.array().copyOf(188)
    val two = ByteBuffer.wrap(first + video(wallUs = 11_000_000, ptsUs = 10_400_000).first().buffer.array().copyOf(188))
    two.position(188)
    pcr.rewrite(two)
    assertEquals(188, two.position())
    assertEquals(376, two.limit())
    assertEquals(963_000L to 0, pcrOf(two), "the packet before the position is not the sink's to send")
    assertEquals(873_000L to 0, pcrOf(two, at = 188), "the packet at the position: 936,000 less 63,000")
    val cut = ByteBuffer.wrap(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.array().copyOf(187))
    pcr.rewrite(cut)
    assertEquals(963_000L to 0, pcrOf(cut), "a packet cut short is left as it came")
    val skewed = ByteBuffer.wrap(ByteArray(1) + video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.array().copyOf(188))
    skewed.position(1)
    pcr.rewrite(skewed)
    assertEquals(837_000L to 0, pcrOf(skewed, at = 1), "a position off 188's grid still reads its packet")
  }

  @Test
  fun `no sync byte, no adaptation field, a field too short for a PCR, or no PCR flag - the packet passes as it came`() {
    pcr.rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer) // an offset, so a PCR misread would move
    val noSync = video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.apply { put(0, 0x00) }
    val noField = video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.apply { put(3, (get(3).toInt() and 0xDF).toByte()) }
    val short = video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.apply { put(4, 6) }
    val noFlag = video(wallUs = 10_700_000, ptsUs = 10_000_000).first().buffer.apply { put(5, 0x40) }
    for ((what, buffer) in listOf("no sync" to noSync, "no adaptation field" to noField, "length 6" to short, "no PCR flag" to noFlag)) {
      val before = buffer.array().copyOf()
      pcr.rewrite(buffer)
      assertContentEquals(before, buffer.array(), what)
    }
  }

  @Test
  fun `one ts-pcr line per connection, at its close - nothing for a connection with no PCR, nor twice`() {
    pcr.connected()
    rewrite(video(wallUs = 10_100_000, ptsUs = 10_000_000))
    rewrite(video(wallUs = 10_480_000, ptsUs = 10_033_000, key = false)) // 447 ms behind
    assertEquals(emptyList(), lines, "nothing until the connection ends")
    pcr.connected() // a reconnect with no close between
    rewrite(ts.pes(AUDIO_PID, AUDIO, 300, key = true))
    pcr.closed()
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 2, "ms" to 447L, "failed" to 0)), said(), "the second connection carried no PCR")
  }

  @Test
  fun `a connection's line is said once - a PCR after its close, and a second close, say nothing more`() {
    pcr.connected()
    rewrite(video(wallUs = 10_100_000, ptsUs = 10_000_000))
    pcr.closed()
    rewrite(video(wallUs = 10_200_000, ptsUs = 10_033_000))
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 1, "ms" to 100L, "failed" to 0)), said())
  }

  @Test
  fun `an original PCR is read to its last bit, so the fallback's offset is exact`() {
    rewrite(video(wallUs = 10_700_012, ptsUs = 10_000_000)) // PCR 963,001, odd: 837,000 less it is -126,001
    val bare = video(wallUs = 10_733_000, ptsUs = 10_400_000).first().buffer // PCR 965,970
    bare.put(1, (bare.get(1).toInt() and 0xBF).toByte())
    pcr.rewrite(bare)
    assertEquals(839_969L to 0, pcrOf(bare), "965,970 less 126,001")
  }

  @Test
  fun `a PCR with no connection held is rewritten but never said`() {
    val frame = rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000))
    assertEquals(837_000L to 0, pcrOf(frame.first().buffer))
    pcr.closed()
    pcr.connected()
    pcr.closed()
    assertEquals(emptyList(), lines)
  }

  @Test
  fun `a PTS ahead of the wall clock reads as a negative lead`() {
    pcr.connected()
    rewrite(video(wallUs = 10_000_000, ptsUs = 10_090_000))
    pcr.closed()
    assertEquals(listOf("ts-pcr" to listOf("count" to 1, "ms" to -90L, "failed" to 0)), said())
  }

  @Test
  fun `the kind is in the allow-list, and every key is the contract's`() {
    pcr.connected()
    rewrite(video(wallUs = 10_700_000, ptsUs = 10_000_000))
    pcr.closed()
    val list = Shared.read("scrub/allow-list.json")
    assertTrue(list.getJSONObject("kinds").has("ts-pcr"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val known = plain + list.getJSONObject("scalars").keySet()
    assertEquals(emptyList(), lines.single().fields.map { it.first }.filter { it !in known })
  }
}
