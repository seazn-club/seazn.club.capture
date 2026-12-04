package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.adapter.AttemptSignals
import com.seazn.capture.engine.adapter.CameraAvailability
import com.seazn.capture.engine.adapter.KeyFrameCause
import com.seazn.capture.engine.adapter.KeyFrameState
import com.seazn.capture.engine.adapter.KeyFrames
import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.EndReason
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Side
import com.seazn.capture.engine.core.Transition
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N76 (R-60ES, 2026-12-04): the phone sent every byte, yet Cloudflare's recording lost about a GOP and a half at a lock
 * and at Home, and its last 1.5–3.2 s at each Stop. The hypothesis, to be proved on a device: Cloudflare keeps whole
 * GOPs, dropping one whose frames came disrupted and the last when it is incomplete. So a broadcast's Stop asks the
 * encoder for a keyframe and waits, at most 300 ms, for it to be written past the endpoint before the stop (and N75's
 * drain); a lost focus or a screen going off asks at once, a return 2 s later; edge asks are 1 s apart. Every ask is a
 * `keyframe` line, written as a line about the broadcast (BridgeCore gives it the broadcast's sid), since a Stop's comes
 * after the machine's `ended`. The machine's Stop is immediate: only the capture's own queue waits.
 */
@OptIn(ExperimentalCoroutinesApi::class) // advanceUntilIdle, advanceTimeBy and runCurrent
class CaptureRunKeyFrameTest : CaptureRunTestKit() {
  /** A scene on the test's virtual clock, so the line's `ms` and the 1 s spacing read virtual time. */
  private fun TestScope.onAir(attempt: Int = 1): Scene {
    val parts = FakeParts()
    val told = Told()
    val cameras = CameraAvailability()
    val run = CaptureRun(parts, AttemptSignals(), cameras, told.calls(), { Side.LEFT }, queueScope(), monoMs = { testScheduler.currentTime })
    val s = Scene(parts, told, cameras, run)
    run.open(request)
    advanceUntilIdle()
    does(s, connect(attempt))
    parts.log.clear()
    parts.logKeyFrames = true
    return s
  }

  private fun Scene.stops() = parts.log.filter { it.startsWith("keyframe") || it.startsWith("stop") }

  @Test
  fun `a Stop asks for a keyframe and waits for it to be written past the endpoint before the stop drains`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = 40
      does(s, Command.StopBroadcast)
      assertEquals(listOf("keyframe", "keyframe written", "stop 1", "stop done"), s.stops())
      assertEquals(listOf(true), s.parts.drains, "the stop still drains (N75)")
      assertEquals(listOf(KeyFrames.entry(KeyFrameCause.STOP, KeyFrameState.WRITTEN, 40)), s.told.endLines)
      assertEquals(emptyList(), s.told.reports.filterIsInstance<Input.Dropped>(), "the stop was asked: its close is no drop")
    }

  @Test
  fun `a keyframe never written holds the stop 300 ms at most, then the stop goes`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = null // an encoder that stalled
      s.run.execute(Command.StopBroadcast)
      runCurrent()
      advanceTimeBy(KeyFrames.STOP_WAIT_MS - 1)
      runCurrent()
      assertEquals(listOf("keyframe"), s.stops(), "still waiting at 299 ms")
      advanceTimeBy(1)
      runCurrent()
      assertEquals(listOf("keyframe", "stop 1"), s.stops(), "stopped at 300 ms")
      advanceUntilIdle()
      assertEquals(listOf(KeyFrames.entry(KeyFrameCause.STOP, KeyFrameState.UNSEEN, 300)), s.told.endLines)
      assertEquals(listOf(true), s.parts.drains)
    }

  @Test
  fun `an endpoint that closes during the Stop's wait is the Stop's close, never a drop`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = null
      s.run.execute(Command.StopBroadcast)
      runCurrent()
      s.parts.farEndCloses()
      advanceUntilIdle()
      assertEquals(emptyList(), s.told.reports.filterIsInstance<Input.Dropped>())
    }

  @Test
  fun `no encoder to ask - the stop goes at once, said as refused`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameRefused = true
      does(s, Command.StopBroadcast)
      assertEquals(listOf("keyframe refused", "stop 1", "stop done"), s.stops())
      assertEquals(listOf(KeyFrames.entry(KeyFrameCause.STOP, KeyFrameState.REFUSED, 0)), s.told.endLines)
    }

  @Test
  fun `an End asks as a Stop does, before the release`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = 25
      does(s, Command.End(EndReason.OPERATOR_STOPPED))
      assertEquals(listOf("keyframe", "keyframe written", "stop 1", "stop done"), s.stops())
      assertEquals(listOf(KeyFrames.entry(KeyFrameCause.STOP, KeyFrameState.WRITTEN, 25)), s.told.endLines)
    }

  @Test
  fun `a reconnect's or a replaced attempt's stop asks for none - its next codec starts on one (N51)`() =
    runTest {
      val s = onAir()
      does(s, Command.Rebuild(1, connect(2)))
      does(s, connect(3))
      does(s, Command.Disconnect(3))
      assertEquals(0, s.parts.keyFrameAsks)
      assertEquals(emptyList(), s.told.endLines)
    }

  @Test
  fun `a second Stop, or a Stop with nothing on air, asks for none`() =
    runTest {
      val s = onAir()
      does(s, Command.StopBroadcast, Command.StopBroadcast)
      assertEquals(1, s.parts.keyFrameAsks, "the first Stop's only")
      val idle = onAir().also { does(it, Command.StopBroadcast) }
      idle.parts.logKeyFrames = false
      does(idle, Command.StopBroadcast)
      assertEquals(1, idle.parts.keyFrameAsks)
    }

  @Test
  fun `a lost focus or a screen going off on air asks at once, without holding the queue`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = null
      s.run.transitioned(Transition.FOCUS_LOST)
      s.run.execute(Command.SetBitrate(1, 1_000_000))
      runCurrent()
      assertEquals(1, s.parts.keyFrameAsks)
      assertTrue("bitrate 1000000" in s.parts.log, "the queue goes on while the keyframe is watched: ${s.parts.log}")
      advanceTimeBy(KeyFrames.EDGE_WAIT_MS)
      runCurrent()
      assertEquals(KeyFrames.entry(KeyFrameCause.FOCUS_LOST, KeyFrameState.UNSEEN, KeyFrames.EDGE_WAIT_MS), s.told.endLines.first())
    }

  @Test
  fun `M4 a loss asks again 2 s later while still on air, as after-loss`() =
    runTest {
      val s = onAir()
      s.parts.keyFrameAfterMs = 33
      s.run.transitioned(Transition.SCREEN_OFF)
      runCurrent()
      assertEquals(1, s.parts.keyFrameAsks, "the edge's, at once")
      advanceTimeBy(KeyFrames.RESUME_AFTER_MS - 1)
      runCurrent()
      assertEquals(1, s.parts.keyFrameAsks, "not yet at 1 999 ms")
      advanceTimeBy(1)
      runCurrent()
      assertEquals(2, s.parts.keyFrameAsks, "past the starvation")
      advanceUntilIdle()
      val written = listOf(KeyFrames.entry(KeyFrameCause.FOCUS_LOST, KeyFrameState.WRITTEN, 33), KeyFrames.entry(KeyFrameCause.AFTER_LOSS, KeyFrameState.WRITTEN, 33))
      assertEquals(written, s.told.endLines)
    }

  @Test
  fun `M4 a loss whose broadcast stopped within its 2 s asks no follow-up, and the follow-up is spaced like any edge ask`() =
    runTest {
      val s = onAir()
      s.run.transitioned(Transition.FOCUS_LOST)
      advanceTimeBy(200)
      s.run.transitioned(Transition.FOCUS_GAINED) // its resume at 2 200, 200 after the follow-up at 2 000: refused
      advanceUntilIdle()
      assertEquals(listOf<Any?>("focus-lost", "after-loss"), s.told.endLines.map { it.fields.first().second }, "${s.told.endLines}")
      val stopped = onAir()
      stopped.run.transitioned(Transition.FOCUS_LOST)
      advanceTimeBy(500)
      does(stopped, Command.StopBroadcast)
      advanceUntilIdle()
      assertEquals(listOf<Any?>("focus-lost", "stop"), stopped.told.endLines.map { it.fields.first().second })
    }

  @Test
  fun `M2 every line of a Stop names the broadcast held as it began, though another is armed during its wait`() =
    runTest {
      val s = onAir()
      s.told.sid = "sid-a"
      s.parts.keyFrameAfterMs = null
      s.parts.stopFlush = RecordEntry("vendor-log", listOf("tag" to "AudioEncoder"))
      s.run.execute(Command.StopBroadcast)
      runCurrent()
      s.told.sid = "sid-b" // a remote Go live armed during the keyframe's 300 ms
      advanceUntilIdle()
      assertEquals(listOf("keyframe", "vendor-log"), s.told.endLines.map { it.kind })
      assertEquals(listOf<String?>("sid-a", "sid-a"), s.told.endSids)
    }

  @Test
  fun `M2 an edge's line names the broadcast on air at its ask, though it comes after another arms`() =
    runTest {
      val s = onAir()
      s.told.sid = "sid-a"
      s.parts.keyFrameAfterMs = null
      s.run.transitioned(Transition.FOCUS_LOST)
      runCurrent()
      s.told.sid = "sid-b"
      advanceTimeBy(KeyFrames.EDGE_WAIT_MS)
      runCurrent()
      assertEquals("sid-a", s.told.endSids.first())
    }

  @Test
  fun `a return asks 2 s after it, as resume`() =
    runTest {
      val s = onAir()
      s.run.transitioned(Transition.FOCUS_GAINED)
      runCurrent()
      advanceTimeBy(KeyFrames.RESUME_AFTER_MS - 1)
      runCurrent()
      assertEquals(0, s.parts.keyFrameAsks, "not yet at 1 999 ms")
      advanceTimeBy(1)
      runCurrent()
      assertEquals(1, s.parts.keyFrameAsks)
      advanceUntilIdle()
      assertEquals(listOf(KeyFrames.entry(KeyFrameCause.RESUME, KeyFrameState.WRITTEN, 0)), s.told.endLines)
      s.run.transitioned(Transition.SCREEN_ON)
      advanceUntilIdle()
      assertEquals(2, s.parts.keyFrameAsks)
    }

  @Test
  fun `a return whose broadcast stopped before its 2 s asks nothing`() =
    runTest {
      val s = onAir()
      s.run.transitioned(Transition.FOCUS_GAINED)
      advanceTimeBy(500)
      does(s, Command.StopBroadcast)
      advanceUntilIdle()
      assertEquals(1, s.parts.keyFrameAsks, "the Stop's only")
      assertEquals(listOf<Any?>("stop"), s.told.endLines.map { it.fields.first().second })
    }

  @Test
  fun `off air a transition asks nothing`() =
    runTest {
      val s = onAir()
      does(s, Command.StopBroadcast)
      val before = s.parts.keyFrameAsks
      Transition.entries.forEach(s.run::transitioned)
      advanceUntilIdle()
      assertEquals(before, s.parts.keyFrameAsks)
    }

  @Test
  fun `a flapping focus asks once a second at most`() =
    runTest {
      val s = onAir()
      repeat(10) {
        s.run.transitioned(if (it % 2 == 0) Transition.FOCUS_LOST else Transition.SCREEN_OFF)
        advanceTimeBy(100)
        runCurrent()
      }
      assertEquals(1, s.parts.keyFrameAsks, "ten in 1 s")
      advanceTimeBy(1)
      s.run.transitioned(Transition.FOCUS_LOST)
      runCurrent()
      assertEquals(2, s.parts.keyFrameAsks, "1 s after the first")
      assertFalse(s.told.failures.isNotEmpty(), "${s.told.failures}")
    }
}
