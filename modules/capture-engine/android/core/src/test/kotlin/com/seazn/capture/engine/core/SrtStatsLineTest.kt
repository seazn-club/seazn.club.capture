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
 * them; outside those windows nothing extra. At most one line a second: a sooner reading is held and its counts ride the
 * next line, which says how long it covers.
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

  @Test
  fun `at most one line a second, and a held reading's counts ride the next line`() {
    val rig = MachineRig().live()
    rig.send(Input.Link(1, steady(1)))
    rig.advance(500)
    rig.send(Input.Link(1, steady(2))) // 500 ms after the line: held
    rig.advance(500)
    rig.send(Input.Link(1, steady(3))) // 1 s after the line: two readings' worth
    rig.send(Input.Link(1, steady(4))) // the same instant, a second call: held
    rig.advance(1_000)
    rig.send(Input.Link(1, steady(5)))
    val lines = rig.lines().map { it.fields.toMap() }
    assertEquals(3, lines.size)
    // From steady(1) to steady(3): 750,000 bytes, 570 packets, 4 retransmits and 2 lost in 1,000 ms.
    assertEquals(listOf(570L, 4L, 2L, 6_000_000L, 1_000L), lines[1].let { listOf(it["sent"], it["count"], it["lost"], it["egressBps"], it["sinceLastMs"]) })
    assertEquals(listOf(570L, 6_000_000L, 1_000L), lines[2].let { listOf(it["sent"], it["egressBps"], it["sinceLastMs"]) }, "from steady(3)")
    assertTrue(lines.all { it["sinceLastMs"] as Long >= 1_000 })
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
    rig.advance(500)
    rig.send(Input.Link(3, steady(1))) // 500 ms after the line: held, from attempt 3's zero
    rig.advance(1_000)
    rig.send(Input.Link(3, steady(2)))
    val added = rig.lines().drop(before).map { it.fields.toMap() }
    // steady(2) counted from zero over the 1,500 ms since the connect: 570 packets, and 750,000 bytes is 4,000,000 bps.
    assertEquals(listOf(listOf<Any?>(3, 1_500L, 570L, 4_000_000L)), added.map { listOf(it["attempt"], it["sinceLastMs"], it["sent"], it["egressBps"]) })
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
