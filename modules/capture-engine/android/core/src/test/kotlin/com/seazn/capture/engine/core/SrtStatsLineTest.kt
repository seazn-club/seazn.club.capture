package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * N62 (the owner's ruling, 2026-12-01, "merge now and do one more fix"): R-NDKT lost about 3 s at a lock and about 13 s
 * while locked with a steady encoder and a regulator that never cut, and the record could not say whether the phone or
 * Cloudflare held the media. So while on air on SRT each link reading writes libsrt's own sender counters for that
 * second, `srt-stats`, from a transition, a connection's start or a `pipeline-lag` line until 30 s after the last of
 * them; outside those windows nothing extra. A reading under 500 ms after the last line (a queue that bunched two) is
 * held and its counts ride the next line, which says how long it covers. Past 120 lines in one stretch, a line only 10 s
 * after the last; a transition starts a new stretch, open window or not (R-QDX4), a `pipeline-lag` line or a connect
 * only when no window was open.
 *
 * The line's keys are capture-record.v1's own, as the vendored contract names them: `sent` (packets sent), `dropped`
 * (sender drops: libsrt's too-late ones and our full send buffer's), `lost` (packets the receiver reported lost), `count`
 * (packets retransmitted), `ms` (the round trip), `sendBufferMs` and `bytes` (the send buffer), `egressBps` (bits sent a
 * second over the line's span) and `sinceLastMs` (that span). Every number is worked by hand.
 */
class SrtStatsLineTest {
  private val list = Shared.read("scrub/allow-list.json")

  /** [s] seconds of a steady 3 Mbps link: 375,000 bytes, 285 packets, 2 retransmits and 1 lost packet a second. */
  private fun steady(s: Long, bufferBytes: Int? = 64_000) = LinkCounters(375_000 * s, 285 * s, 2 * s, 0, s, 40, 120, null, bufferBytes)

  /** The line [steady] gives for one second, as the spec above names each key. */
  private fun steadySecond(attempt: Int = 1, sinceLastMs: Long = 1_000) =
    listOf(
      "attempt" to attempt,
      "sinceLastMs" to sinceLastMs,
      "sent" to 285L,
      "dropped" to 0L,
      "lost" to 1L,
      "count" to 2L,
      "ms" to 40,
      "sendBufferMs" to 120,
      "bytes" to 64_000,
      "egressBps" to 375_000L * 8_000 / sinceLastMs,
    )

  private val MachineRig.onAir: Phase.OnAir
    get() = assertIs<Phase.OnAir>(phase)

  private fun MachineRig.lines() = records("srt-stats")

  /** A rig whose readings are [steady], one a second on the 1 s grid, counted from its first. */
  private fun steadyRig(descriptor: BroadcastDescriptor = Configs.descriptor()): MachineRig {
    val rig = MachineRig(descriptor = descriptor)
    var s = 0L
    rig.link = { s += 1; steady(s) }
    return rig
  }

  @Test
  fun `a connection's start writes one line a second until 30 s after it, then nothing`() {
    val rig = steadyRig().live()
    val connectedAt = rig.onAir.connectedAtMs
    rig.advance(45_000)
    val lines = rig.lines()
    // Readings fall on the 1 s grid, so (connect, connect + 30 s] holds 30 of them, however the connect falls on it.
    assertEquals(30, lines.size)
    val first = (connectedAt / 1_000 + 1) * 1_000 - connectedAt
    assertEquals(steadySecond(sinceLastMs = first), lines.first().fields, "the first counts from the connect's zero")
    assertEquals(List(29) { steadySecond() }, lines.drop(1).map { it.fields })
  }

  @Test
  fun `a transition on air opens 30 s of lines, counted from the reading before it`() {
    val rig = steadyRig().live()
    rig.advance(45_000)
    val before = rig.lines().size
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    rig.advance(45_000)
    val lines = rig.lines().drop(before)
    assertEquals(30, lines.size, "readings fall on the 1 s grid, so 30 fall in its 30 s")
    assertEquals(List(30) { steadySecond() }, lines.map { it.fields }, "each a second, the first from the reading before")
  }

  @Test
  fun `a pipeline-lag line opens the window as a transition does`() {
    val rig = steadyRig().live()
    rig.advance(45_000)
    val before = rig.lines().size
    rig.send(Input.PipelineLagged)
    rig.advance(45_000)
    assertEquals(List(30) { steadySecond() }, rig.lines().drop(before).map { it.fields })
  }

  @Test
  fun `a later opener extends the window to 30 s after it`() {
    val rig = steadyRig().live()
    rig.advance(45_000)
    val before = rig.lines().size
    rig.send(Input.Transitioned(Transition.FOCUS_LOST))
    rig.advance(20_000)
    rig.send(Input.PipelineLagged)
    rig.advance(20_000)
    rig.send(Input.Transitioned(Transition.FOCUS_GAINED)) // a second call inside the window
    rig.advance(45_000)
    assertEquals(70, rig.lines().size - before, "20 s, 20 s, then 30 s after the last opener")
  }

  @Test
  fun `nothing is written outside a window, and a reading at its last instant still is`() {
    val rig = MachineRig().live()
    val connectedAt = rig.onAir.connectedAtMs
    rig.advance(29_000 - (rig.mono - connectedAt))
    rig.send(Input.Link(1, steady(29)))
    rig.advance(1_000)
    check(rig.mono == connectedAt + 30_000)
    rig.send(Input.Link(1, steady(30)))
    assertEquals(2, rig.lines().size, "at 29 s and at 30 s, the window's end")
    rig.advance(500)
    rig.send(Input.Link(1, steady(31)))
    assertEquals(2, rig.lines().size, "30.5 s is past it")
  }

  /** Drives [SrtStats] alone, its window open from 0, through [steady]'s readings at [times], the meter moving with each. */
  private fun pureLines(times: List<Long>): List<Map<String, Any?>> {
    var stats = SrtStats().opened(0)
    var meter = LinkMeter(LinkCounters(0, 0, 0, 0, 0, null, null, null), 0)
    val out = mutableListOf<Map<String, Any?>>()
    times.forEachIndexed { i, t ->
      val counters = steady(i + 1L)
      val (next, line) = stats.read(meter, counters, 1, Transport.SRT, t)
      stats = next
      meter = meter.read(counters, t).first
      line?.let { out += it.fields.toMap() }
    }
    return out
  }

  @Test
  fun `a reading on a jittered grid, 1000 ms give or take 300, writes one line each, however its input was delayed`() {
    val lines = pureLines(listOf(1_000, 1_700, 3_000, 3_700, 5_000, 6_000))
    assertEquals(listOf(1_000L, 700L, 1_300L, 700L, 1_300L, 1_000L), lines.map { it["sinceLastMs"] })
    assertEquals(List(6) { 285L }, lines.map { it["sent"] }, "each reading's own second")
    // 375,000 bytes a reading: 3,000,000,000 bit-ms over each span.
    assertEquals(listOf(3_000_000L, 4_285_714L, 2_307_692L, 4_285_714L, 2_307_692L, 3_000_000L), lines.map { it["egressBps"] })
  }

  @Test
  fun `a bunched reading, under 500 ms after the last line, is held and its counts ride the next line`() {
    val lines = pureLines(listOf(1_000, 1_300, 1_300, 1_800))
    assertEquals(2, lines.size, "300 ms and 300 ms again after the line: held, twice")
    // From steady(1) at 1,000 to steady(4) at 1,800: 855 packets and 1,125,000 bytes in 800 ms.
    assertEquals(listOf(800L, 855L, 11_250_000L), lines[1].let { listOf(it["sinceLastMs"], it["sent"], it["egressBps"]) })
  }

  @Test
  fun `a reading 500 ms after the last line is written`() {
    assertEquals(listOf(1_000L, 500L), pureLines(listOf(1_000, 1_500)).map { it["sinceLastMs"] })
  }

  @Test
  fun `a standing pipeline lag holds the window open, and past 120 lines in the stretch it writes one line per 10 s`() {
    val rig = steadyRig().live() // the connect's window, and its first reading
    repeat(60) {
      rig.send(Input.PipelineLagged) // a standing lag says one line per 10 s (PipelineLag)
      rig.advance(10_000)
    }
    // 601 readings a second apart, every one in the window: lines at the first 120, then at the 130th, 140th, ...,
    // 600th, 48 more.
    val lines = rig.lines().map { it.fields.toMap() }
    assertEquals(168, lines.size)
    assertEquals(List(119) { 1_000L } + List(48) { 10_000L }, lines.drop(1).map { it["sinceLastMs"] }, "the first counts from the connect")
    assertEquals(listOf(2_850L, 3_000_000L), lines[120].let { listOf(it["sent"], it["egressBps"]) }, "ten readings' worth, the rate over 10 s")
  }

  @Test
  fun `a window that closed starts a new stretch, one line a second again`() {
    val rig = steadyRig().live()
    repeat(13) {
      rig.send(Input.PipelineLagged)
      rig.advance(10_000)
    }
    rig.advance(60_000) // 30 s after the last opener the window closes
    val before = rig.lines().size
    check(rig.lines().takeLast(2).all { it.field("sinceLastMs") == 10_000L }) { "capped before it closed" }
    // A lag line, not a transition: a transition starts a new stretch anyway, and this is the closed window's rule.
    rig.send(Input.PipelineLagged)
    rig.advance(45_000)
    assertEquals(List(30) { steadySecond() }, rig.lines().drop(before).map { it.fields })
  }

  /**
   * A rig past 120 lines in one stretch, a standing lag holding its window open: one line per 10 s. As in the test above,
   * the last line is the 600th reading's, a second before the end, and the 601st, at the end, is held.
   */
  private fun cappedRig(): MachineRig {
    val rig = steadyRig().live()
    repeat(60) {
      rig.send(Input.PipelineLagged)
      rig.advance(10_000)
    }
    check(rig.lines().takeLast(2).all { it.field("sinceLastMs") == 10_000L }) { "capped" }
    return rig
  }

  @Test
  fun `a transition inside a capped stretch gets one line a second again for the 30 s after it`() {
    val rig = cappedRig()
    rig.advance(5_000) // six readings held since the last line
    val before = rig.lines().size
    // R-QDX4: a stretch open since about the first lock reached the cap 6 s into the slate, after its focus change.
    rig.send(Input.Transitioned(Transition.FOCUS_LOST))
    rig.advance(30_000)
    val lines = rig.lines().drop(before).map { it.fields.toMap() }
    // 30 readings in its 30 s. The first carries the six held readings and its own, 7 s and 1,995 packets; then one a second.
    assertEquals(listOf(7_000L) + List(29) { 1_000L }, lines.map { it["sinceLastMs"] })
    assertEquals(7 * 285L, lines.first()["sent"])
  }

  @Test
  fun `a reconnect inside a capped stretch stays capped`() {
    val rig = cappedRig()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    val before = rig.lines().size
    rig.advance(30_000)
    // The last line was a second before the drop. The connection's readings count from its own zero, 2 s after the drop,
    // and are held until 10 s after that line: 7 s, then 10 s and 10 s, while the connect's window lasts.
    val lines = rig.lines().drop(before).map { it.fields.toMap() }
    assertEquals(listOf<Any?>(7_000L, 10_000L, 10_000L), lines.map { it["sinceLastMs"] })
    assertEquals(listOf<Any?>(2, 2, 2), lines.map { it["attempt"] })
  }

  @Test
  fun `an opener at the window's last instant continues its stretch, and one after it starts a new one`() {
    val capped = SrtStats(untilMs = 30_000, lineAtMs = 29_000, stretchLines = 120)
    assertEquals(120, capped.opened(30_000).stretchLines, "a reading there is still in the window")
    assertEquals(0, capped.opened(30_001).stretchLines)
  }

  @Test
  fun `a transition starts a new stretch inside an open window, and opens the window as any opener does`() {
    val capped = SrtStats(untilMs = 30_000, lineAtMs = 29_000, stretchLines = 120)
    assertEquals(SrtStats(untilMs = 50_000, lineAtMs = 29_000, stretchLines = 0), capped.transitioned(20_000))
    assertEquals(SrtStats(untilMs = 50_000, lineAtMs = 29_000, stretchLines = 120), capped.opened(20_000), "a lag line does not")
  }

  @Test
  fun `a reconnect counts from the new connection's zero, not the old one's counters`() {
    val rig = MachineRig().live()
    rig.send(Input.Link(1, steady(1)))
    rig.advance(1_000)
    rig.send(Input.Link(1, steady(2)))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000)
    rig.send(Input.Link(2, steady(1)))
    val last = rig.lines().last()
    assertEquals(steadySecond(attempt = 2), last.fields)
    assertEquals(3, rig.lines().size, "the old attempt's two, and the new one's first")
  }

  @Test
  fun `a reconnect within a second of the last line holds its first reading at the new connection's zero`() {
    val rig = MachineRig()
    rig.send(Input.Network(true, 100L))
    rig.live()
    rig.send(Input.Network(false, 100L))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2)) // made while not validated: provisional, so its break retries at once (N52)
    rig.advance(1_000)
    rig.send(Input.Link(2, steady(1))) // a line
    rig.send(Input.Dropped(2, DropReason.ENDPOINT_CLOSED, null))
    rig.send(Input.Connected(3)) // at the line's instant (the rig steps 500 ms at a time)
    check(rig.onAir.attemptId == 3)
    val before = rig.lines().size
    rig.send(Input.Link(3, steady(1))) // bunched with the line: held, from attempt 3's zero
    rig.advance(1_000)
    rig.send(Input.Link(3, steady(2)))
    val added = rig.lines().drop(before).map { it.fields.toMap() }
    // steady(2) counted from zero over the 1,000 ms since the connect: 570 packets, and 750,000 bytes is 6,000,000 bps.
    assertEquals(listOf(listOf<Any?>(3, 1_000L, 570L, 6_000_000L)), added.map { listOf(it["attempt"], it["sinceLastMs"], it["sent"], it["egressBps"]) })
  }

  @Test
  fun `a reading at the connect's own instant spans 0 ms and has no rate`() {
    val rig = MachineRig()
    rig.armed()
    rig.ready()
    rig.send(Input.Connected(1))
    rig.send(Input.Link(1, steady(1)))
    val line = rig.lines().single().fields.toMap()
    assertEquals(listOf(0L, 285L, null), listOf(line["sinceLastMs"], line["sent"], line["egressBps"]))
  }

  @Test
  fun `a meter with no reading writes nothing and the next line counts from this reading`() {
    val window = SrtStats().opened(0)
    val (held, none) = window.read(LinkMeter(), steady(1), 1, Transport.SRT, 500)
    assertEquals(null, none)
    val (_, line) = held.read(LinkMeter(steady(1), 500), steady(2), 1, Transport.SRT, 1_500)
    assertEquals(steadySecond(), line?.fields)
  }

  @Test
  fun `a negative send-buffer byte reading is no reading`() {
    val rig = MachineRig().live()
    rig.send(Input.Link(1, steady(1, bufferBytes = -1)))
    assertEquals(false, "bytes" in rig.lines().single().fields.toMap())
  }

  @Test
  fun `a send buffer with no byte reading leaves bytes out, never null, and a missing round trip is null`() {
    val rig = MachineRig().live()
    rig.send(Input.Link(1, LinkCounters(375_000, 285, 2, 0, 1, null, null, null, null)))
    val line = rig.lines().single().fields.toMap()
    assertEquals(false, "bytes" in line, "capture-record.v1's bytes is an integer of at least 0: null drops the line")
    assertEquals(null, line["ms"])
    assertEquals(null, line["sendBufferMs"])
  }

  @Test
  fun `RTMPS writes none, whatever opens a window`() {
    val rig = steadyRig(Configs.descriptor(primary = Configs.rtmps, fallback = null)).live()
    check(rig.onAir.transport == Transport.RTMPS)
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    rig.send(Input.PipelineLagged)
    rig.advance(10_000)
    assertEquals(emptyList(), rig.lines())
  }

  @Test
  fun `before air nothing is written, and an opener with no broadcast held is harmless`() {
    val rig = steadyRig()
    rig.send(Input.PipelineLagged) // idle
    rig.paired()
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    rig.send(Input.PipelineLagged)
    rig.advance(5_000)
    assertEquals(emptyList(), rig.lines())
    assertEquals("paired", rig.phase.name)
  }

  @Test
  fun `after the broadcast ends nothing more is written`() {
    val rig = steadyRig().live()
    rig.advance(5_000)
    rig.send(Input.Stop)
    val written = rig.lines().size
    rig.send(Input.PipelineLagged)
    rig.send(Input.Transitioned(Transition.SCREEN_ON))
    rig.advance(5_000)
    assertEquals(written, rig.lines().size)
  }

  @Test
  fun `the kind is in the allow-list and every key the line writes is the contract's`() {
    val rig = MachineRig().live()
    rig.send(Input.Link(1, steady(1)))
    assertTrue(list.getJSONObject("kinds").has("srt-stats"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val known = plain + list.getJSONObject("scalars").keySet()
    assertEquals(emptyList(), rig.lines().single().fields.map { it.first }.filter { it !in known })
  }
}
