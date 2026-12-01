package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Review M3 (the controller's ruling): R-S1 holds a restart inside [Transitions.TRANSITION_QUIET_MS] of a transition, and
 * transitions that keep coming under 10 s apart would hold a real stall for good. A restart held for
 * [Transitions.HOLD_LIMIT_MS] in a row goes anyway, with one `restart-released {ms}` line, and the row holds nothing more,
 * a backoff wait included, until a window passes or the playlist is seen delivering; a row after that counts afresh.
 */
class HeldRestartTest {
  private val masterUrl = Configs.PLAYBACK_URL + "?clientBandwidthHint=0.1"
  private val masterText = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3128000\nstream_720/video.m3u8\n"

  private fun media(head: Long) =
    "#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:${head - 2}\n" + (head - 2..head).joinToString("") { "#EXTINF:3.000,\ns$it.ts\n" }

  /** A live rig whose playlist moves a segment a look until [frozen], with a transition every 8 s while [restless]. */
  private class Restless(val rig: MachineRig) {
    var head = 100L
    var frozen = false
    var restless = false
    private var nextTransitionMs = 0L
    private var lost = true

    fun next(): Long {
      if (!frozen) head += 1
      return head
    }

    fun run(ms: Long) =
      rig.advance(ms) {
        if (rig.phase is Phase.Connecting && (rig.phase as Phase.Connecting).step is ConnectStep.Requested) rig.send(Input.Connected(rig.attempt!!))
        if (restless && rig.mono >= nextTransitionMs) {
          rig.send(Input.Transitioned(if (lost) Transition.FOCUS_LOST else Transition.FOCUS_GAINED))
          lost = !lost
          nextTransitionMs = rig.mono + 8_000
        }
      }

    fun runUntil(limitMs: Long, done: () -> Boolean) {
      val end = rig.mono + limitMs
      while (!done()) {
        check(rig.mono < end) { "not within $limitMs ms" }
        run(500)
      }
    }
  }

  private fun restless(): Restless {
    val rig = MachineRig()
    lateinit var restless: Restless
    rig.playlists = { url -> FetchResult.Body(if (url == masterUrl) masterText else media(restless.next())) }
    restless = Restless(rig)
    rig.live()
    return restless
  }

  @Test
  fun `a stall held by transitions under 10 s apart restarts after 30 s of holding, with one line`() {
    val restless = restless()
    val rig = restless.rig
    restless.run(10_000)
    restless.restless = true
    restless.frozen = true
    restless.runUntil(40_000) { rig.records("restart-held").isNotEmpty() }
    val heldAt = rig.mono
    restless.runUntil(Transitions.HOLD_LIMIT_MS + 5_000) { rig.sent<Command.StartNewSession>().isNotEmpty() }
    val heldMs = rig.mono - heldAt
    assertTrue(heldMs >= Transitions.HOLD_LIMIT_MS, "held $heldMs ms")
    assertTrue(heldMs < Transitions.HOLD_LIMIT_MS + 2_500, "released at the first look after 30 s: $heldMs ms")
    val released = rig.records("restart-released")
    assertEquals(1, released.size)
    assertTrue((released.single().field("ms") as Long) >= Transitions.HOLD_LIMIT_MS)
    assertEquals(NotDeliveredCause.STALLED, rig.records("not-delivered").single().field("cause"), "judged as it would be")
    // Transitions go on: the next session's verdict is not held again, and the row says nothing more.
    val heldBefore = rig.records("restart-held").size
    restless.runUntil(60_000) { rig.sent<Command.StartNewSession>().size > 1 }
    assertEquals(heldBefore, rig.records("restart-held").size, "nothing held after the release")
    assertEquals(1, rig.records("restart-released").size, "one line for the row")
  }

  @Test
  fun `a restart waiting out its backoff, held by transitions, goes after 30 s of holding`() {
    val restless = restless()
    val rig = restless.rig
    restless.frozen = true
    // The first verdict restarts at once; the second waits 4 s.
    restless.runUntil(120_000) { rig.records("not-delivered").size == 2 }
    val dueAt = rig.mono + 4_000
    restless.restless = true
    restless.runUntil(Transitions.HOLD_LIMIT_MS + 10_000) { rig.sent<Command.StartNewSession>().size == 2 }
    val heldMs = rig.mono - dueAt
    assertTrue(heldMs in Transitions.HOLD_LIMIT_MS until Transitions.HOLD_LIMIT_MS + 1_000, "held $heldMs ms from its due time")
    assertEquals(1, rig.records("restart-released").size)
    // Transitions go on: the third verdict is judged at once and its 8 s wait is not held again.
    val heldBefore = rig.records("restart-held").size
    restless.runUntil(120_000) { rig.records("not-delivered").size == 3 }
    val thirdDueAt = rig.mono + 8_000
    restless.runUntil(Transitions.HOLD_LIMIT_MS + 10_000) { rig.sent<Command.StartNewSession>().size == 3 }
    assertTrue(rig.mono - thirdDueAt < 1_000, "went ${rig.mono - thirdDueAt} ms after its due time")
    assertEquals(heldBefore, rig.records("restart-held").size)
    assertEquals(1, rig.records("restart-released").size, "one line for the row")
  }

  @Test
  fun `a verdict held 30 s is judged with its backoff wait, which is not held again`() {
    val restless = restless()
    val rig = restless.rig
    restless.frozen = true
    // The first verdict restarts at once; the next waits 4 s once judged.
    restless.runUntil(120_000) { rig.records("not-delivered").size == 1 }
    restless.restless = true
    restless.runUntil(60_000) { rig.records("restart-held").isNotEmpty() }
    val heldAt = rig.mono
    restless.runUntil(Transitions.HOLD_LIMIT_MS + 10_000) { rig.records("not-delivered").size == 2 }
    assertTrue(rig.mono - heldAt >= Transitions.HOLD_LIMIT_MS)
    val judgedAt = rig.mono
    restless.runUntil(10_000) { rig.sent<Command.StartNewSession>().size == 2 }
    assertTrue(rig.mono - judgedAt < 4_000 + 1_000, "its 4 s wait went at its time: ${rig.mono - judgedAt} ms")
    assertEquals(1, rig.records("restart-released").size)
  }

  @Test
  fun `holding starts again after a look with nothing to hold`() {
    val restless = restless()
    val rig = restless.rig
    restless.run(10_000)
    restless.restless = true
    restless.frozen = true
    restless.runUntil(40_000) { rig.records("restart-held").isNotEmpty() }
    restless.run(15_000)
    // The playlist moves again: nothing is held, though transitions go on.
    restless.frozen = false
    restless.run(25_000)
    val heldBefore = rig.records("restart-held").size
    restless.frozen = true
    restless.runUntil(40_000) { rig.records("restart-held").size > heldBefore }
    val heldAt = rig.mono
    assertEquals(emptyList(), rig.sent<Command.StartNewSession>(), "a new hold, not the old one's 30 s")
    restless.runUntil(Transitions.HOLD_LIMIT_MS + 5_000) { rig.sent<Command.StartNewSession>().isNotEmpty() }
    assertTrue(rig.mono - heldAt >= Transitions.HOLD_LIMIT_MS, "${rig.mono - heldAt} ms")
  }

  @Test
  fun `a window that passes on its own restarts as before, with no release line`() {
    val restless = restless()
    val rig = restless.rig
    restless.run(10_000)
    restless.frozen = true
    restless.run(18_000)
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    restless.runUntil(20_000) { rig.sent<Command.StartNewSession>().isNotEmpty() }
    assertTrue(rig.records("restart-held").isNotEmpty())
    assertEquals(emptyList(), rig.records("restart-released"))
  }

  @Test
  fun `holding - clear outside a window, held inside it, and released once held 30 s in a row`() {
    val session = (restless().rig.phase as Phase.OnAir).session.copy(transitionAtMs = 100_000)
    assertEquals(Holding.CLEAR, Transitions.holding(session.copy(holdingSinceMs = 50_000), 110_000), "the window's edge")
    assertEquals(Holding.HELD, Transitions.holding(session, 105_000), "a first hold")
    assertEquals(Holding.HELD, Transitions.holding(session.copy(holdingSinceMs = 75_001), 105_000))
    assertEquals(Holding.RELEASED, Transitions.holding(session.copy(holdingSinceMs = 75_000), 105_000), "30 s in a row")
    assertEquals(75_000L, Transitions.held(session.copy(holdingSinceMs = 75_000), 105_000).holdingSinceMs, "a row keeps its start")
    assertEquals(105_000L, Transitions.held(session, 105_000).holdingSinceMs, "a first hold starts one")
    val row = session.copy(holdingSinceMs = 75_000)
    val (released, line) = Transitions.freed(row, Holding.RELEASED, 105_000)
    assertEquals(listOf(Command.Record(RecordEntry("restart-released", listOf("ms" to 30_000L)))), line)
    assertEquals(row.copy(holdReleased = true), released, "the row goes on, released")
    assertEquals(released to emptyList(), Transitions.freed(released, Holding.RELEASED, 110_000), "said once")
    assertEquals(session.copy(holdingSinceMs = null, holdReleased = false), Transitions.freed(released, Holding.CLEAR, 120_000).first, "a window passed")
    assertEquals(5_000L, Transitions.leftMs(session, 105_000))
  }

  @Test
  fun `a tick outside every window ends the row, and one inside it with nothing due keeps it`() {
    val rig = restless().rig
    val phase = rig.phase as Phase.OnAir
    val row = phase.session.copy(holdingSinceMs = rig.mono - 25_000)
    val outside = phase.copy(session = row.copy(transitionAtMs = rig.mono - 20_000), restartAtMs = null)
    val (cleared, gone) = Deliveries.waited(outside, rig.now)
    assertEquals(null, gone)
    assertEquals(null, cleared.session.holdingSinceMs)
    val inside = phase.copy(session = row.copy(transitionAtMs = rig.mono - 1_000), restartAtMs = null)
    assertEquals(rig.mono - 25_000, Deliveries.waited(inside, rig.now).first.session.holdingSinceMs)
    val ranOut = phase.copy(session = row.copy(transitionAtMs = rig.mono - 1_000, holdingSinceMs = rig.mono - 40_000), restartAtMs = null)
    val (kept, none) = Deliveries.waited(ranOut, rig.now)
    assertEquals(null, none, "nothing due, nothing goes")
    assertEquals(rig.mono - 40_000, kept.session.holdingSinceMs, "a row that ran out waits for its restart, which it releases")
  }

  @Test
  fun `the limit is 30 s, and its line is in the allow-list with plain keys`() {
    assertEquals(30_000L, Transitions.HOLD_LIMIT_MS)
    val list = Shared.read("scrub/allow-list.json")
    assertTrue(list.getJSONObject("kinds").has("restart-released"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    assertTrue("ms" in plain)
  }
}
