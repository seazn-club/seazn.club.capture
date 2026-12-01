package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Review I1, the owner's ruling (2026-12-01, "Restart after 3 min (Rec)", after F-P5-13): R-S1 waits out a clean-link
 * lag, but the delayed word that holds for [LaggingCeiling.LAGGING_CEILING_MS] outside every transition window restarts
 * the link once, through the normal restart path, with one `lagging-ceiling {ms}` line. The count follows the word, not
 * the raw `lagging` verdict: a drip of 10–20 s a minute holds the word with no verdict, and still restarts (pre-merge
 * item 1). The word ending (growth under 10 s, its hysteresis exit), or a transition's window, starts the count again; a
 * look whose growth dips under 20 s while the word holds does not (round 3, the controller's). After the restart it
 * starts from zero.
 */
class LaggingCeilingTest {
  private val masterUrl = Configs.PLAYBACK_URL + "?clientBandwidthHint=0.1"
  private val masterText = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3128000\nstream_720/video.m3u8\n"

  private fun media(head: Long) =
    "#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:${head - 2}\n" + (head - 2..head).joinToString("") { "#EXTINF:3.000,\ns$it.ts\n" }

  /**
   * The playlist moves one 3 s segment every [every] looks: 1 keeps up, 3 falls behind at 30 s a minute. With [perLook]
   * set it moves that many segments a look instead, accumulated: 39.5/90 falls behind at 20.5 s a minute, which the 3 s
   * segments' sawtooth puts either side of the 20 s limit.
   */
  private class Driven(val rig: MachineRig) {
    var head = 100L
    var every = 1
    var perLook: Double? = null
    private var looks = 0
    private var owed = 0.0

    fun next(): Long {
      looks += 1
      val rate = perLook
      if (rate == null) {
        if (looks % every == 0) head += 1
      } else {
        owed += rate
        while (owed >= 1.0) {
          head += 1
          owed -= 1.0
        }
      }
      return head
    }

    fun run(ms: Long) =
      rig.advance(ms) {
        if (rig.phase is Phase.Connecting && (rig.phase as Phase.Connecting).step is ConnectStep.Requested) rig.send(Input.Connected(rig.attempt!!))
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

  private fun MachineRig.restarts() = sent<Command.StartNewSession>().size

  /** Falls behind at 30 s a minute until the delayed word has started [starts] times; when it last started. */
  private fun Driven.lagging(starts: Int = 1): Long {
    every = 3
    runUntil(90_000) { rig.records("viewers-delayed").count { it.field("state") == "started" } == starts }
    return rig.mono
  }

  @Test
  fun `a clean-link lag that stands 3 minutes restarts the link once, with one line`() {
    val driven = driven()
    val rig = driven.rig
    val startedAt = driven.lagging()
    driven.run(LaggingCeiling.LAGGING_CEILING_MS - 5_000)
    assertEquals(0, rig.restarts(), "waited out under 3 minutes (R-S1)")
    driven.runUntil(15_000) { rig.restarts() == 1 }
    // The count is the delayed word's: it starts at the look the word starts, and a look whose growth dips under 20 s
    // while the word holds (the playlist's 3 s sawtooth) does not start it again, so it goes at the first measured look
    // 3 minutes on: within one 2 s poll, which the rig's 500 ms steps see.
    val ms = rig.mono - startedAt
    assertTrue(ms >= LaggingCeiling.LAGGING_CEILING_MS && ms < LaggingCeiling.LAGGING_CEILING_MS + 3_000, "went at $ms ms")
    val line = rig.records("lagging-ceiling").single()
    assertTrue((line.field("ms") as Long) >= LaggingCeiling.LAGGING_CEILING_MS)
    assertEquals(NotDeliveredCause.LAGGING, rig.records("not-delivered").single().field("cause"), "the normal restart path")
  }

  @Test
  fun `after the restart the count starts again from zero`() {
    val driven = driven()
    val rig = driven.rig
    driven.lagging()
    driven.runUntil(LaggingCeiling.LAGGING_CEILING_MS + 5_000) { rig.restarts() == 1 }
    val firedAt = rig.mono
    driven.runUntil(2 * LaggingCeiling.LAGGING_CEILING_MS) { rig.restarts() == 2 }
    assertTrue(rig.mono - firedAt >= LaggingCeiling.LAGGING_CEILING_MS, "${rig.mono - firedAt} ms after the first")
    assertEquals(2, rig.records("lagging-ceiling").size)
  }

  @Test
  fun `the delayed word ending starts the count again`() {
    val driven = driven()
    val rig = driven.rig
    driven.lagging()
    driven.run(120_000)
    driven.every = 1
    driven.runUntil(90_000) { rig.records("viewers-delayed").size == 2 }
    assertEquals(0, rig.restarts())
    val restartedAt = driven.lagging(starts = 2)
    driven.runUntil(2 * LaggingCeiling.LAGGING_CEILING_MS) { rig.restarts() == 1 }
    assertTrue(rig.mono - restartedAt >= LaggingCeiling.LAGGING_CEILING_MS, "${rig.mono - restartedAt} ms after it lagged again")
  }

  @Test
  fun `a drip at about 20 s a minute, whose looks dip under 20 s while the word holds, restarts at 3 minutes`() {
    val driven = driven()
    val rig = driven.rig
    driven.perLook = 39.5 / 90
    driven.runUntil(120_000) { rig.records("viewers-delayed").isNotEmpty() }
    val startedAt = rig.mono
    var dips = 0
    driven.runUntil(LaggingCeiling.LAGGING_CEILING_MS + 30_000) {
      val growth = (rig.phase as? Phase.OnAir)?.session?.delivery?.lagGrowthMs
      if (rig.restarts() == 0 && growth != null && growth < DeliveryWatch.LAG_GROWTH_LIMIT_MS) dips += 1
      rig.restarts() == 1
    }
    assertTrue(dips > 0, "the drip's looks dipped under 20 s while the word held")
    assertEquals("started", rig.records("viewers-delayed").first().field("state"))
    assertEquals(1, rig.records("viewers-delayed").count { it.field("state") == "started" }, "delayed throughout, until the restart")
    assertTrue(rig.mono - startedAt < LaggingCeiling.LAGGING_CEILING_MS + 15_000, "${rig.mono - startedAt} ms after the word")
    assertEquals(1, rig.records("lagging-ceiling").size)
  }

  /** 1.5 s of media a 2 s look: 15 s a minute behind, inside the word's 10–20 s band, so no raw verdict once settled. */
  private val DRIP_15_S_A_MINUTE = 0.5

  @Test
  fun `a drip at 10 to 20 s a minute holds the word with no lagging verdict, and restarts once 3 minutes after the word starts`() {
    val driven = driven()
    val rig = driven.rig
    val startedAt = driven.lagging()
    driven.perLook = DRIP_15_S_A_MINUTE
    driven.runUntil(LaggingCeiling.LAGGING_CEILING_MS + 15_000) { rig.restarts() == 1 }
    val ms = rig.mono - startedAt
    assertTrue(ms >= LaggingCeiling.LAGGING_CEILING_MS - 500 && ms < LaggingCeiling.LAGGING_CEILING_MS + 3_000, "went at $ms ms")
    val restart = rig.records("not-delivered").single()
    assertEquals(NotDeliveredCause.LAGGING, restart.field("cause"), "the normal restart path")
    val growth = restart.field("lagGrowthMs") as Long
    assertTrue(growth >= DeliveryWatch.LAG_CLEAR_MS && growth < DeliveryWatch.LAG_GROWTH_LIMIT_MS, "the word's growth, under a verdict's 20 s: $growth")
    assertEquals(1, rig.records("lagging-ceiling").size)
    assertEquals(1, rig.records("viewers-delayed").count { it.field("state") == "started" }, "delayed throughout, until the restart")
    driven.run(2 * LaggingCeiling.LAGGING_CEILING_MS)
    assertEquals(1, rig.restarts(), "once: the new connection's drip never reaches the word again")
  }

  @Test
  fun `after a transition's window the word alone starts the count again, with no lagging verdict`() {
    val driven = driven()
    val rig = driven.rig
    driven.lagging()
    driven.perLook = DRIP_15_S_A_MINUTE
    driven.run(90_000)
    val watch = (rig.phase as Phase.OnAir).session.delivery
    assertTrue(watch.lagging && watch.lagGrowthMs!! < DeliveryWatch.LAG_GROWTH_LIMIT_MS, "the word holds under 20 s of growth")
    rig.send(Input.Transitioned(Transition.FOCUS_GAINED))
    val windowEnd = rig.mono + Transitions.TRANSITION_QUIET_MS
    driven.runUntil(LaggingCeiling.LAGGING_CEILING_MS + 30_000) { rig.restarts() == 1 }
    val ms = rig.mono - windowEnd
    assertTrue(ms >= LaggingCeiling.LAGGING_CEILING_MS && ms < LaggingCeiling.LAGGING_CEILING_MS + 3_000, "${ms} ms after the window")
  }

  @Test
  fun `a transition's window starts the count again`() {
    val driven = driven()
    val rig = driven.rig
    driven.lagging()
    driven.run(150_000)
    rig.send(Input.Transitioned(Transition.SCREEN_ON))
    val windowEnd = rig.mono + Transitions.TRANSITION_QUIET_MS
    driven.runUntil(2 * LaggingCeiling.LAGGING_CEILING_MS) { rig.restarts() == 1 }
    assertTrue(rig.mono - windowEnd >= LaggingCeiling.LAGGING_CEILING_MS, "${rig.mono - windowEnd} ms after the window")
  }

  @Test
  fun `the count follows the word - a failed fetch leaves it, and a measured look ends it only once the word is off`() {
    val lagging = (driven().rig.phase as Phase.OnAir).session.copy(laggingSinceMs = 1_000)
    val worded = lagging.copy(delivery = lagging.delivery.copy(lagging = true))
    assertEquals(1_000L, LaggingCeiling.counted(lagging, measured = false, nowMs = 50_000).laggingSinceMs, "a look with no evidence")
    assertEquals(1_000L, LaggingCeiling.counted(worded, measured = true, nowMs = 50_000).laggingSinceMs, "the word holds: a row keeps its start")
    assertEquals(null, LaggingCeiling.counted(lagging, measured = true, nowMs = 50_000).laggingSinceMs, "the word is off")
    val unstarted = worded.copy(laggingSinceMs = null)
    assertEquals(50_000L, LaggingCeiling.counted(unstarted, measured = true, nowMs = 50_000).laggingSinceMs, "the word starts it")
    assertEquals(50_000L, LaggingCeiling.counted(unstarted, measured = false, nowMs = 50_000).laggingSinceMs, "at any look the word holds")
    assertEquals(null, LaggingCeiling.counted(worded.copy(transitionAtMs = 45_000), measured = true, nowMs = 50_000).laggingSinceMs, "a window")
    assertEquals(false, LaggingCeiling.due(lagging, 180_999))
    assertEquals(true, LaggingCeiling.due(lagging, 181_000))
  }

  @Test
  fun `the verdict judged is the watch's own, else the ceiling's - due, the word holding, at a measured look`() {
    val onAir = (driven().rig.phase as Phase.OnAir).session
    val watch = onAir.delivery.copy(lags = listOf(LagPoint(0, 1_000), LagPoint(60_000, 16_000)), sinceAdvanceMs = 2_000, lagging = true)
    val due = onAir.copy(delivery = watch, laggingSinceMs = 1_000)
    val ceiling = NotDelivered(NotDeliveredCause.LAGGING, 2_000, 15_000)
    assertEquals(ceiling, LaggingCeiling.verdict(due, null, measured = true, nowMs = 181_000))
    assertEquals(null, LaggingCeiling.verdict(due, null, measured = false, nowMs = 181_000), "a look with no evidence")
    assertEquals(null, LaggingCeiling.verdict(due.copy(delivery = watch.copy(lagging = false)), null, measured = true, nowMs = 181_000), "the word is off")
    assertEquals(null, LaggingCeiling.verdict(due, null, measured = true, nowMs = 180_999), "not yet due")
    assertEquals(null, LaggingCeiling.verdict(due.copy(laggingSinceMs = null), null, measured = true, nowMs = 181_000), "no count")
    val stalled = NotDelivered(NotDeliveredCause.STALLED, 20_000, 15_000)
    assertEquals(stalled, LaggingCeiling.verdict(due, stalled, measured = true, nowMs = 181_000), "a stall is its own cause")
    val lag = NotDelivered(NotDeliveredCause.LAGGING, 2_000, 25_000)
    assertEquals(lag, LaggingCeiling.verdict(due.copy(laggingSinceMs = null), lag, measured = true, nowMs = 181_000), "the watch's own")
  }

  @Test
  fun `the line is a lagging verdict's with the ceiling due, and no other`() {
    val due = (driven().rig.phase as Phase.OnAir).session.copy(laggingSinceMs = 1_000)
    val lag = NotDelivered(NotDeliveredCause.LAGGING, 0, 25_000)
    val line = listOf(Command.Record(RecordEntry("lagging-ceiling", listOf("ms" to 180_000L))))
    assertEquals(line, LaggingCeiling.lines(due, lag, 181_000))
    assertEquals(emptyList(), LaggingCeiling.lines(due, lag, 180_999), "not yet due: a failing own link's lagging verdict")
    val stalled = NotDelivered(NotDeliveredCause.STALLED, 20_000, null)
    assertEquals(emptyList(), LaggingCeiling.lines(due, stalled, 181_000), "a stall after 3 minutes of lag is a stall")
    assertEquals(emptyList(), LaggingCeiling.lines(due.copy(laggingSinceMs = null), lag, 181_000))
  }

  @Test
  fun `the ceiling is 3 minutes, and its line is in the allow-list with plain keys`() {
    assertEquals(180_000L, LaggingCeiling.LAGGING_CEILING_MS)
    val list = Shared.read("scrub/allow-list.json")
    assertTrue(list.getJSONObject("kinds").has("lagging-ceiling"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    assertTrue("ms" in plain)
  }
}
