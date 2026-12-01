package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N64 (a): R-0ZXK's GL thread blocked in `dequeueBuffer` at a stall restart, and every restart after it waited behind it
 * on that thread: 50 restarts in 3 min, each `no-first-frame`, until the hold ran out. A restart stops the stream and
 * starts it again on the streamer held, so it never reached the stuck thread; an unpair and a pair, a new streamer, did.
 * So a stall rebuild that comes after an attempt rebuilt for no first frame, with no frame since, is a whole one
 * ([Command.Rebuild.whole]): the capture releases the streamer and builds it afresh. Any other rebuild stays cheap.
 */
class WedgeRebuildTest {
  /** When each whole rebuild was sent, by rig, to the 500 ms step. */
  private val wholeTimes = mutableMapOf<MachineRig, MutableList<Long>>()

  /** Every new attempt connects at once; encoded frames flow while [feeding]. */
  private fun MachineRig.run(ms: Long, feeding: Boolean) =
    advance(ms, feeding = feeding) {
      val connecting = phase as? Phase.Connecting
      if (connecting?.step is ConnectStep.Requested) send(Input.Connected(attempt!!))
      val times = wholeTimes.getOrPut(this) { mutableListOf() }
      while (times.size < sent<Command.Rebuild>().count { it.whole }) times += mono
    }

  private fun MachineRig.wholeAt(): List<Long> = wholeTimes[this].orEmpty()

  /** Runs with no frames until the [count]th stall rebuild; fails after a minute with none. */
  private fun MachineRig.stallsUntil(count: Int) {
    val cap = mono + 60_000
    while (records("video-stalled").size < count) {
      check(mono < cap) { "${records("video-stalled").size} stalls of $count" }
      run(500, feeding = false)
    }
  }

  private fun MachineRig.causes(): List<String> = records("video-stalled").map { (it.field("cause") as Wire).wire }

  private fun MachineRig.wholes(): List<Boolean> = sent<Command.Rebuild>().map { it.whole }

  @Test
  fun `R-0ZXK's shape - a stall, then no first frame twice - the second no-first-frame rebuild is whole`() {
    val rig = MachineRig().live()
    rig.stallsUntil(3)
    assertEquals(listOf("no-video", "no-first-frame", "no-first-frame"), rig.causes())
    assertEquals(listOf(false, false, true), rig.wholes(), "the stall and the first no-first-frame stay cheap")
  }

  @Test
  fun `a whole rebuild that did not help is tried again 30 s on, cheap ones between - and a frame makes the next stall cheap`() {
    val rig = MachineRig().live()
    rig.stallsUntil(4)
    assertEquals(listOf(false, false, true, false), rig.wholes(), "the stall straight after a whole one is cheap")
    val first = rig.wholeAt().single()
    while (rig.wholeAt().size < 2) rig.stallsUntil(rig.records("video-stalled").size + 1)
    val gap = rig.wholeAt()[1] - first
    assertTrue(gap in 30_000L until 37_000L, "the next whole one at the first stall 30 s on: $gap")
    rig.run(2_000, feeding = true)
    assertFalse(rig.session.firstFrameMissed, "a frame clears it")
    rig.stallsUntil(rig.records("video-stalled").size + 1)
    assertEquals("no-video", rig.causes().last())
    assertEquals(false, rig.wholes().last(), "a picture that stops after frames came back is a cheap rebuild")
  }

  /**
   * Review minor 6: before the first frame of a broadcast there is no hold ([Transports.outageFor]), so a streamer that
   * never gives a first frame was released and built afresh at every stall, one first-frame grace and a connect apart
   * (about 6 s), for as long as the operator waited. The first whole rebuild goes at once (R-0ZXK's stuck thread needs one);
   * each after it waits 30 s, then 60, 120 and 240 s, from the last (S1's below-floor ladder), and the stalls between are
   * cheap rebuilds, as before N64.
   */
  @Test
  fun `before the first live frame, whole rebuilds back off - at once, then 30, 60, 120 and 240 s apart`() {
    val rig = MachineRig().armed()
    rig.ready()
    rig.send(Input.Connected(rig.attempt!!))
    rig.run(600_000, feeding = false)
    assertEquals(null, rig.session.liveSinceEpochMs, "never live: no hold ends it")
    val at = rig.wholeAt()
    val gaps = at.zipWithNext { a, b -> b - a }
    val waits = listOf(30_000L, 60_000, 120_000, 240_000)
    assertEquals(waits.size, gaps.size, "five whole rebuilds in 10 min, not one every 6 s: $at")
    for ((gap, wait) in gaps.zip(waits)) assertTrue(gap - wait in 0L until 7_000L, "a gap of $gap for a wait of $wait: $gaps")
    assertTrue(rig.sent<Command.Rebuild>().size > 60, "a cheap rebuild at every stall between: ${rig.sent<Command.Rebuild>().size}")
  }

  @Test
  fun `a frame starts the back-off again - the next run of misses rebuilds whole at its second, not 30 s later`() {
    val rig = MachineRig().live()
    rig.stallsUntil(3) // no-video, no-first-frame, no-first-frame (whole)
    rig.run(2_000, feeding = true)
    val before = rig.wholeAt().size
    rig.stallsUntil(6) // no-video, no-first-frame, no-first-frame
    assertEquals(before + 1, rig.wholeAt().size, "whole again at the second miss, though under 30 s from the last")
    assertEquals(true, rig.wholes().last())
  }

  @Test
  fun `one no-first-frame followed by frames is forgotten - the next needs a second in a row`() {
    val rig = MachineRig().live()
    rig.stallsUntil(2) // no-video, then no-first-frame
    rig.run(2_000, feeding = true)
    rig.stallsUntil(5) // no-video, no-first-frame, no-first-frame
    assertEquals(listOf("no-video", "no-first-frame", "no-video", "no-first-frame", "no-first-frame"), rig.causes())
    assertEquals(listOf(false, false, false, false, true), rig.wholes())
  }

  @Test
  fun `the whole-rebuild numbers - at once, then 30, 60, 120 and 240 s, staying at 240`() {
    assertEquals(listOf(0L, 30_000, 60_000, 120_000, 240_000, 240_000), (1..6).map { WholeRebuilds.waitMs(it) })
  }

  /**
   * Review minor 6: a failed camera reopen's own rebuild (cause no-video) ends the run of misses but not the spacing; the
   * frames after it do, so a new run of misses is whole at its second, though under 30 s after the last whole one.
   */
  @Test
  fun `frames after a failed reopen's rebuild start the spacing again`() {
    val rig = MachineRig().live()
    rig.stallsUntil(3) // no-video, no-first-frame, no-first-frame (whole)
    rig.send(Input.CameraContended)
    rig.send(Input.CameraReleased)
    rig.send(Input.CameraReopened(ok = false)) // the reopen's rebuild, cheap: inside the 30 s
    assertEquals(listOf(false, false, true, false), rig.wholes())
    assertFalse(rig.session.firstFrameMissed, "a rebuild for another cause")
    rig.run(2_000, feeding = true)
    val last = rig.wholeAt().single()
    rig.stallsUntil(7) // the reopen's, then no-video, no-first-frame, no-first-frame
    assertEquals(listOf("no-video", "no-first-frame", "no-first-frame"), rig.causes().takeLast(3))
    assertEquals(true, rig.wholes().last(), "whole at the second miss")
    assertTrue(rig.wholeAt().last() - last < 30_000, "under 30 s after the last whole one")
  }

  @Test
  fun `a drop between keeps it - only a frame clears it`() {
    val rig = MachineRig().live()
    rig.stallsUntil(2) // no-video, then no-first-frame: the next attempt connects
    rig.run(500, feeding = false)
    val held = rig.attempt!!
    rig.send(Input.Dropped(held, DropReason.ENDPOINT_CLOSED, null))
    assertTrue(rig.session.firstFrameMissed, "a drop is no frame")
    rig.stallsUntil(3)
    assertTrue(rig.sent<Command.Connect>().any { it.attemptId > held }, "the drop's retry was a plain connect")
    assertEquals(listOf(false, false, true), rig.wholes(), "the stall after the drop's retry is whole")
  }

  @Test
  fun `a below-floor rebuild is cheap`() {
    val slow = MachineRig().live()
    while (slow.records("video-stalled").isEmpty()) slow.advance(500, videoPerStep = 4)
    assertEquals(listOf("below-floor"), slow.causes())
    assertEquals(listOf(false), slow.wholes())
  }
}
