package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SessionMachineOutageTest {
  /** Answers every connect with [failure] as soon as it is asked for. */
  private fun MachineRig.failingConnects(ms: Long, failure: ConnectFailure = ConnectFailure.UNRESOLVED) =
    advance(ms) {
      val step = (phase as? Phase.Connecting)?.step
      if (step is ConnectStep.Requested) send(Input.ConnectFailed(step.attemptId, failure, null))
    }

  @Test
  fun `C2 an uplink drop counts down the transport's hold - 38 s of 183`() {
    val rig = MachineRig().live()
    val since = (rig.state as SnapshotState.Publishing).sinceEpochMs
    rig.send(Input.Network(validated = false))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.failingConnects(145_000)
    assertEquals(SnapshotState.Reconnecting(ReconnectCause.UPLINK_LOST, 38, 183, since), rig.state)
    assertTrue(rig.connects().all { it.target is SrtTarget }, "a dead network never falls back (F-P5-1)")
  }

  @Test
  fun `the hold's expiry ends the session hold-window-expired`() {
    val rig = MachineRig().live()
    rig.send(Input.Network(validated = false))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.failingConnects(182_500)
    assertIs<SnapshotState.Reconnecting>(rig.state)
    rig.failingConnects(500)
    assertEquals(LastEnd.HOLD_WINDOW_EXPIRED, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
  }

  @Test
  fun `F-P5-6 connected again after an outage is not LIVE until a frame advances`() {
    // The LIVE gate after a reconnect: the session has a live-since time, and still is not on air.
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000, feeding = false)
    assertIs<SnapshotState.Reconnecting>(rig.state)
    rig.advance(500)
    assertIs<SnapshotState.Reconnecting>(rig.state, "one reading is a baseline, not an advance")
    rig.advance(500)
    assertIs<SnapshotState.Publishing>(rig.state)
  }

  @Test
  fun `frames after a reconnect clear the outage and keep the live-since time`() {
    val rig = MachineRig().live()
    val since = (rig.state as SnapshotState.Publishing).sinceEpochMs
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000)
    assertEquals(SnapshotState.Publishing(Transport.SRT, since), rig.state)
    assertEquals(1, rig.records("resumed").size)
  }

  @Test
  fun `a drop before the first frame is a retry with no hold`() {
    val rig = MachineRig().armed()
    rig.ready()
    rig.send(Input.Connected(1))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    assertNull((rig.phase as Phase.Connecting).outage)
    assertEquals(SnapshotState.Connecting(Transport.SRT), rig.state)
  }

  @Test
  fun `F-P5-2 short-lived SRT sessions fall back to RTMPS`() {
    val rig = MachineRig().live()
    repeat(3) {
      rig.advance(6_000)
      rig.send(Input.Dropped(rig.attempt!!, DropReason.ENDPOINT_CLOSED, "Connection was broken"))
      rig.advance(2_000)
      rig.send(Input.Connected(rig.attempt!!))
    }
    assertEquals(listOf(Transport.SRT, Transport.SRT, Transport.SRT, Transport.RTMPS), rig.connects().map { it.target.transport })
    rig.advance(1_000)
    assertEquals(listOf(DegradeReason.FELL_BACK_TO_RTMPS), (rig.state as SnapshotState.Degraded).reasons)
    assertEquals(1, rig.records("fell-back").size)
  }

  @Test
  fun `B7 sweep - F-P5-2 an attempt that published 25 s clears the count - short, short, long, short, short never falls back`() {
    // Each attempt publishes for the time shown, then the far end closes it. Only the third reaches 25 s.
    val rig = MachineRig().live()
    for (publishMs in listOf(6_000L, 6_000, 26_000, 6_000, 6_000)) {
      rig.advance(publishMs)
      rig.send(Input.Dropped(rig.attempt!!, DropReason.ENDPOINT_CLOSED, "Connection was broken"))
      rig.advance(2_000)
      rig.send(Input.Connected(rig.attempt!!))
    }
    assertEquals(List(6) { Transport.SRT }, rig.connects().map { it.target.transport })
    assertTrue(rig.records("fell-back").isEmpty())
  }

  @Test
  fun `C1 three validated connect failures fall back, and a dead network never does`() {
    val validated = MachineRig().armed(validated = true)
    validated.ready()
    validated.failingConnects(6_500, ConnectFailure.TIMEOUT)
    assertEquals(Transport.RTMPS, validated.connects()[3].target.transport)

    // A11: an unvalidated network is not ready, so the dead network comes once connecting.
    val dead = MachineRig().armed(validated = true)
    dead.ready()
    dead.send(Input.Network(validated = false))
    dead.failingConnects(40_000, ConnectFailure.TIMEOUT)
    assertTrue(dead.connects().size >= 20)
    assertTrue(dead.connects().all { it.target.transport == Transport.SRT })
  }

  private val srtThreeTimesThenRtmps = listOf(Transport.SRT, Transport.SRT, Transport.SRT, Transport.RTMPS)

  /** The pair and permissions with no network fact of its own: the one the platform last pushed stands. */
  private fun MachineRig.pairedWithoutANetworkFact() {
    send(Input.Pair(request, Configs.PHONE, stopped = null))
  }

  @Test
  fun `final review I-1 a network fact pushed before the arm counts toward C1, and is recorded`() {
    // Plan C's network callback can fire once, before any arm, and not again while nothing changes.
    val rig = MachineRig()
    rig.send(Input.Network(validated = true))
    rig.pairedWithoutANetworkFact()
    rig.hear("go-live", sid = "sess_42")
    rig.ready()
    rig.failingConnects(6_500, ConnectFailure.TIMEOUT)
    assertEquals(srtThreeTimesThenRtmps, rig.connects().map { it.target.transport })
    assertEquals(listOf<Any?>(true), rig.records("network").map { it.field("validated") })
  }

  @Test
  fun `final review I-1 one network fact spans two sessions, however the first one ended`() {
    // The first session is stopped while armed, while connecting, and once it has been live. Owner decision 1
    // (2026-10-05): a stop never live keeps the pairing, so the next session is the organiser's next Go live on it;
    // a live stop ends the pairing, and the next is a fresh pair with no network fact of its own.
    val again: (MachineRig) -> Unit = { rig -> rig.armedAgain() }
    val afresh: (MachineRig) -> Unit = { rig ->
      rig.send(Input.Reset)
      rig.pairedWithoutANetworkFact()
      rig.hear("go-live", sid = "sess_42")
    }
    val firstSessions: List<Triple<String, (MachineRig) -> Unit, (MachineRig) -> Unit>> =
      listOf(
        Triple("armed", { rig -> rig.armed(validated = true) }, again),
        Triple("connecting", { rig -> rig.armed(validated = true).ready() }, again),
        Triple("live", { rig -> rig.live() }, afresh),
      )
    for ((name, first, next) in firstSessions) {
      val rig = MachineRig()
      first(rig)
      rig.send(Input.Stop)
      val before = rig.connects().size
      next(rig)
      rig.ready()
      rig.failingConnects(6_500, ConnectFailure.TIMEOUT)
      assertEquals(srtThreeTimesThenRtmps, rig.connects().drop(before).map { it.target.transport }, name)
    }
  }

  @Test
  fun `final review I-1 a network fact that changes while connecting or on air applies to that session at once`() {
    // Connecting on a dead network that then validates: the next three timeouts count. A11 connects
    // only on a validated network, so the network dies once connecting, then validates again.
    val connecting = MachineRig().armed(validated = true)
    connecting.ready()
    connecting.send(Input.Network(validated = false))
    connecting.send(Input.Network(validated = true))
    connecting.failingConnects(6_500, ConnectFailure.TIMEOUT)
    assertEquals(srtThreeTimesThenRtmps, connecting.connects().map { it.target.transport })

    // On air when the network goes: the drop and the timeouts after it never count (F-P5-1).
    val onAir = MachineRig().live()
    onAir.send(Input.Network(validated = false))
    onAir.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    onAir.failingConnects(40_000, ConnectFailure.TIMEOUT)
    assertTrue(onAir.connects().size >= 20)
    assertTrue(onAir.connects().all { it.target.transport == Transport.SRT })
  }

  @Test
  fun `final review I-1 a network fact that lands after the end is the next session's, and asks nothing`() {
    // Live, so the stop ends the pairing (owner decision 1 keeps it for a stop never live).
    val rig = MachineRig().live()
    rig.send(Input.Stop)
    val lost = rig.send(Input.Network(validated = false))
    assertEquals(listOf<Any?>(false), lost.map { (it as Command.Record).entry.field("validated") }, "recorded, nothing asked")
    assertEquals(EndReason.OPERATOR_STOPPED, rig.state.endReason)
    val before = rig.connects().size
    rig.send(Input.Reset)
    rig.pairedWithoutANetworkFact()
    rig.hear("go-live", sid = "sess_42")
    rig.ready()
    rig.failingConnects(40_000, ConnectFailure.TIMEOUT)
    // A11: the next broadcast holds in Armed on the dead network it inherited, and never connects.
    assertIs<Phase.Armed>(rig.phase)
    assertTrue(rig.connects().drop(before).isEmpty(), "a dead network is not ready (A11)")
  }

  @Test
  fun `final review N-3 a refused pair keeps the network fact for the next session, and was never live`() {
    // Plan C's callback fires once, the first code scanned is refused, and the next one arms with C1 intact.
    val rig = MachineRig()
    rig.send(Input.Network(validated = true))
    rig.send(Input.Pair(Configs.pairRequest(token = ""), Configs.PHONE, null))
    assertEquals(SnapshotState.Ended(EndReason.FATAL_ERROR, durationMs = null), rig.state)
    rig.send(Input.Reset)
    rig.pairedWithoutANetworkFact()
    rig.hear("go-live", sid = "sess_42")
    rig.ready()
    rig.failingConnects(6_500, ConnectFailure.TIMEOUT)
    assertEquals(srtThreeTimesThenRtmps, rig.connects().map { it.target.transport })
  }

  @Test
  fun `every reconnect fetches the descriptor again`() {
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    // Fetch 1 armed the broadcast; the drop's is fetch 2, with the pairing's Bearer and the phone's id.
    assertEquals(listOf(1, 2), rig.sent<Command.FetchCode>().map { it.requestId })
    val again = rig.sent<Command.FetchCode>().last()
    assertEquals(Configs.TOKEN, again.bearer)
    assertEquals(Configs.PHONE_ID, again.phoneId)
  }

  @Test
  fun `a descriptor that says the session is over ends stopped-by-organiser`() {
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.send(Input.CodeAnswered(2, CodeAnswer.Over("sess_42", "stopped")))
    assertEquals(LastEnd.STOPPED_BY_ORGANISER, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
    assertEquals(listOf(Command.StopBroadcast), rig.sent<Command.StopBroadcast>())
    assertTrue(rig.sent<Command.End>().isEmpty(), "the pairing goes on")
  }

  @Test
  fun `refused ingest asks the descriptor, and a live answer keeps trying`() {
    val rig = MachineRig().armed()
    rig.ready()
    // The code was fetched at Arming (0 s): a refusal asks again once C1's 10 s have passed.
    rig.at(10_000)
    rig.send(Input.ConnectFailed(1, ConnectFailure.REFUSED, "publish rejected"))
    assertEquals(listOf(1, 2), rig.sent<Command.FetchCode>().map { it.requestId })
    rig.send(Input.CodeAnswered(2, Configs.open()))
    rig.advance(2_000)
    assertEquals(2, rig.connects().size)
  }

  @Test
  fun `F-P5-11 an SRT connect carries SRTO_MAXBW from the target, and RTMPS none`() {
    val srt = MachineRig().armed()
    srt.ready()
    assertEquals(468_050, srt.connects().single().maxBwBytesPerSecond)
    assertEquals(1_500_000, srt.connects().single().startBitrateBps)
    val rtmps = MachineRig(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = Configs.srt)).armed()
    rtmps.ready()
    assertNull(rtmps.connects().single().maxBwBytesPerSecond)
  }

  /** 4 Mbps on a clean link, with optional trouble from [troubleAtMs] on. */
  private fun cleanLink(troubleAtMs: Long = Long.MAX_VALUE, trouble: (LinkCounters) -> LinkCounters = { it }): (Long) -> LinkCounters {
    var bytes = 0L
    return { t ->
      bytes += 500_000
      val clean = LinkCounters(bytes, t, 0, 0, 0, 20, 50, null)
      if (t >= troubleAtMs) trouble(clean) else clean
    }
  }

  @Test
  fun `a raise sets the bitrate and SRTO_MAXBW together`() {
    val rig = MachineRig()
    rig.link = cleanLink()
    rig.live()
    rig.advance(6_000)
    // A raise at 5 s is a quarter of the gap to 3000k: 375_000.
    assertEquals(listOf(Command.SetBitrate(1, 1_875_000)), rig.sent<Command.SetBitrate>())
    // (1_875_000 + 128_000) × 115% × 2 / 8 = 575_862.
    assertEquals(listOf(Command.SetMaxBw(1, 575_862)), rig.sent<Command.SetMaxBw>())
  }

  @Test
  fun `regulator restart - a clean far-end drop reconnects at the last healthy target`() {
    val rig = MachineRig()
    rig.link = cleanLink(troubleAtMs = 7_000) { it.copy(sendBufferMs = 1_200) }
    rig.live()
    rig.advance(6_000)
    // Raised to 1_875_000 at 5 s; the fill at 7 s cuts it by a quarter, 1_875_000 × 75 / 100 = 1_406_250.
    assertEquals(1_406_250, rig.sent<Command.SetBitrate>().last().bps, "the fill cut 1875k by a quarter")
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    assertEquals(1_875_000, rig.connects().last().startBitrateBps)
  }

  @Test
  fun `regulator restart - a link that was losing packets halves`() {
    val rig = MachineRig()
    rig.link = cleanLink(troubleAtMs = 6_000) { it.copy(packetsLost = 5) }
    rig.live()
    rig.advance(5_000)
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    // Raised to 1_875_000 at 5 s, then halved: 937_500.
    assertEquals(937_500, rig.connects().last().startBitrateBps)
  }

  @Test
  fun `regulator restart - a clean far-end restart does not show poor uplink`() {
    // Carry 16: the restart undid the cut, so the cut no longer describes the link.
    val rig = MachineRig()
    rig.link = cleanLink(troubleAtMs = 7_000) { it.copy(sendBufferMs = 1_200) }
    rig.live()
    rig.advance(6_000)
    assertEquals(listOf(DegradeReason.POOR_UPLINK), assertIs<SnapshotState.Degraded>(rig.state).reasons, "the cut at 7 s shows")
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.link = cleanLink()
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000)
    // 10 s: 3 s after the cut, well inside POOR_UPLINK_MS, and publishing at the healthy 1875k.
    assertEquals(SnapshotState.Publishing(Transport.SRT, 1_790_000_001_000), rig.state)
  }

  @Test
  fun `regulator restart - a halving restart still shows poor uplink`() {
    val rig = MachineRig()
    rig.link = cleanLink(troubleAtMs = 6_000) { it.copy(packetsLost = 5) }
    rig.live()
    rig.advance(5_000)
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.link = cleanLink()
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000)
    assertEquals(listOf(DegradeReason.POOR_UPLINK), assertIs<SnapshotState.Degraded>(rig.state).reasons)
  }

  @Test
  fun `a regulator cut shows poor uplink for 30 s`() {
    val rig = MachineRig()
    var bytes = 0L
    // One backlogged reading at 7 s (1 200 ms of send buffer, over half of SRT's 2 000 ms latency); clean otherwise.
    rig.link = { t ->
      bytes += 500_000
      LinkCounters(bytes, t, 0, 0, 0, 20, if (t == 7_000L) 1_200 else 50, null)
    }
    rig.live()
    rig.advance(6_000)
    // Raised to 1_875_000 at 5 s; 1_875_000 × 75 / 100 = 1_406_250.
    assertEquals(1_406_250, rig.sent<Command.SetBitrate>().last().bps, "cut at 7 s")
    rig.advance(29_500)
    assertEquals(listOf(DegradeReason.POOR_UPLINK), assertIs<SnapshotState.Degraded>(rig.state).reasons, "36.5 s: 29.5 s after the cut")
    rig.advance(500)
    assertIs<SnapshotState.Publishing>(rig.state, "37 s: 30 s after the cut")
  }

  @Test
  fun `F-P5-5 a link's first reading after a connect counts from the connect - its drops cut and its bytes count`() {
    // Carry 13: the counters restart at zero on every connect, and the meter starts there.
    val rig = MachineRig().live()
    rig.send(Input.Link(1, LinkCounters(250_000, 400, 0, 3, 0, 20, 40, null)))
    // Three sender drops since the connect: F-P5-5 halves 1500k.
    assertEquals(listOf(Command.SetBitrate(1, 750_000)), rig.sent<Command.SetBitrate>())
    assertEquals(250_000, rig.snapshot.dataUsedBytes)
    // 250 000 bytes in the 1 000 ms since the connect at 0: 2 000 kbps.
    assertEquals(2_000, rig.snapshot.bitrateKbps)
  }

  @Test
  fun `with no link reading the snapshot claims no bitrate and no SRT counters`() {
    val snapshot = MachineRig().live().snapshot
    assertNull(snapshot.bitrateKbps)
    assertNull(snapshot.srt)
    assertEquals(0, snapshot.dataUsedBytes)
    assertEquals(1_500, snapshot.targetBitrateKbps, "the start target (decision 3)")
  }

  /**
   * Answers every connect with a refusal, and every descriptor fetch at once with [answer] (none when
   * null). Returns when each fetch was asked for.
   */
  private fun MachineRig.refusedConnects(ms: Long, answer: CodeAnswer?): List<Long> {
    val asked = mutableListOf<Long>()
    advance(ms) {
      val step = (phase as? Phase.Connecting)?.step
      if (step is ConnectStep.Requested) {
        val commands = send(Input.ConnectFailed(step.attemptId, ConnectFailure.REFUSED, "publish rejected"))
        val fetch = commands.filterIsInstance<Command.FetchCode>().singleOrNull()
        if (fetch != null) asked += mono
        if (answer != null && fetch != null) send(Input.CodeAnswered(fetch.requestId, answer))
      }
    }
    return asked
  }

  @Test
  fun `B6 ruling C1 refused connects before the first frame ask the descriptor at most once per 10 s`() {
    val rig = MachineRig().armed()
    rig.ready()
    // The fetch at Arming (0 s) is the first ask of the minute: refusals ask from 10 s on.
    assertEquals(listOf(10_500L, 20_500L, 30_500L, 40_500L, 50_500L), rig.refusedConnects(60_000, Configs.open()))
    assertEquals(30, rig.records("connect-failed").size, "refused every 2 s")
  }

  @Test
  fun `B6 ruling C1 never with an ask in flight - an unanswered ask holds the next until it is given up at 30 s`() {
    val rig = MachineRig().armed()
    rig.ready()
    // The fetch at Arming was answered; the first refusal ask, at 10.5 s, never is.
    assertEquals(listOf(10_500L, 40_500L), rig.refusedConnects(60_000, answer = null))
  }

  @Test
  fun `B6 ruling C1 within an outage the drop asks, and the refusals after it keep the spacing`() {
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    assertEquals(listOf(1, 2), rig.sent<Command.FetchCode>().map { it.requestId }, "the drop asks at 1 s (fetch 1 armed)")
    rig.send(Input.CodeAnswered(2, Configs.open()))
    assertEquals(listOf(11_000L, 21_000L, 31_000L), rig.refusedConnects(30_000, Configs.open()))
  }

  @Test
  fun `B7 spec 1 - a rebuild reconnects the link, so it asks the descriptor again, and the answer counts`() {
    val rig = MachineRig().live()
    // Past C1's 10 s from the fetch at Arming, so the rebuild may ask.
    rig.advance(9_000)
    rig.advance(3_000, videoPerStep = 0)
    assertEquals(1, rig.sent<Command.Rebuild>().size, "no video for 3 s at 13 s")
    assertEquals(listOf(1, 2), rig.sent<Command.FetchCode>().map { it.requestId })
    val ask = rig.sent<Command.FetchCode>().last()
    rig.send(Input.CodeAnswered(ask.requestId, CodeAnswer.Over("sess_42", "stopped")))
    assertEquals(LastEnd.STOPPED_BY_ORGANISER, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
  }

  /**
   * A camera that never delivers again after 1 s: the stall rebuilds at 4 s, and every attempt after
   * it is connected at once and rebuilt no-first-frame 5 s later. Each ask is answered with [answer]
   * (none when null) at the end of its step. Returns when each ask went.
   */
  private fun MachineRig.rebuiltEvery5s(ms: Long, answer: CodeAnswer?): List<Long> {
    val asked = mutableListOf<Long>()
    var seen = commands.size
    advance(ms, videoPerStep = 0) {
      val asks = commands.drop(seen).filterIsInstance<Command.FetchCode>()
      seen = commands.size
      for (ask in asks) {
        asked += mono
        if (answer != null) send(Input.CodeAnswered(ask.requestId, answer))
      }
      val step = (phase as? Phase.Connecting)?.step
      if (step is ConnectStep.Requested) send(Input.Connected(step.attemptId))
      seen = commands.size
    }
    return asked
  }

  @Test
  fun `B7 spec 1 - rebuilds ask under the refusals' spacing - once per 10 s at most, and never with an ask in flight`() {
    // The fetch at Arming (0 s) holds the rebuilds at 4 s and 9 s; they ask from 14 s on.
    val answered = MachineRig().live()
    assertEquals(listOf(14_000L, 24_000L, 34_000L, 44_000L, 54_000L), answered.rebuiltEvery5s(58_000, Configs.open()))
    assertEquals(12, answered.sent<Command.Rebuild>().size, "a rebuild every 5 s from 4 s to 59 s")
    val unanswered = MachineRig().live()
    assertEquals(listOf(14_000L, 44_000L), unanswered.rebuiltEvery5s(58_000, answer = null))
  }

  @Test
  fun `B6 review I2 a late descriptor answer from the last session changes nothing in the next`() {
    val rig = MachineRig().live()
    // Fetch 1 armed the first broadcast, and the drop asked fetch 2.
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.send(Input.Stop)
    rig.send(Input.Reset)
    rig.armed()
    assertEquals(emptyList(), rig.send(Input.CodeAnswered(2, CodeAnswer.Over("sess_42", "no_inbound_timeout"))))
    assertIs<Phase.Armed>(rig.phase)
    rig.ready()
    // Fetch 3 armed this one at 1 s; a refusal asks once C1's 10 s have passed.
    rig.at(11_000)
    rig.send(Input.ConnectFailed(rig.attempt!!, ConnectFailure.REFUSED, "publish rejected"))
    assertEquals(listOf(1, 2, 3, 4), rig.sent<Command.FetchCode>().map { it.requestId }, "ids carry on across sessions")
    assertEquals(emptyList(), rig.send(Input.CodeAnswered(2, CodeAnswer.Over("sess_42", "no_inbound_timeout"))))
    assertIs<Phase.Connecting>(rig.phase)
    rig.send(Input.CodeAnswered(4, CodeAnswer.Over("sess_42", "stopped")))
    assertEquals(LastEnd.STOPPED_BY_ORGANISER, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
  }

  @Test
  fun `B6 review I2 an answer nobody asked for changes nothing`() {
    // Fetch 1, the one at Arming, was answered: a second answer to it is one nobody asked for.
    val armed = MachineRig().armed()
    assertEquals(emptyList(), armed.send(Input.CodeAnswered(1, CodeAnswer.Over("sess_42", "stopped"))))
    assertIs<Phase.Armed>(armed.phase)
    val live = MachineRig().live()
    assertEquals(emptyList(), live.send(Input.CodeAnswered(2, CodeAnswer.Over("sess_42", "stopped"))))
    assertIs<SnapshotState.Publishing>(live.state)
  }

  @Test
  fun `B6 review I2 only the latest ask's answer counts, and only once`() {
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000)
    rig.send(Input.Dropped(2, DropReason.ENDPOINT_CLOSED, null))
    assertEquals(listOf(1, 2, 3), rig.sent<Command.FetchCode>().map { it.requestId }, "a drop asks, whatever is in flight (fetch 1 armed)")
    assertEquals(emptyList(), rig.send(Input.CodeAnswered(2, CodeAnswer.Over("sess_42", "stopped"))), "superseded")
    rig.send(Input.CodeAnswered(3, Configs.open()))
    assertEquals(1, rig.records("code").size)
    assertEquals(emptyList(), rig.send(Input.CodeAnswered(3, CodeAnswer.Over("sess_42", "stopped"))), "a second answer to one ask")
    assertIs<SnapshotState.Reconnecting>(rig.state)
  }

  @Test
  fun `B6 review m5 - F-P5-2 a far-end close mid-connect counts toward the three, and a local stop does not`() {
    val cases = listOf(DropReason.ENDPOINT_CLOSED to true, DropReason.INPUTS_STOPPED to false, DropReason.REQUESTED to false)
    for ((reason, counted) in cases) {
      val rig = MachineRig().armed()
      rig.ready()
      repeat(3) {
        rig.send(Input.Dropped(rig.attempt!!, reason, "gone"))
        rig.advance(2_000)
      }
      val failed = rig.records("connect-failed")
      assertEquals(List(3) { counted }, failed.map { it.field("counted") }, "$reason")
      assertEquals(List(3) { reason }, failed.map { it.field("reason") }, "$reason")
      val srt = List(3) { Transport.SRT }
      assertEquals(srt + if (counted) Transport.RTMPS else Transport.SRT, rig.connects().map { it.target.transport }, "$reason")
    }
  }

  @Test
  fun `ruling 15 refused ingest alone never ends a live session - the hold's end does`() {
    for (answer in listOf(null, Configs.open(), CodeAnswer.Unreachable("HTTP 429"))) {
      val rig = MachineRig().live()
      rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
      rig.refusedConnects(182_500, answer)
      assertIs<SnapshotState.Reconnecting>(rig.state, "answer $answer")
      // After the fetch at Arming: the drop's, and the refusals', 10 s apart.
      assertTrue(rig.sent<Command.FetchCode>().drop(1).size > 1, "refusals keep asking the descriptor, 10 s apart")
      rig.refusedConnects(500, answer)
      assertEquals(LastEnd.HOLD_WINDOW_EXPIRED, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd, "answer $answer")
    }
  }

  @Test
  fun `ruling 15 a refused first connect ends stopped-by-organiser only when the descriptor says so`() {
    val rig = MachineRig().armed()
    rig.ready()
    // The fetch at Arming (0 s) holds the refusals' first ask to 10.5 s.
    rig.refusedConnects(20_000, CodeAnswer.Unreachable("timeout"))
    rig.refusedConnects(10_000, Configs.open())
    assertIs<Phase.Connecting>(rig.phase)
    assertEquals(listOf(1, 2, 3), rig.sent<Command.FetchCode>().map { it.requestId })
    rig.refusedConnects(10_000, CodeAnswer.Over("sess_42", "stopped"))
    assertEquals(LastEnd.STOPPED_BY_ORGANISER, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
    assertEquals(LastEnd.STOPPED_BY_ORGANISER, rig.records("broadcast-ended").single().field("lastEnd"))
  }

  @Test
  fun `ruling 15 a 410 from the heartbeat, with no endReason, ends stopped`() {
    val rig = MachineRig().live()
    rig.beats = { HeartbeatResponse.Answered(410) }
    rig.advance(10_000)
    // The answer table: a beat's 410 naming S, with no endReason, is stopped.
    assertEquals(LastEnd.STOPPED, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
  }

  @Test
  fun `with no fallback target, validated failures keep retrying the primary`() {
    val rig = MachineRig(descriptor = Configs.descriptor(fallback = null)).armed()
    rig.ready()
    rig.failingConnects(10_000, ConnectFailure.TIMEOUT)
    assertTrue(rig.connects().size >= 5)
    assertTrue(rig.connects().all { it.target.transport == Transport.SRT })
    assertTrue(rig.records("fell-back").isEmpty())
  }

  @Test
  fun `RTMPS preferred falls back to SRT, and never reads fell-back-to-rtmps`() {
    val rig = MachineRig(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = Configs.srt)).armed()
    rig.ready()
    rig.failingConnects(4_500, ConnectFailure.TIMEOUT)
    rig.advance(2_000)
    assertEquals(listOf(Transport.RTMPS, Transport.RTMPS, Transport.RTMPS, Transport.SRT), rig.connects().map { it.target.transport })
    rig.send(Input.Connected(4))
    rig.advance(1_000)
    assertIs<SnapshotState.Publishing>(rig.state)
    assertEquals(Transport.SRT, (rig.state as SnapshotState.Publishing).transport)
  }

  @Test
  fun `on RTMPS a drop holds for RTMPS's own window, and the snapshot carries no SRT counters`() {
    val rig = MachineRig(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = Configs.srt))
    var bytes = 0L
    rig.link = { t ->
      bytes += 375_000
      LinkCounters(bytes, t, 0, 0, 0, null, null, null)
    }
    rig.live()
    val since = (rig.state as SnapshotState.Publishing).sinceEpochMs
    assertNull(rig.snapshot.srt)
    assertEquals(3_000, rig.snapshot.bitrateKbps, "375 000 bytes a second")
    rig.send(Input.Network(validated = false))
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.failingConnects(10_000)
    assertEquals(SnapshotState.Reconnecting(ReconnectCause.UPLINK_LOST, 170, 180, since), rig.state)
  }

  @Test
  fun `on RTMPS a raise sets the bitrate and no SRTO_MAXBW`() {
    val rig = MachineRig(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = Configs.srt))
    var bytes = 0L
    rig.link = { t ->
      bytes += 500_000
      LinkCounters(bytes, t, 0, 0, 0, null, null, null)
    }
    rig.live()
    rig.advance(6_000)
    assertEquals(listOf(Command.SetBitrate(1, 1_875_000)), rig.sent<Command.SetBitrate>())
    assertTrue(rig.sent<Command.SetMaxBw>().isEmpty())
  }

  @Test
  fun `C1 a fallback on connect failures is recorded once, from SRT to RTMPS`() {
    val rig = MachineRig().armed(validated = true)
    rig.ready()
    rig.failingConnects(6_500, ConnectFailure.TIMEOUT)
    val fell = rig.records("fell-back").single()
    assertEquals(Transport.SRT, fell.field("from"))
    assertEquals(Transport.RTMPS, fell.field("to"))
  }

  /**
   * C6 I-3: mid-session, an Orient rebuild that found the camera busy, or a reopen that failed, leaves
   * nothing held, and the capture answers each connect UNHELD. Through the machine: no fallback, nothing
   * counted, and no ask, past C1's 10 s.
   */
  @Test
  fun `C6 I-3 connects answered UNHELD keep SRT, count nothing, and never ask the descriptor`() {
    val rig = MachineRig().armed(validated = true)
    rig.ready()
    rig.failingConnects(16_500, ConnectFailure.UNHELD)
    val failed = rig.records("connect-failed")
    assertTrue(failed.size >= 3, "past three: counted, they would have fallen back (${failed.size} failed)")
    assertTrue(failed.all { it.field("failure") == ConnectFailure.UNHELD && it.field("counted") == false && it.field("validated") == true }, "$failed")
    assertEquals(emptyList(), rig.records("fell-back"))
    assertTrue(rig.connects().all { it.target is SrtTarget }, "${rig.connects()}")
    assertEquals(listOf(1), rig.sent<Command.FetchCode>().map { it.requestId }, "an unheld connect says nothing about the session")
  }

  @Test
  fun `only a refused connect asks the descriptor`() {
    val rig = MachineRig().armed()
    rig.ready()
    // Past C1's 10 s from the fetch at Arming before the refusals, so one may ask.
    rig.failingConnects(6_000, ConnectFailure.OTHER)
    rig.failingConnects(4_000, ConnectFailure.UNRESOLVED)
    assertEquals(listOf(1), rig.sent<Command.FetchCode>().map { it.requestId }, "a failure that is not a refusal says nothing about the session")
    rig.failingConnects(2_000, ConnectFailure.REFUSED)
    assertEquals(listOf(1, 2), rig.sent<Command.FetchCode>().map { it.requestId })
  }

  @Test
  fun `C2 a second drop before the first frame keeps the first drop's hold`() {
    val rig = MachineRig().live()
    val since = (rig.state as SnapshotState.Publishing).sinceEpochMs
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(1_000, feeding = false)
    rig.send(Input.Dropped(2, DropReason.ENDPOINT_CLOSED, null))
    // The hold started at the first drop, at 1 s: 183 − 3 = 180 s left at 4 s.
    assertEquals(SnapshotState.Reconnecting(ReconnectCause.UPLINK_LOST, 180, 183, since), rig.state)
  }

  @Test
  fun `a drop on air is retried 2 s later`() {
    val rig = MachineRig().live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(1_500)
    assertEquals(1, rig.connects().size)
    rig.advance(500)
    assertEquals(listOf(1, 2), rig.connects().map { it.attemptId })
  }

  @Test
  fun `frames after a reconnect end the outage, so its hold never ends a publishing session`() {
    val rig = MachineRig(descriptor = Configs.descriptor(holdWindowSeconds = mapOf(Transport.SRT to 5, Transport.RTMPS to 5))).live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    // The hold from the drop at 1 s would have run out at 6 s.
    rig.advance(10_000)
    assertIs<SnapshotState.Publishing>(rig.state)
    assertEquals(1, rig.records("resumed").size)
  }

  @Test
  fun `C2 the hold ends a reconnected attempt that shows no frame, at the window`() {
    val rig = MachineRig(descriptor = Configs.descriptor(holdWindowSeconds = mapOf(Transport.SRT to 5, Transport.RTMPS to 5))).live()
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(2_500, feeding = false)
    assertIs<SnapshotState.Reconnecting>(rig.state, "5.5 s: half a second of the 5 s hold from the drop at 1 s")
    rig.advance(500, feeding = false)
    assertEquals(LastEnd.HOLD_WINDOW_EXPIRED, assertIs<Phase.Paired>(rig.phase).pairing.lastEnd)
  }

  @Test
  fun `a stall rebuild during an outage keeps the outage's hold and cause`() {
    val rig = MachineRig().live()
    val since = (rig.state as SnapshotState.Publishing).sinceEpochMs
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    rig.send(Input.Connected(2))
    rig.advance(5_000, feeding = false)
    assertEquals(1, rig.sent<Command.Rebuild>().size, "attempt 2 had no first frame in 5 s")
    // Still the uplink outage from 1 s: 183 − 7 = 176 s left at 8 s.
    assertEquals(SnapshotState.Reconnecting(ReconnectCause.UPLINK_LOST, 176, 183, since), rig.state)
  }

  @Test
  fun `a link reading the meter cannot rate keeps the last bitrate`() {
    val rig = MachineRig()
    var bytes = 0L
    rig.link = { t ->
      bytes += 500_000
      LinkCounters(bytes, t, 0, 0, 0, 20, 50, null)
    }
    rig.live()
    assertEquals(4_000, rig.snapshot.bitrateKbps)
    // Counters that went backwards (the platform restarted its own): no rate from this reading.
    rig.send(Input.Link(1, LinkCounters(0, 0, 0, 0, 0, 20, 50, null)))
    assertEquals(4_000, rig.snapshot.bitrateKbps)
  }

  @Test
  fun `each attempt restarts the regulator's clean interval`() {
    val rig = MachineRig()
    rig.link = cleanLink()
    rig.live()
    rig.advance(3_000, videoPerStep = 0)
    assertEquals(1, rig.sent<Command.Rebuild>().size, "no video for 3 s at 4 s")
    rig.send(Input.Connected(2))
    // Attempt 1's raise would have fallen due at 5 s. Attempt 2's first clean reading is at 5 s: its raise is due 4 s
    // later, at 9 s.
    rig.advance(4_500)
    assertTrue(rig.sent<Command.SetBitrate>().isEmpty(), "${rig.sent<Command.SetBitrate>()}")
    rig.advance(500)
    assertEquals(listOf(Command.SetBitrate(2, 1_875_000)), rig.sent<Command.SetBitrate>())
  }
}
