package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N65: the `bitrate` lines that name the encoder's target (`target`) and the measured ratio (`headroom`), as
 * SessionRecord writes them, are the shared file's, character for character, each built on the session machine. JS
 * validates the same file against the web's vendored record contract (bitrateLines.contract.test.ts), so a key the
 * contract does not list, or a value it does not admit, reds there.
 */
class BitrateLinesVectorsTest {
  private var bytes = 0L
  private var media = 0L

  /** Live, its counters from the connect's own zero. */
  private fun fresh(): MachineRig {
    bytes = 0
    media = 0
    return MachineRig().live()
  }

  private fun MachineRig.with(regulation: Regulation): MachineRig {
    phase = (phase as Phase.OnAir).let { it.copy(session = it.session.copy(regulation = regulation)) }
    return this
  }

  /** A reading [egressBps] and [mediaBps] a second after the last, the first a second after the connect. */
  private fun MachineRig.reading(egressBps: Long, mediaBps: Long, first: Boolean = false): List<Command> {
    if (!first) advance(1_000)
    bytes += egressBps / 8
    media += mediaBps / 8
    return send(Input.Link(1, LinkCounters(bytes, 0, 0, 0, 0, 20, 50, null, mediaBytes = media)))
  }

  private fun List<Command>.bitrate(): RecordEntry = filterIsInstance<Command.Record>().map { it.entry }.single { it.kind == "bitrate" }

  /** SessionMachineOvershootTest's case: the third reading of 2_250_000 b/s at 1_500_000 asked (fix round 1). */
  private fun overshoot(): RecordEntry {
    val rig = fresh()
    repeat(2) { rig.reading(500_000, 2_250_000) }
    return rig.reading(500_000, 2_250_000).bitrate()
  }

  /**
   * Settled at a ratio of 1.5, the encoder asked 1_000_000 for 1_500_000: 1_500_000 b/s of media is a sample of 1_500,
   * which leaves the ratio there. Clean from the first reading, 1.6 Mb/s of egress passes 1500k's gate (1_310_540), so
   * the fifth, 4 s on, raises a quarter of the gap to 3000k (RootEncoder copy, item 2) to 1_875_000, asked
   * 1_875_000_000 / 1_500 = 1_250_000.
   */
  private fun raise(): RecordEntry {
    val rig = fresh()
    rig.with(Regulation(1_500_000, askedBps = 1_000_000, ratioPermille = 1_500, settleFromMs = rig.mono - 10_000))
    rig.reading(1_600_000, 1_500_000, first = true)
    repeat(3) { rig.reading(1_600_000, 1_500_000) }
    return rig.reading(1_600_000, 1_500_000).bitrate()
  }

  private fun newNetwork(): RecordEntry {
    val rig = fresh()
    rig.with(Regulation(500_000, askedBps = 500_000, ratioPermille = 1_500, lastCutAtMs = rig.mono))
    return Transports.newNetwork(rig.phase).commands.bitrate()
  }

  private fun dropRestored(): RecordEntry {
    val rig = fresh()
    rig.with(Regulation(750_000, healthyTargetBps = 1_500_000, askedBps = 500_000, ratioPermille = 1_500))
    return rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null)).bitrate()
  }

  private fun written(entry: RecordEntry): String {
    val lines = mutableListOf<String>()
    SessionRecord { lines += it }.append(AT, entry)
    return lines.single()
  }

  @Test
  fun `each line is written as the shared file says`() {
    val entries = listOf(overshoot(), raise(), newNetwork(), dropRestored())
    val shared = Shared.read("scrub/bitrate-lines.json").getJSONArray("lines")
    assertEquals(entries.size, shared.length(), "one case a line")
    for (i in entries.indices) assertEquals(shared.getJSONObject(i).getString("line"), written(entries[i]), shared.getJSONObject(i).getString("why"))
  }

  private companion object {
    const val AT = 1_795_608_000_000L
  }
}
