package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.adapter.PermanentPlatformFailure
import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.ConnectFailure
import com.seazn.capture.engine.core.EndReason
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.RecordEntry
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertSame

/**
 * N64 (a): a stuck GL thread is left behind only by a new streamer, as an unpair and a pair did in R-0ZXK. A Rebuild the
 * machine marks whole, or a Rebuild or a StartNewSession whose stop could not confirm the encoder gate on the GL thread,
 * stops the attempt held, releases the streamer and builds it afresh, then connects the next attempt, with one
 * `capture-rebuilt` line saying why. Any other replaces the attempt on the streamer it holds, as before.
 */
@OptIn(ExperimentalCoroutinesApi::class) // advanceUntilIdle, inside does
class CaptureRunWedgeTest : CaptureRunTestKit() {
  /** The stop, the release, the build at the side held, then the next attempt's connect. */
  private fun whole(previous: Int, next: Int) =
    listOf("stop $previous", "stop done", "release", "release done", "build $left", "build done", "before $next", "start $next", "start done")

  private fun rebuilt(s: Scene): List<RecordEntry> = s.told.lines.filter { it.kind == "capture-rebuilt" }

  private fun line(action: String) = RecordEntry("capture-rebuilt", listOf("action" to action))

  @Test
  fun `a whole Rebuild releases and builds the streamer afresh before the next attempt starts`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.log.clear()
      does(s, Command.Rebuild(1, connect(2), whole = true))
      assertEquals(whole(1, 2), s.parts.log)
      assertEquals(listOf(line("no-first-frame")), rebuilt(s), "one line, and why")
      assertEquals(listOf(1, 2), s.told.reports.filterIsInstance<Input.Connected>().map { it.attemptId })
      assertEquals(emptyList(), s.told.reports.filterIsInstance<Input.Dropped>(), "the close was asked for: no drop")
    }

  @Test
  fun `a gate the GL thread did not confirm makes a Rebuild, and a StartNewSession, whole`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateConfirms = false
      s.parts.log.clear()
      does(s, Command.Rebuild(1, connect(2)))
      assertEquals(whole(1, 2), s.parts.log)
      s.parts.log.clear()
      does(s, Command.StartNewSession(2, connect(3)))
      assertEquals(whole(2, 3), s.parts.log, "a second in a row is whole again")
      assertEquals(listOf(line("gate-timeout"), line("gate-timeout")), rebuilt(s))
      assertEquals(listOf(1, 2, 3), s.told.reports.filterIsInstance<Input.Connected>().map { it.attemptId })
    }

  /**
   * Review minor 5: a rebuild after a gated stop says how long the gate took to confirm (`ms`, a plain key in
   * capture-record.v1); a gate-timeout's never confirmed, so it has none.
   */
  @Test
  fun `a whole rebuild's line carries how long its stop's gate took to confirm - a gate-timeout's has no ms`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateMs = 37
      does(s, Command.Rebuild(1, connect(2), whole = true))
      s.parts.gateConfirms = false
      does(s, Command.Rebuild(2, connect(3)))
      val timed = RecordEntry("capture-rebuilt", listOf("action" to "no-first-frame", "ms" to 37L))
      assertEquals(listOf(timed, line("gate-timeout")), rebuilt(s))
    }

  // --- Review minor 4: a stop outside a reconnect whose gate is not confirmed rebuilds, as a reopen does ---

  /** Attempt 1's stop, then the streamer released and built afresh at the side held. */
  private val stoppedAndRebuilt = listOf("stop 1", "stop done", "release", "release done", "build $left", "build done")

  @Test
  fun `a Stop whose gate the GL thread did not confirm rebuilds the streamer - the next broadcast gets a new GL thread`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateConfirms = false
      s.parts.log.clear()
      does(s, Command.StopBroadcast)
      assertEquals(stoppedAndRebuilt + "after", s.parts.log)
      assertEquals(listOf(line("gate-timeout")), rebuilt(s))
      s.parts.gateConfirms = true
      s.parts.log.clear()
      does(s, connect(2)) // a court's next match
      assertEquals(listOf("before 2", "start 2", "start done"), s.parts.log, "on the new streamer, nothing stopped first")
    }

  @Test
  fun `an End whose gate is not confirmed rebuilds nothing - the release follows it`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateConfirms = false
      s.parts.log.clear()
      does(s, Command.End(EndReason.OPERATOR_STOPPED))
      assertEquals(listOf("stop 1", "stop done", "after"), s.parts.log)
      assertEquals(emptyList(), rebuilt(s))
    }

  @Test
  fun `a Disconnect whose gate is not confirmed rebuilds - one for an attempt not held stops nothing`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateConfirms = false
      s.parts.log.clear()
      does(s, Command.Disconnect(1))
      assertEquals(stoppedAndRebuilt, s.parts.log)
      assertEquals(listOf(line("gate-timeout")), rebuilt(s))
      s.parts.log.clear()
      does(s, Command.Disconnect(1))
      assertEquals(emptyList(), s.parts.log, "nothing held: nothing stopped, nothing rebuilt")
    }

  @Test
  fun `a connect that replaces an attempt whose gate is not confirmed rebuilds first - and a build that fails answers it as nothing held`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.gateConfirms = false
      s.parts.log.clear()
      does(s, connect(2))
      assertEquals(stoppedAndRebuilt + listOf("before 2", "start 2", "start done"), s.parts.log)
      s.parts.builds += Built.Failed("0", cameraInUse, encoder = false, error = RuntimeException("Camera already in use"))
      does(s, connect(3))
      val failed = s.told.reports.filterIsInstance<Input.ConnectFailed>()
      assertEquals(listOf(3 to ConnectFailure.UNHELD), failed.map { it.attemptId to it.failure })
      assertEquals(listOf(line("gate-timeout"), line("gate-timeout")), rebuilt(s))
    }

  @Test
  fun `a Stop, a Disconnect and a replacing connect whose gate is confirmed rebuild nothing`() =
    runTest {
      val s = opened()
      does(s, connect(1), Command.StopBroadcast, connect(2), Command.Disconnect(2), connect(3), connect(4))
      assertEquals(emptyList(), rebuilt(s))
      assertEquals(0, s.parts.log.count { it == "release" })
    }

  @Test
  fun `a Rebuild and a StartNewSession whose gate is confirmed stay cheap - no release, no build, no line`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.log.clear()
      does(s, Command.Rebuild(1, connect(2)), Command.StartNewSession(2, connect(3)))
      assertEquals(
        listOf("stop 1", "stop done", "before 2", "start 2", "start done", "stop 2", "stop done", "before 3", "start 3", "start done"),
        s.parts.log,
      )
      assertEquals(emptyList(), rebuilt(s))
    }

  @Test
  fun `a whole Rebuild whose build fails answers the next attempt at once, as nothing held`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.parts.builds += Built.Failed("0", cameraInUse, encoder = false, error = RuntimeException("Camera already in use"))
      does(s, Command.Rebuild(1, connect(2), whole = true))
      assertEquals(listOf(request), s.told.busy, "the camera is waited for, as any busy build is")
      val failed = s.told.reports.filterIsInstance<Input.ConnectFailed>().single()
      assertEquals(2 to ConnectFailure.UNHELD, failed.attemptId to failed.failure)
      assertEquals(listOf(RecordEntry("capture-unheld", listOf("action" to "connect", "attempt" to 2))), s.told.lines.filter { it.kind == "capture-unheld" })
    }

  /**
   * Review minor 7, kept as it is (the controller's ruling, 2026-12-01): a whole rebuild whose build fails for anything
   * but a busy camera fails the pairing as the pair's own build would (P11), mid-broadcast too, and an encoder's failure is
   * permanent (CD11). BridgeCore then ends the broadcast and the pairing ([BridgeCoreFailureTest]); the next attempt is
   * answered as nothing held.
   */
  @Test
  fun `a whole Rebuild whose build fails, not busy, fails the pairing - an encoder's failure permanently`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      val broken = IllegalStateException("camera open")
      s.parts.builds += Built.Failed("0", null, encoder = false, error = broken)
      does(s, Command.Rebuild(1, connect(2), whole = true))
      assertEquals(listOf(request to broken), s.told.pairFailed.map { it.first to it.second })
      assertEquals(listOf(2), s.told.reports.filterIsInstance<Input.ConnectFailed>().map { it.attemptId })
      assertEquals(ConnectFailure.UNHELD, s.told.reports.filterIsInstance<Input.ConnectFailed>().single().failure)
      val encoder = opened()
      does(encoder, connect(1))
      val refused = IllegalArgumentException("codec")
      encoder.parts.builds += Built.Failed("0", null, encoder = true, error = refused)
      does(encoder, Command.Rebuild(1, connect(2), whole = true))
      val (asked, failure) = encoder.told.pairFailed.single()
      assertEquals(request, asked)
      assertIs<PermanentPlatformFailure>(failure, "process-sticky")
      assertSame(refused, failure.cause)
    }

  @Test
  fun `a whole Rebuild with nothing held builds nothing - its connect is answered as nothing held`() =
    runTest {
      val s = opened()
      does(s, connect(1))
      s.run.close()
      advanceUntilIdle()
      s.parts.log.clear()
      does(s, Command.Rebuild(1, connect(2), whole = true))
      assertEquals(emptyList(), s.parts.log)
      assertEquals(emptyList(), rebuilt(s))
      assertEquals(ConnectFailure.UNHELD, s.told.reports.filterIsInstance<Input.ConnectFailed>().single().failure)
    }
}
