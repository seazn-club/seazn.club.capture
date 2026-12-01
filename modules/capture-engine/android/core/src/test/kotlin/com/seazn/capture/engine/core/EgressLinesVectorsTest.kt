package com.seazn.capture.engine.core

import com.seazn.capture.engine.srt.connect.MuxedTs
import com.seazn.capture.engine.srt.connect.TsPadTally
import com.seazn.capture.engine.srt.connect.TsPcrRewriter
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N62, N57 and N63: the `srt-stats`, `ts-pad` and `ts-pcr` lines as SessionRecord writes them are the shared file's,
 * character for character, each built by the code that writes it on the phone. JS validates the same file against the web's vendored
 * record contract (egressLines.contract.test.ts), so a key the contract does not list, or a null where it narrows the
 * key, reds there.
 */
class EgressLinesVectorsTest {
  private fun stats(before: LinkMeter, counters: LinkCounters, attempt: Int, nowMs: Long): RecordEntry =
    checkNotNull(SrtStats().opened(0).read(before, counters, attempt, Transport.SRT, nowMs).second)

  private fun pads(vararg steps: Pair<Long, Pair<Boolean, Int>>): RecordEntry {
    var now = 1_000L
    val lines = mutableListOf<RecordEntry>()
    val tally = TsPadTally({ lines += it }, { now })
    tally.connected()
    for ((after, pad) in steps) {
      now += after
      tally.padded(video = pad.first, added = pad.second)
    }
    tally.closed()
    return lines.single()
  }

  /** One connection's `ts-pcr`: video frames of (wall clock, PTS) in µs, then, with [bare], one PCR with no PES beside it. */
  private fun pcrs(vararg frames: Pair<Long, Long>, bare: Boolean = false): RecordEntry {
    val lines = mutableListOf<RecordEntry>()
    val rewriter = TsPcrRewriter { lines += it }
    val ts = MuxedTs()
    rewriter.connected()
    for ((wallUs, ptsUs) in frames) ts.pes(MuxedTs.VIDEO_PID, MuxedTs.VIDEO, 2_000, key = false, pcrUs = wallUs, ptsUs = ptsUs).forEach { rewriter.rewrite(it.buffer) }
    if (bare) {
      val packet = ts.pes(MuxedTs.VIDEO_PID, MuxedTs.VIDEO, 2_000, key = false, pcrUs = 10_733_000).first().buffer
      packet.put(1, (packet.get(1).toInt() and 0xBF).toByte()) // no payload_unit_start
      rewriter.rewrite(packet)
    }
    rewriter.closed()
    return lines.single()
  }

  private val entries =
    listOf(
      stats(LinkMeter(LinkCounters(375_000, 285, 2, 0, 1, 40, 120, null, 64_000), 1_000), LinkCounters(750_000, 570, 4, 0, 2, 40, 120, null, 64_000), 1, 2_000),
      stats(LinkMeter(LinkCounters(0, 0, 0, 0, 0, null, null, null), 5_000), LinkCounters(1_316, 1, 0, 3, 0, null, -12, null, null), 2, 5_000),
      pads(4_000L to (true to 150), 0L to (false to 22)),
      pads(0L to (false to 30)),
      pcrs(10_706_000L to 10_000_000L, 10_133_000L to 10_033_000L),
      pcrs(bare = true),
    )

  private fun written(entry: RecordEntry): String {
    val lines = mutableListOf<String>()
    SessionRecord { lines += it }.append(AT, entry)
    return lines.single()
  }

  @Test
  fun `each line is written as the shared file says`() {
    val shared = Shared.read("scrub/egress-lines.json").getJSONArray("lines")
    assertEquals(entries.size, shared.length(), "one case a line")
    for (i in entries.indices) assertEquals(shared.getJSONObject(i).getString("line"), written(entries[i]), shared.getJSONObject(i).getString("why"))
  }

  private companion object {
    const val AT = 1_795_608_000_000L
  }
}
