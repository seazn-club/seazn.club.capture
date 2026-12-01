package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Stall fix C, the owner's ruling R-S1 (2026-11-30, "Wait, don't restart"): with a clean upload, Cloudflare falling
 * behind (a `lagging` verdict) is waited out, and the broadcast says its viewers' picture is delayed. No restart for up
 * to 3 minutes of that, then one ([LaggingCeiling], the owner's ceiling, 2026-12-01, tested in [LaggingCeilingTest]). A
 * `stalled` verdict restarts as before, but never within [Transitions.TRANSITION_QUIET_MS] of a lock, a wake or a focus
 * change: it waits for the window to pass and is judged again at the next look.
 */
class ViewersDelayedTest {
  private val masterUrl = Configs.PLAYBACK_URL + "?clientBandwidthHint=0.1"
  private val masterText = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3128000\nstream_720/video.m3u8\n"

  private fun media(head: Long) =
    "#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:${head - 2}\n" + (head - 2..head).joinToString("") { "#EXTINF:3.000,\ns$it.ts\n" }

  /** The playlist moves one 3 s segment every [every] looks: 1 keeps up (3 s a 2 s poll), 3 falls behind at 30 s a minute. */
  private class Driven(val rig: MachineRig) {
    var head = 100L
    var every = 1
    var frozen = false
    private var looks = 0

    fun next(): Long {
      looks += 1
      if (!frozen && looks % every == 0) head += 1
      return head
    }

    fun run(ms: Long, onStep: () -> Unit = {}) =
      rig.advance(ms) {
        if (rig.phase is Phase.Connecting && (rig.phase as Phase.Connecting).step is ConnectStep.Requested) rig.send(Input.Connected(rig.attempt!!))
        onStep()
      }

    fun runUntil(limitMs: Long, done: () -> Boolean) {
      val end = rig.mono + limitMs
      while (!done()) {
        check(rig.mono < end) { "not within $limitMs ms" }
        run(500)
      }
    }
  }

  private fun driven(): Driven {
    val rig = MachineRig()
    lateinit var driven: Driven
    rig.playlists = { url -> FetchResult.Body(if (url == masterUrl) masterText else media(driven.next())) }
    driven = Driven(rig)
    rig.live()
    return driven
  }

  private fun MachineRig.delayed(): Boolean = snapshot.broadcast!!.viewersDelayed

  @Test
  fun `a clean upload whose playlist falls behind is waited out - no restart, LIVE, and the picture reads delayed`() {
    val driven = driven()
    val rig = driven.rig
    driven.run(10_000)
    assertFalse(rig.delayed(), "keeping pace")
    driven.every = 3
    driven.runUntil(90_000) { rig.delayed() }
    driven.run(60_000)
    assertTrue(rig.delayed(), "still falling behind")
    assertEquals(emptyList(), rig.sent<Command.StartNewSession>(), "never restarted")
    assertEquals(emptyList(), rig.records("not-delivered"), "no verdict line: nothing was judged not delivered")
    assertIs<SnapshotState.Publishing>(rig.state, "LIVE, never TROUBLE: viewers still get the picture")
    assertEquals(Delivery.OK, rig.snapshot.delivery, "the playlist moves")
    val lines = rig.records("viewers-delayed")
    assertEquals(listOf("started"), lines.map { it.field("state") }, "one line when it starts")
    assertTrue((lines.single().field("lagGrowthMs") as Long) >= DeliveryWatch.LAG_GROWTH_LIMIT_MS)
  }

  @Test
  fun `once the playlist stops falling behind the delay is over, and the record says so`() {
    val driven = driven()
    val rig = driven.rig
    driven.every = 3
    driven.runUntil(90_000) { rig.delayed() }
    driven.every = 1
    driven.runUntil(30_000) { !rig.delayed() }
    assertEquals(listOf("started", "ended"), rig.records("viewers-delayed").map { it.field("state") })
    driven.every = 3
    driven.runUntil(120_000) { rig.delayed() }
    assertEquals(listOf("started", "ended", "started"), rig.records("viewers-delayed").map { it.field("state") }, "a second delay is said again")
    assertEquals(emptyList(), rig.sent<Command.StartNewSession>())
  }

  @Test
  fun `a lagging playlist on a link that failed lately is the phone's, and restarts as before`() {
    val driven = driven()
    val rig = driven.rig
    driven.every = 3
    driven.run(25_000)
    // A cut on sender drops, inside SessionMachine.POOR_UPLINK_MS of the verdict to come.
    rig.send(Input.Link(rig.attempt!!, LinkCounters(250_000, 400, 0, 3, 0, 20, 40, null)))
    assertTrue(rig.records("bitrate").isNotEmpty(), "the regulator cut")
    driven.runUntil(30_000) { rig.records("not-delivered").isNotEmpty() }
    assertEquals(NotDeliveredCause.LAGGING, rig.records("not-delivered").single().field("cause"))
    assertTrue(rig.sent<Command.StartNewSession>().isNotEmpty(), "restarted")
    assertFalse(rig.delayed(), "a not-delivered session is trouble, never a delay")
  }

  @Test
  fun `a stalled playlist inside 10 s of a lock is not restarted until the window has passed`() {
    val driven = driven()
    val rig = driven.rig
    driven.run(10_000)
    driven.frozen = true
    // Lock just before the 20 s stall verdict would come.
    driven.run(18_000)
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    val lockedAt = rig.mono
    driven.run(Transitions.TRANSITION_QUIET_MS - 1_000)
    assertEquals(emptyList(), rig.sent<Command.StartNewSession>(), "no restart inside the window")
    assertEquals(emptyList(), rig.records("not-delivered"), "nothing judged inside it either")
    assertTrue(rig.records("restart-held").isNotEmpty(), "the record says a verdict was held")
    assertEquals(NotDeliveredCause.STALLED, rig.records("restart-held").first().field("cause"))
    driven.runUntil(10_000) { rig.sent<Command.StartNewSession>().isNotEmpty() }
    assertTrue(rig.mono >= lockedAt + Transitions.TRANSITION_QUIET_MS, "restarted ${rig.mono - lockedAt} ms after the lock")
    assertEquals(NotDeliveredCause.STALLED, rig.records("not-delivered").single().field("cause"), "judged again after it")
  }

  @Test
  fun `every transition opens the window - a wake, a focus lost and a focus regained`() {
    for (transition in listOf(Transition.SCREEN_ON, Transition.FOCUS_LOST, Transition.FOCUS_GAINED)) {
      val driven = driven()
      val rig = driven.rig
      driven.run(10_000)
      driven.frozen = true
      driven.run(18_000)
      rig.send(Input.Transitioned(transition))
      driven.run(Transitions.TRANSITION_QUIET_MS - 1_000)
      assertEquals(emptyList(), rig.sent<Command.StartNewSession>(), "$transition")
    }
  }

  @Test
  fun `a second transition inside the window starts it again`() {
    val driven = driven()
    val rig = driven.rig
    driven.run(10_000)
    driven.frozen = true
    driven.run(18_000)
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    driven.run(8_000)
    rig.send(Input.Transitioned(Transition.SCREEN_ON))
    val wokeAt = rig.mono
    driven.run(Transitions.TRANSITION_QUIET_MS - 1_000)
    assertEquals(emptyList(), rig.sent<Command.StartNewSession>(), "the wake's own window holds it")
    driven.runUntil(10_000) { rig.sent<Command.StartNewSession>().isNotEmpty() }
    assertTrue(rig.mono >= wokeAt + Transitions.TRANSITION_QUIET_MS)
  }

  @Test
  fun `a restart waiting out its backoff is held while a transition's window is open`() {
    val driven = driven()
    val rig = driven.rig
    driven.frozen = true
    // The first verdict restarts at once; the second waits 4 s.
    driven.runUntil(120_000) { rig.records("not-delivered").size == 2 }
    assertEquals(4_000L, rig.records("not-delivered").last().field("retryMs"))
    val verdictAt = rig.mono
    rig.send(Input.Transitioned(Transition.FOCUS_LOST))
    driven.run(Transitions.TRANSITION_QUIET_MS - 1_000)
    assertEquals(1, rig.sent<Command.StartNewSession>().size, "due at ${verdictAt + 4_000}, held by the window")
    driven.runUntil(5_000) { rig.sent<Command.StartNewSession>().size == 2 }
    assertTrue(rig.mono >= verdictAt + Transitions.TRANSITION_QUIET_MS)
  }

  @Test
  fun `a transition with no broadcast held changes nothing, and a later broadcast starts with no window`() {
    val rig = MachineRig().paired()
    val before = rig.phase
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    assertEquals(before, rig.phase)
    rig.armed()
    assertEquals(null, rig.session.transitionAtMs)
  }

  @Test
  fun `the watch's lagging is held by a fetch with no evidence, and forgotten by a new session`() {
    val lagging = DeliveryWatch(Configs.PLAYBACK_URL).copy(lagging = true, pending = PlaylistRequest(7, masterUrl))
    assertTrue(lagging.fetched(7, FetchResult.Failed("timeout"), 1_000).first.lagging, "review M1: a failed fetch holds it")
    assertFalse(lagging.newSession().lagging)
    assertFalse(lagging.switched(1_000).lagging)
  }

  @Test
  fun `a delayed broadcast that goes into an outage is no longer said to be delayed`() {
    val driven = driven()
    val rig = driven.rig
    driven.every = 3
    driven.runUntil(90_000) { rig.delayed() }
    rig.send(Input.Dropped(rig.attempt!!, DropReason.ENDPOINT_CLOSED, null))
    assertFalse(rig.delayed(), "a reconnect's line is the outage's")
  }

  @Test
  fun `each new line's kind is in the allow-list, and each of its keys is plain or a scalar`() {
    val driven = driven()
    val rig = driven.rig
    driven.every = 3
    driven.runUntil(90_000) { rig.delayed() }
    driven.every = 1
    driven.runUntil(30_000) { !rig.delayed() }
    driven.frozen = true
    driven.run(18_000)
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    driven.run(9_000)
    val lines = rig.records("viewers-delayed") + rig.records("restart-held")
    assertEquals(setOf("viewers-delayed", "restart-held"), lines.map { it.kind }.toSet())
    val list = Shared.read("scrub/allow-list.json")
    val kinds = list.getJSONObject("kinds").keySet()
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val scalars = list.getJSONObject("scalars").keySet()
    val undecided =
      lines.flatMap { line ->
        listOfNotNull(line.kind.takeUnless { it in kinds }?.let { "kind $it" }) +
          line.fields.map { it.first }.filterNot { it in plain || it in scalars }.map { "${line.kind}.$it" }
      }
    assertEquals(emptyList(), undecided.distinct())
  }

  @Test
  fun `a lagging watch is no delay on an attempt still in its outage, or on a session already not delivered`() {
    val driven = driven()
    val rig = driven.rig
    driven.every = 3
    driven.runUntil(90_000) { rig.delayed() }
    val delayed = assertIs<Phase.OnAir>(rig.phase)
    assertTrue(Projection.viewersDelayed(delayed), "the rig's own delay")
    val held = Outage(Hold(Transport.SRT, 60_000, rig.mono - 2_000), ReconnectCause.VIDEO_STALLED)
    assertFalse(Projection.viewersDelayed(delayed.copy(outage = held)), "a reconnect's line is the outage's")
    val troubled = delayed.copy(session = delayed.session.copy(notDelivered = true))
    assertFalse(Projection.viewersDelayed(troubled), "a not-delivered session is trouble, never a delay")
    assertFalse(Projection.viewersDelayed(null))
  }

  @Test
  fun `the window is 10 s, and its edge is outside it`() {
    assertEquals(10_000L, Transitions.TRANSITION_QUIET_MS)
    assertFalse(Transitions.quiet(null, 5_000))
    assertTrue(Transitions.quiet(1_000, 1_000))
    assertTrue(Transitions.quiet(1_000, 10_999))
    assertFalse(Transitions.quiet(1_000, 11_000))
  }
}
