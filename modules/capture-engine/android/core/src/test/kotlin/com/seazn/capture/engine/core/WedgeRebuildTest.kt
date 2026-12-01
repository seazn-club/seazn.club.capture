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
  /** Every new attempt connects at once; encoded frames flow while [feeding]. */
  private fun MachineRig.run(ms: Long, feeding: Boolean) =
    advance(ms, feeding = feeding) {
      val connecting = phase as? Phase.Connecting
      if (connecting?.step is ConnectStep.Requested) send(Input.Connected(attempt!!))
    }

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
  fun `every rebuild after it is whole too, until a frame comes - then the next stall is cheap again`() {
    val rig = MachineRig().live()
    rig.stallsUntil(4)
    assertEquals(listOf(false, false, true, true), rig.wholes(), "a whole rebuild that did not help is tried again")
    rig.run(2_000, feeding = true)
    assertFalse(rig.session.firstFrameMissed, "a frame clears it")
    rig.stallsUntil(5)
    assertEquals("no-video", rig.causes().last())
    assertEquals(false, rig.wholes().last(), "a picture that stops after frames came back is a cheap rebuild")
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
