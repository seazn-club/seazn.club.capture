package com.seazn.capture.engine.core

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class EngineTest {
  private val clock = FakeClock()
  private val scheduler = FakeScheduler(clock)
  private val executed = mutableListOf<Command>()
  private val published = mutableListOf<Pair<Long, Snapshot>>()
  private val lines = mutableListOf<String>()
  private var onCommand: (Engine, Command) -> Unit = { _, _ -> }

  /** Runs on every record line before it is kept, and on every snapshot after it is: either may throw. */
  private var onLine: (String) -> Unit = {}
  private var onSnapshot: (Snapshot) -> Unit = {}

  private fun engine(
    projection: (Phase, Now) -> Snapshot = Projection::snapshot,
    reducer: (Phase, Input, Now) -> Step = SessionMachine::reduce,
  ): Engine {
    lateinit var engine: Engine
    engine =
      Engine(
        clock,
        scheduler,
        commands = { command ->
          executed += command
          onCommand(engine, command)
        },
        snapshots = {
          published += clock.mono to it
          onSnapshot(it)
        },
        record =
          SessionRecord {
            onLine(it)
            lines += it
          },
        reducer = reducer,
        projection = projection,
      )
    return engine
  }

  /** Plan B's arm, re-stated (Task 5): the platform's way from a pair to a broadcast, in order. */
  private fun Engine.sendAll(inputs: List<Input>) = inputs.forEach(::send)

  /**
   * Paired, armed, connected and live: the first frame that advances, half a second after the baseline. Owner decision
   * 1 (2026-10-05): only a Stop from a broadcast that went live ends the pairing, so a test of what an end does starts here.
   */
  private fun Engine.live() {
    sendAll(Configs.pairInputs())
    send(Input.Connected(1))
    send(Input.Frames(1, 15, 23))
    scheduler.advanceBy(500)
    send(Input.Frames(1, 30, 46))
    scheduler.advanceBy(0)
    assertTrue((phase as? Phase.OnAir)?.session?.liveSinceEpochMs != null, "live: $phase")
  }

  @Test
  fun `the tick drives time-based rules with no platform answer - a connect times out`() {
    val engine = engine().apply { start() }
    engine.sendAll(Configs.pairInputs())
    scheduler.advanceBy(15_000)
    assertTrue(Command.Disconnect(1) in executed)
  }

  @Test
  fun `send returns before the input runs, and inputs run one at a time in order`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    assertEquals(Phase.Idle(), engine.phase, "nothing runs until the scheduler does")
    // An adapter that answers synchronously: its answer is simply the next input.
    onCommand = { e, command -> if (command is Command.Connect) e.send(Input.Connected(command.attemptId)) }
    engine.send(Input.ReadinessChanged(Configs.READY))
    scheduler.advanceBy(0)
    assertIs<Phase.OnAir>(engine.phase)
  }

  @Test
  fun `a snapshot goes up on every tick, and at once when the state changes`() {
    val engine = engine().apply { start() }
    scheduler.advanceBy(2_000)
    assertEquals(listOf(500L, 1_000L, 1_500L, 2_000L), published.map { it.first })
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    // The organiser's go-live; no readiness reading yet, so the camera is the first check that fails.
    assertEquals(SnapshotState.Armed(Cause.ORGANISER, NotReady.CAMERA), published.last().second.state)
    assertEquals(2_000L, published.last().first)
  }

  @Test
  fun `records go to the session record and never to the platform`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    assertFalse(executed.any { it is Command.Record })
    // A pairing writes several lines on its way to Armed; the arm is one of them, once.
    assertEquals(1, lines.count { """"kind":"armed"""" in it }, lines.toString())
  }

  @Test
  fun `a secret quoted by the platform never reaches the record`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs())
    engine.send(Input.ConnectFailed(1, ConnectFailure.OTHER, "srt://h?passphrase=${Configs.PASSPHRASE}&streamid=${Configs.STREAM_ID}"))
    scheduler.advanceBy(0)
    for (secret in listOf(Configs.TOKEN, Configs.PASSPHRASE, Configs.STREAM_KEY)) {
      assertFalse(lines.any { secret in it }, "leaked $secret")
    }
    // The stream id is public inside the playback URL (the armed line) and a secret everywhere else.
    val failure = lines.single { "connect-failed" in it }
    assertFalse(Configs.STREAM_ID in failure, failure)
  }

  @Test
  fun `a command the platform throws on is recorded, and the engine carries on`() {
    onCommand = { _, command -> if (command is Command.Connect) throw IllegalStateException("camera busy") }
    val engine = engine()
    engine.sendAll(Configs.pairInputs())
    engine.send(Input.Stop)
    scheduler.advanceBy(0)
    assertEquals(1, engine.commandFailures)
    assertTrue(lines.any { "command-failed" in it && "camera busy" in it })
    // The Stop still takes: never live, so the broadcast ends and the pairing stays (owner decision 1).
    assertEquals(LastEnd.STOPPED, assertIs<Phase.Paired>(engine.phase).pairing.lastEnd)
  }

  @Test
  fun `a snapshot the bridge throws on is counted, and the next tick still goes up`() {
    var throwing = true
    val engine =
      Engine(
        clock,
        scheduler,
        commands = { executed += it },
        snapshots = {
          if (throwing) throw IllegalStateException("bridge gone")
          published += clock.mono to it
        },
        record = SessionRecord { lines += it },
      )
    engine.start()
    scheduler.advanceBy(500)
    assertEquals(1, engine.snapshotFailures)
    throwing = false
    scheduler.advanceBy(500)
    assertEquals(listOf(1_000L), published.map { it.first })
  }

  /**
   * S12: a snapshot that failed was counted and said nothing, so a projection that threw for an hour left no trace in the
   * record. The first failure writes `snapshot-failed {error, count}` at once, then at most one line a minute with the
   * failures since the last; the error is the class name only, never its message (CD30).
   */
  @Test
  fun `S12 a snapshot that fails is a line at once, then at most one a minute with the count, and never its message`() {
    var failing = true
    val engine = engine(projection = { phase, now -> if (failing) throw IllegalStateException("secret-ish detail") else Projection.snapshot(phase, now) })
    engine.start()
    scheduler.advanceBy(150_000)
    val said = lines.filter { """"kind":"snapshot-failed"""" in it }.map(::JSONObject)
    // Ticks at 0.5 s, 1 s, ...: the first at 0.5 s, then at 60.5 s (120 since), then 120.5 s (120 since).
    assertEquals(listOf(1, 120, 120), said.map { it.getInt("count") }, "$said")
    assertEquals(setOf("IllegalStateException"), said.map { it.getString("error") }.toSet())
    assertTrue(lines.none { "secret-ish" in it })
    assertEquals(300, engine.snapshotFailures)
    failing = false
    scheduler.advanceBy(60_000)
    // Review of batch 2, item 4: the first snapshot that goes up says the failures held back since the last line.
    val all = lines.filter { """"kind":"snapshot-failed"""" in it }.map { JSONObject(it).getInt("count") }
    assertEquals(listOf(1, 120, 120, 59), all, "then nothing more")
    assertEquals(300, all.sum())
  }

  /** Review of batch 2, item 4: a session that ends while snapshots still fail says the failures held back. */
  @Test
  fun `S12 the session's end says the snapshot failures the minute held back`() {
    val engine = engine(projection = { _, _ -> throw IllegalStateException("x") })
    engine.start()
    engine.live()
    scheduler.advanceBy(10_000)
    val before = lines.filter { """"kind":"snapshot-failed"""" in it }.map { JSONObject(it).getInt("count") }
    engine.send(Input.Stop)
    scheduler.advanceBy(0)
    val after = lines.filter { """"kind":"snapshot-failed"""" in it }.map { JSONObject(it).getInt("count") }
    assertEquals(before.size + 1, after.size, "$before then $after")
    assertEquals(engine.snapshotFailures, after.sum(), "every failure said once")
  }

  /** Re-review of d006c2dd, item 1: a recovery says the held count only once a minute, so fail/ok never floods. */
  @Test
  fun `S12 snapshots that fail and recover by turns write at most three lines in two minutes`() {
    var tick = 0
    val engine = engine(projection = { phase, now -> if (++tick % 2 == 0) throw IllegalStateException("x") else Projection.snapshot(phase, now) })
    engine.start()
    scheduler.advanceBy(120_000)
    val said = lines.filter { """"kind":"snapshot-failed"""" in it }.map { JSONObject(it).getInt("count") }
    assertTrue(engine.snapshotFailures >= 100, "${engine.snapshotFailures} failures")
    // The first failure at once, then the recovery a minute on; a recovery's line restarts the minute too, so the
    // failure just after it waits (a third line here would mean it did not).
    assertTrue(said.size <= 2, "$said")
  }

  /** A recovery's line restarts the minute, so a failure just after it is held, not said. */
  @Test
  fun `S12 a failure just after a recovery's line waits its minute`() {
    var tick = 0
    // Ticks 1 and 2 fail (0.5 s said, 1 s held), then good until tick 122 (61 s) fails.
    val engine = engine(projection = { phase, now -> tick += 1; if (tick <= 2 || tick == 122) throw IllegalStateException("x") else Projection.snapshot(phase, now) })
    engine.start()
    scheduler.advanceBy(62_000)
    val said = lines.filter { """"kind":"snapshot-failed"""" in it }.map { JSONObject(it).getInt("count") }
    assertEquals(listOf(1, 1), said, "0.5 s, then the recovery at 60.5 s says the held one; 61 s's waits")
  }

  @Test
  fun `a failure inside the machine ends fatal-error instead of escaping`() {
    val engine = engine { _, _, _ -> throw IllegalStateException("bug") }
    engine.send(Input.Start)
    scheduler.advanceBy(0)
    assertEquals(Phase.Ended(EndReason.FATAL_ERROR, Ids(), durationMs = null, networkValidated = false, micSilenced = false), engine.phase)
    assertEquals(listOf<Command>(Command.End(EndReason.FATAL_ERROR)), executed, "from Idle no Hold went, so no Release (review C0b M4)")
    assertTrue(lines.any { "engine-error" in it })
  }

  @Test
  fun `a failure inside the machine once paired releases the service with the end`() {
    val engine = engine { phase, input, now -> if (input == Input.Unpair) throw IllegalStateException("bug") else SessionMachine.reduce(phase, input, now) }
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    assertTrue(Command.Hold in executed)
    engine.send(Input.Unpair)
    scheduler.advanceBy(0)
    assertEquals(listOf(Command.End(EndReason.FATAL_ERROR), Command.Release), executed.takeLast(2))
  }

  @Test
  fun `B2 review Minor 1 a failure inside the machine writes the pairing's open minute of beats, once`() {
    val engine = engine { phase, input, now -> if (input == Input.SwitchCamera) throw IllegalStateException("bug") else SessionMachine.reduce(phase, input, now) }
    // Paired: the claim (beat 1) goes at once, 20 s into the minute that starts at 1_789_999_980_000, and is answered
    // `waiting` (NoBroadcast). The engine is not started, so no tick sends another beat.
    engine.sendAll(listOf(Input.Pair(Configs.pairRequest(), Configs.PHONE, stopped = null), Input.PermissionsAnswered(granted = true), Input.Network(true)))
    scheduler.advanceBy(0)
    assertEquals(listOf(1), executed.filterIsInstance<Command.PostHeartbeat>().map { it.beatId })
    engine.send(Input.HeartbeatAnswered(1, HeartbeatResponse.Answered(200, BeatReply("waiting", null, null, null, Configs.waiting()))))
    scheduler.advanceBy(1_000)
    // A second later, still in that minute, the machine throws: the pairing ends fatal-error, and its minute is written
    // after the failure's own line and the end's `ended` line (Batch 13, I1).
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    val minute = """{"at":"2026-09-21T14:13:21.000Z","kind":"beats","minuteEpochMs":1789999980000,"sent":1,"failed":0,"word":"NoBroadcast"}"""
    assertTrue(""""kind":"engine-error"""" in lines[lines.size - 3] && "bug" in lines[lines.size - 3], lines[lines.size - 3])
    assertTrue(""""kind":"ended"""" in lines[lines.size - 2], lines[lines.size - 2])
    assertEquals(minute, lines.last())
    // Once: what lands after the end writes no second minute, a second failure (the Ended branch) included.
    engine.sendAll(listOf(Input.SwitchCamera, Input.Unpair, Input.Tick))
    scheduler.advanceBy(12_000)
    assertEquals(listOf(minute), lines.filter { """"kind":"beats"""" in it })
  }

  /** The kind of a record line, as the record writes it. */
  private fun kindOf(line: String): String = Regex(""""kind":"([^"]+)"""").find(line)!!.groupValues[1]

  private val failsOnSwitch: (Phase, Input, Now) -> Step = { phase, input, now -> if (input == Input.SwitchCamera) error("bug") else SessionMachine.reduce(phase, input, now) }

  /**
   * Batch 13, from the Batch 12 review's I1 (the controller's ruling): a failure inside the machine ends the pairing, so
   * the engine writes the `ended` line every end writes ([SessionMachine.end]), after the failure's own `engine-error`
   * and before the pairing's minute of beats. The web's record window then needs only `unpaired` and `ended`.
   */
  @Test
  fun `I1 a failure inside the machine before air writes engine-error, then ended fatal-error not live, then its minute`() {
    val engine = engine(reducer = failsOnSwitch)
    // Armed by the organiser's go-live, never live. FakeClock: 0 ms is 2026-09-21T14:13:20Z.
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    assertIs<Phase.Armed>(engine.phase)
    lines.clear()
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    assertEquals(listOf("engine-error", "ended", "beats"), lines.map(::kindOf), lines.toString())
    assertEquals("""{"at":"2026-09-21T14:13:20.000Z","kind":"ended","reason":"fatal-error","wasLive":false}""", lines[1])
    assertEquals(listOf<Command>(Command.End(EndReason.FATAL_ERROR)), executed.filterIsInstance<Command.End>())
  }

  @Test
  fun `I1 a failure inside the machine on air writes engine-error, then ended fatal-error live, then its minute`() {
    val engine = engine(reducer = failsOnSwitch)
    // Live from the first frame that advances, at 0.5 s.
    engine.live()
    lines.clear()
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    assertEquals(listOf("engine-error", "ended", "beats"), lines.map(::kindOf), lines.toString())
    assertEquals("""{"at":"2026-09-21T14:13:20.500Z","kind":"ended","reason":"fatal-error","wasLive":true}""", lines[1])
    assertEquals(listOf<Command>(Command.End(EndReason.FATAL_ERROR)), executed.filterIsInstance<Command.End>())
  }

  @Test
  fun `N49 fix 5 a failure inside the machine on air says the session's unsaid floor cuts`() {
    // Three floor cuts no line has said, under drops; then the machine throws.
    val atFloor: (Phase, Input, Now) -> Step = { phase, input, now ->
      if (input is Input.MicSilenced) {
        val session = phase.session!!
        Step(phase.withSession(session.copy(regulation = session.regulation.copy(floorCuts = 3, floorReason = BitrateMove.DROPS))))
      } else failsOnSwitch(phase, input, now)
    }
    val engine = engine(reducer = atFloor)
    engine.live()
    engine.send(Input.MicSilenced(false))
    scheduler.advanceBy(0)
    lines.clear()
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(listOf("engine-error", "ended", "bitrate-floor", "beats"), lines.map(::kindOf), lines.toString())
    assertEquals("""{"at":"2026-09-21T14:13:20.500Z","kind":"bitrate-floor","reason":"drops","count":3}""", lines[2])
  }

  /**
   * Batch 13 fix round 1 (m1 of its review): a failing command's line goes in the command's place in the step
   * ([Engine.execute]), so the briefed order is seen in the record: `ended` before the End, as [SessionMachine.end] has it.
   */
  @Test
  fun `I1 the fatal step's ended line comes before the End, so an End that throws is recorded after it`() {
    onCommand = { _, command -> if (command == Command.End(EndReason.FATAL_ERROR)) throw IllegalStateException("link") }
    val engine = engine(reducer = failsOnSwitch)
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    lines.clear()
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(listOf("engine-error", "ended", "command-failed", "beats"), lines.map(::kindOf), lines.toString())
    assertTrue("End: java.lang.IllegalStateException: link" in lines[2], lines[2])
    assertEquals(1, engine.commandFailures)
  }

  @Test
  fun `stop cancels the tick, and start twice ticks once`() {
    val engine = engine()
    engine.start()
    engine.start()
    scheduler.advanceBy(1_000)
    assertEquals(2, published.size)
    engine.stop()
    scheduler.advanceBy(5_000)
    assertEquals(2, published.size)
  }

  private class Crash : Error("crash")

  @Test
  fun `carry 15 an Error that escapes a tick does not stop the tick`() {
    var crashed = false
    val engine = engine { phase, input, now ->
      if (input == Input.Tick && !crashed) {
        crashed = true
        throw Crash()
      }
      SessionMachine.reduce(phase, input, now)
    }
    engine.start()
    // An Error is not the machine's to catch: it reaches the scheduler's thread, as the platform's own would.
    assertFailsWith<Crash> { scheduler.advanceBy(500) }
    scheduler.advanceBy(500)
    assertEquals(listOf(1_000L), published.map { it.first }, "the tick after the crash went up")
  }

  @Test
  fun `a stop and a start from inside a tick leave one tick running`() {
    var restarted = false
    lateinit var engine: Engine
    engine =
      Engine(
        clock,
        scheduler,
        commands = { executed += it },
        snapshots = {
          published += clock.mono to it
          if (!restarted) {
            restarted = true
            engine.stop()
            engine.start()
          }
        },
        record = SessionRecord { lines += it },
      )
    engine.start()
    scheduler.advanceBy(2_000)
    assertEquals(listOf(500L, 1_000L, 1_500L, 2_000L), published.map { it.first })
  }

  @Test
  fun `a stop from inside a tick is the last tick`() {
    lateinit var engine: Engine
    engine =
      Engine(
        clock,
        scheduler,
        commands = { executed += it },
        snapshots = {
          published += clock.mono to it
          if (clock.mono == 1_000L) engine.stop()
        },
        record = SessionRecord { lines += it },
      )
    engine.start()
    scheduler.advanceBy(5_000)
    assertEquals(listOf(500L, 1_000L), published.map { it.first })
    assertEquals(0, scheduler.pending)
  }

  @Test
  fun `an intent with no session is recorded as ignored, and nothing is asked of the platform`() {
    val engine = engine()
    engine.send(Input.Start)
    engine.send(Input.Stop)
    scheduler.advanceBy(0)
    assertEquals(Phase.Idle(), engine.phase)
    assertTrue(executed.isEmpty())
    assertEquals(2, lines.count { """"kind":"intent-ignored"""" in it })
  }

  @Test
  fun `carry 12 a machine failure on the pair itself is masked - the token and the code are protected before the machine runs`() {
    val engine = engine { phase, input, now ->
      if (input is Input.Pair) throw IllegalStateException("cannot read https://stg.seaznsports.com/api/capture/codes/fx42hmnp7k2q?tok=${Configs.TOKEN}")
      SessionMachine.reduce(phase, input, now)
    }
    engine.send(Configs.pairInputs().first())
    scheduler.advanceBy(0)
    val error = lines.single { "engine-error" in it }
    assertFalse(Configs.TOKEN in error, error)
    assertFalse("fx42hmnp7k2q" in error, error)
    assertTrue("/codes/${SessionRecord.MASK}?tok=${SessionRecord.MASK}" in error, error)
  }

  /** Final review M2: a page link in a waiting answer, at the input that carries it, before any Hold. */
  private fun waitingWithPage(key: String) =
    WaitingFields.UNKNOWN.copy(scoreOverlay = ScoreOverlay(ScoreSource.PHONE, "https://stg.seaznsports.com/overlay/fixtures/f9?host=phone&k=$key"))

  private fun throwsQuoting(secret: String, at: (Input) -> Boolean) = engine { phase, input, now ->
    if (at(input)) throw IllegalStateException("cannot read https://stg.seaznsports.com/overlay/fixtures/f9?host=phone&k=$secret")
    SessionMachine.reduce(phase, input, now)
  }

  @Test
  fun `final review M2 a beat's waiting page link is masked in the record before any Hold`() {
    val key = "ovl-made-up-beat-7"
    val engine = throwsQuoting(key) { it is Input.ReadinessChanged }
    engine.send(Input.HeartbeatAnswered(1, HeartbeatResponse.Answered(200, BeatReply(null, null, null, null, waitingWithPage(key)))))
    engine.send(Input.ReadinessChanged(Configs.READY))
    scheduler.advanceBy(0)
    assertFalse(executed.any { it == Command.Hold }, "no Hold: the protection is the input's")
    val error = lines.single { "engine-error" in it }
    assertFalse(key in error, error)
  }

  @Test
  fun `final review M2 a code answer's waiting page link is masked in the record before any Hold`() {
    val key = "ovl-made-up-code-8"
    val engine = throwsQuoting(key) { it is Input.ReadinessChanged }
    engine.send(Input.CodeAnswered(1, CodeAnswer.Waiting(waitingWithPage(key))))
    engine.send(Input.ReadinessChanged(Configs.READY))
    scheduler.advanceBy(0)
    assertFalse(executed.any { it == Command.Hold })
    val error = lines.single { "engine-error" in it }
    assertFalse(key in error, error)
  }

  @Test
  fun `final review M2 an open answer's waiting page link is masked too, not only its descriptor's`() {
    val key = "ovl-made-up-open-9"
    val engine = throwsQuoting(key) { it is Input.ReadinessChanged }
    engine.send(Input.CodeAnswered(1, CodeAnswer.Open("sid-made-up", "warming", Configs.descriptor(), waitingWithPage(key))))
    engine.send(Input.ReadinessChanged(Configs.READY))
    scheduler.advanceBy(0)
    val error = lines.single { "engine-error" in it }
    assertFalse(key in error, error)
  }

  @Test
  fun `carry 12 a machine failure that quotes a secret is masked in the record`() {
    // The credentials are protected at the open code answer: a later input that throws quoting them is masked.
    val engine = engine { phase, input, now ->
      if (input is Input.ReadinessChanged) throw IllegalStateException("srt://h?passphrase=${Configs.PASSPHRASE}&streamid=${Configs.STREAM_ID}")
      SessionMachine.reduce(phase, input, now)
    }
    engine.sendAll(Configs.pairInputs())
    scheduler.advanceBy(0)
    val error = lines.single { "engine-error" in it }
    assertFalse(Configs.PASSPHRASE in error, error)
    assertFalse(Configs.STREAM_ID in error, error)
    assertTrue(SessionRecord.MASK in error, error)
  }

  @Test
  fun `carry 12 a platform exception that quotes a secret is masked in the record`() {
    onCommand = { _, command -> if (command is Command.Connect) throw IllegalStateException("rtmps://h/live/${Configs.STREAM_KEY} refused") }
    val engine = engine()
    engine.sendAll(Configs.pairInputs(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = Configs.srt)))
    scheduler.advanceBy(0)
    val failure = lines.single { "command-failed" in it }
    assertFalse(Configs.STREAM_KEY in failure, failure)
    assertTrue("Connect: " in failure && SessionRecord.MASK in failure, failure)
  }

  @Test
  fun `carry 12 a heartbeat failure that quotes the token is masked in the record`() {
    onCommand = { e, command ->
      if (command is Command.PostHeartbeat) e.send(Input.HeartbeatAnswered(command.beatId, HeartbeatResponse.Failed("401 for Bearer ${Configs.TOKEN}")))
    }
    val engine = engine().apply { start() }
    // Pair and permissions: the claim beat goes at once, and the next is 10 s away.
    engine.sendAll(Configs.pairInputs().take(2))
    scheduler.advanceBy(500)
    val heartbeat = lines.single { """"kind":"heartbeat"""" in it }
    assertFalse(Configs.TOKEN in heartbeat, heartbeat)
    assertTrue("401 for Bearer ${SessionRecord.MASK}" in heartbeat, heartbeat)
  }

  /**
   * An adapter whose ingest refuses every connect, and whose reconnect fetch of the code answers
   * [result]. The fetch at Arming is answered by [Configs.pairInputs].
   */
  private fun refusedIngest(result: CodeAnswer) {
    onCommand = { e, command ->
      when (command) {
        is Command.Connect -> e.send(Input.ConnectFailed(command.attemptId, ConnectFailure.REFUSED, "publish rejected"))
        is Command.FetchCode -> if (e.phase !is Phase.Arming) e.send(Input.CodeAnswered(command.requestId, result))
        else -> Unit
      }
    }
  }

  @Test
  fun `carry 12 an unreachable descriptor that quotes a secret is masked in the record`() {
    val engine = engine().apply { start() }
    refusedIngest(CodeAnswer.Unreachable("GET https://stg.seaznsports.com/c?tok=${Configs.TOKEN} timed out"))
    engine.sendAll(Configs.pairInputs())
    // The code was fetched at Arming (0 s): a refused connect asks again 10 s on (B6 ruling C1's spacing).
    scheduler.advanceBy(10_000)
    val descriptor = lines.single { """"kind":"code"""" in it }
    assertFalse(Configs.TOKEN in descriptor, descriptor)
    assertTrue("tok=${SessionRecord.MASK} timed out" in descriptor, descriptor)
  }

  @Test
  fun `carry 12 a pair the machine ignores still protects its secrets`() {
    val otherToken = "tok-0a1b2c3d4e5f6789"
    val engine = engine().apply { start() }
    refusedIngest(CodeAnswer.Unreachable("GET https://stg.seaznsports.com/c?tok=$otherToken timed out"))
    engine.sendAll(Configs.pairInputs())
    engine.send(Input.Pair(Configs.pairRequest(slot = 2, token = otherToken), Configs.PHONE, null))
    scheduler.advanceBy(10_000)
    assertEquals(1, lines.count { """"kind":"intent-ignored"""" in it }, "the second pair was ignored")
    val descriptor = lines.single { """"kind":"code"""" in it }
    assertFalse(otherToken in descriptor, descriptor)
  }

  // Review C4c I-1: what the operator sees goes up with the input that changed it, state or not, so the
  // intent's ack follows it (CD8); telemetry alone waits for the tick, which always publishes.
  @Test
  fun `an input that changes only a field the snapshot shows goes up at once, and one that moves only telemetry waits for the tick`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    // The pair, the permission, the network check passing while paired, the go-live and the code's answer.
    val armed = SnapshotState.Armed(Cause.ORGANISER, NotReady.CAMERA)
    val arming = SnapshotState.Arming(Cause.ORGANISER, retrying = false)
    assertEquals(
      listOf(SnapshotState.Pairing to false, SnapshotState.Paired to false, SnapshotState.Paired to true, arming to true, armed to true),
      published.map { it.second.state to it.second.ready.network },
    )
    engine.send(Input.SetAutomatic(false))
    scheduler.advanceBy(0)
    assertEquals(listOf(true, false), published.takeLast(2).map { it.second.pairing?.automatic }, "the switch goes up with its input")
    assertEquals(armed, published.last().second.state)
    val shown = published.size
    // A moment later, so the clock the snapshot carries has moved too: it is not what the operator sees.
    scheduler.advanceBy(100)
    engine.send(Input.Device(DeviceSample(null, null, 70, true, null, null)))
    engine.send(Input.Network(true))
    scheduler.advanceBy(0)
    assertEquals(shown, published.size, "a device sample is telemetry, and the network as it was is nothing")
    engine.start()
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(listOf(shown + 1, 70), listOf(published.size, published.last().second.device?.batteryPercent), "the tick carries it")
  }

  // Court stream Task 13 (P2): the operator's hold changes only `pairing.starting` (its refusal and last end were
  // already clear), so the snapshot that says so goes up with the input, not at the next tick; so does its answer.
  @Test
  fun `P2 the operator's hold goes up at once as starting, and a failed answer at once clears it`() {
    val engine = engine()
    val waiting = Input.HeartbeatAnswered(1, HeartbeatResponse.Answered(200, BeatReply("waiting", null, null, null, Configs.waiting())))
    engine.sendAll(
      listOf(Input.Pair(Configs.pairRequest(), Configs.PHONE, stopped = null), Input.PermissionsAnswered(granted = true), Input.Network(true), waiting, Input.ReadinessChanged(Configs.READY)),
    )
    scheduler.advanceBy(0)
    assertEquals(listOf(SnapshotState.Paired to false), published.takeLast(1).map { it.second.state to it.second.pairing?.starting })
    val shown = published.size
    engine.send(Input.Start)
    scheduler.advanceBy(0)
    assertEquals(listOf(shown + 1, true), listOf(published.size, published.last().second.pairing?.starting), "the hold goes up with its input")
    val id = executed.filterIsInstance<Command.PostStart>().single().requestId
    engine.send(Input.StartAnswered(id, StartAnswer.Failed("503")))
    scheduler.advanceBy(0)
    assertEquals(listOf(shown + 2, false), listOf(published.size, published.last().second.pairing?.starting), "and so does its answer")
    assertEquals(Refusal.START_FAILED, published.last().second.refusal)
  }

  @Test
  fun `B6 review m3 ids outlive a fatal error, so the next session's attempts are new`() {
    val engine = engine { phase, input, now -> if (input == Input.SwitchCamera) error("bug") else SessionMachine.reduce(phase, input, now) }
    engine.sendAll(Configs.pairInputs())
    // A failure while connecting, again once ended, and again once idle: each keeps the ids.
    engine.send(Input.SwitchCamera)
    engine.send(Input.SwitchCamera)
    engine.send(Input.Reset)
    engine.send(Input.SwitchCamera)
    engine.send(Input.Reset)
    // The second pairing's claim is beat 2 and its code fetch is ask 2: those ids carried too.
    engine.sendAll(Configs.pairInputs(beat = 2, fetch = 2))
    scheduler.advanceBy(0)
    assertEquals(3, lines.count { """"kind":"engine-error"""" in it })
    // I1 (Batch 13): the two that ended a session wrote `ended`; the one once ended wrote none.
    assertEquals(2, lines.count { """"kind":"ended"""" in it })
    assertEquals(listOf(1, 2), executed.filterIsInstance<Command.Connect>().map { it.attemptId })
  }

  /** An object no Kotlin caller can build: every field null. Only a bug on the platform's side makes one. */
  private inline fun <reified T> nulled(): T {
    val field = Class.forName("sun.misc.Unsafe").getDeclaredField("theUnsafe").apply { isAccessible = true }
    val unsafe = field.get(null)
    return unsafe.javaClass.getMethod("allocateInstance", Class::class.java).invoke(unsafe, T::class.java) as T
  }

  /** A pair whose request no Kotlin caller can build. */
  private fun nullPair(): Input.Pair = Input.Pair(nulled<PairRequest>(), Configs.PHONE, null)

  @Test
  fun `B6 review m7 a throw from protecting a pair's secrets ends fatal-error, is recorded, and the tick carries on`() {
    val engine = engine().apply { start() }
    engine.send(nullPair())
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason, "never armed with its secrets unprotected")
    assertEquals(1, lines.count { """"kind":"engine-error"""" in it })
    scheduler.advanceBy(1_000)
    assertEquals(listOf(0L, 500L, 1_000L), published.map { it.first })
  }

  @Test
  fun `B7 E1 an idle pair whose secrets cannot be protected ends fatal-error, even when the machine would take it`() {
    // The real machine throws on this request too. A stand-in that pairs on any request leaves the
    // protect failure as the only thing between the pairing and a pair with its secrets unprotected.
    val pairing: (Phase, Input, Now) -> Step = { phase, input, now ->
      SessionMachine.reduce(phase, if (input is Input.Pair) Configs.pairInputs().first() else input, now)
    }
    val engine = engine(reducer = pairing)
    engine.send(nullPair())
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    assertEquals(1, lines.count { """"kind":"engine-error"""" in it })
  }

  @Test
  fun `B7 E1 a re-pair while permissions are asked, whose secrets cannot be protected, ends fatal-error`() {
    // Pairing acts on a pair for another code (it re-pairs), so its secrets must be protected first.
    val pairing: (Phase, Input, Now) -> Step = { phase, input, now ->
      SessionMachine.reduce(phase, if (input is Input.Pair && phase is Phase.Pairing) Input.Pair(Configs.pairRequest(slot = 2), Configs.PHONE, null) else input, now)
    }
    val engine = engine(reducer = pairing)
    engine.send(Configs.pairInputs().first())
    scheduler.advanceBy(0)
    assertIs<Phase.Pairing>(engine.phase)
    engine.send(nullPair())
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    assertEquals(1, lines.count { """"kind":"engine-error"""" in it })
  }

  @Test
  fun `B7 E1 an open code answer at Arming whose credentials cannot be protected ends fatal-error`() {
    // A stand-in that arms on any answer leaves the protect failure as the only guard.
    val opening: (Phase, Input, Now) -> Step = { phase, input, now ->
      SessionMachine.reduce(phase, if (input is Input.CodeAnswered) Input.CodeAnswered(input.requestId, Configs.open()) else input, now)
    }
    val engine = engine(reducer = opening)
    engine.sendAll(Configs.pairInputs(ready = false).dropLast(1))
    scheduler.advanceBy(0)
    assertIs<Phase.Arming>(engine.phase)
    val unprotectable = Configs.descriptor(primary = nulled<SrtTarget>(), fallback = null)
    engine.send(Input.CodeAnswered(1, Configs.open(descriptor = unprotectable)))
    scheduler.advanceBy(0)
    assertEquals(EndReason.FATAL_ERROR, assertIs<Phase.Ended>(engine.phase).reason)
    assertEquals(1, lines.count { """"kind":"engine-error"""" in it })
  }

  /**
   * A fresh engine paired and armed on a validated network, then [setup], then a second pair whose
   * request no Kotlin caller can build. Returns the phase before and after that pair; [executed] and
   * [lines] hold only its effects.
   */
  private fun malformedPairAfter(setup: List<Input>): Pair<Phase, Phase> {
    onCommand = { e, command -> if (command is Command.Connect) e.send(Input.Connected(command.attemptId)) }
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    for (input in setup) {
      engine.send(input)
      scheduler.advanceBy(if (input is Input.Frames) 500 else 0)
    }
    scheduler.advanceBy(0)
    val before = engine.phase
    executed.clear()
    lines.clear()
    engine.send(nullPair())
    scheduler.advanceBy(0)
    return before to engine.phase
  }

  @Test
  fun `B7 E1 a malformed pair while a broadcast is held is ignored and recorded, as the machine does - never fatal-error`() {
    // Armed, on air, and ended by the operator once live (owner decision 1): the machine ignores a pair in each, so
    // its request never runs. The frames advance half a second apart, as an encoder's do.
    val ready = Input.ReadinessChanged(Configs.READY)
    val live = listOf(ready, Input.Frames(1, 15, 23), Input.Frames(1, 30, 46))
    for (setup in listOf(emptyList(), listOf(ready), live + Input.Stop)) {
      val (before, after) = malformedPairAfter(setup)
      if (Input.Stop in setup) assertIs<Phase.Ended>(before, "the live stop ended it")
      assertEquals(before, after, "after $setup")
      assertTrue(executed.isEmpty(), "after $setup, asked of the platform: $executed")
      assertEquals(1, lines.count { """"kind":"engine-error"""" in it }, "after $setup")
      assertEquals(0, lines.count { """"kind":"ended"""" in it }, "after $setup: an engine-error that ends nothing writes no ended (I1)")
      assertEquals(1, lines.count { """"kind":"intent-ignored"""" in it }, "after $setup")
    }
  }

  @Test
  fun `B6 review m7 a throw from the projection is counted, and the tick carries on`() {
    var failing = true
    val engine = engine(projection = { phase, now -> if (failing) error("projection") else Projection.snapshot(phase, now) }).apply { start() }
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(1_000)
    assertIs<Phase.Armed>(engine.phase, "the inputs still ran")
    assertEquals(7, engine.snapshotFailures, "the five inputs to Armed and two ticks")
    assertTrue(published.isEmpty())
    failing = false
    scheduler.advanceBy(500)
    assertEquals(listOf(1_500L), published.map { it.first })
  }

  @Test
  fun `final review I-2 the snapshot and the record read the wall clock, never the monotonic one`() {
    val engine = engine()
    scheduler.advanceBy(2_000)
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    // FakeClock: monotonic 2_000, wall 1_790_000_002_000, which is 2026-09-21T14:13:22Z. Each change on the
    // way to Armed goes up at once (pairing, paired, the network check, arming, armed), all at that instant.
    assertEquals(List(5) { 1_790_000_002_000L }, published.map { it.second.reportedAtMs })
    val armed = lines.single { """"kind":"armed"""" in it }
    assertTrue(armed.startsWith("""{"at":"2026-09-21T14:13:22.000Z","kind":"armed","""), armed)
  }

  // Owner, 2026-11-26: the record never carries a stream's watch URL. The armed line says the URL's host and
  // the last six characters of the stream id, under the contract's own `host` and `tag` keys.
  @Test
  fun `the armed line names the playback host and a six character tag, never the URL or the stream id`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    val armed = lines.single { """"kind":"armed"""" in it }
    assertTrue(""""host":"customer-x.cloudflarestream.com"""" in armed, armed)
    assertTrue(""""tag":"ff25d2"""" in armed, armed)
    assertFalse("7e8f90" in armed, armed)
    assertFalse("playbackUrl" in armed, armed)
    assertFalse(".m3u8" in armed, armed)
    assertFalse(Configs.STREAM_ID in armed, armed)
    // The sweep: no line of the whole run carries a watch URL or a whole stream id.
    for (line in lines) {
      assertFalse(".m3u8" in line, line)
      assertFalse("cloudflarestream.com/" in line, line)
    }
  }

  @Test
  fun `a signed playback URL gives an armed line with neither host nor tag`() {
    val engine = engine()
    val d = Configs.descriptor()
    val signed =
      BroadcastDescriptor(
        d.primary, d.fallback, d.holdWindowSeconds,
        "https://customer-x.cloudflarestream.com/eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhIn0.c2lnbmF0dXJlLXBhcnQ/manifest/video.m3u8",
        d.label, d.maxDurationMinutes, d.scoreUpdates,
      )
    engine.sendAll(Configs.pairInputs(descriptor = signed, ready = false))
    scheduler.advanceBy(0)
    val armed = lines.single { """"kind":"armed"""" in it }
    assertFalse(""""host":""" in armed, armed)
    assertFalse(""""tag":""" in armed, armed)
    assertFalse("eyJ" in armed, armed)
  }

  @Test
  fun `an RTMPS-only config tags the armed line the same way`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(descriptor = Configs.descriptor(primary = Configs.rtmps, fallback = null), ready = false))
    scheduler.advanceBy(0)
    val armed = lines.single { """"kind":"armed"""" in it }
    assertTrue(""""tag":"ff25d2"""" in armed, armed)
    assertTrue(""""srtOffered":false""" in armed, armed)
  }

  private class SinkCrash : Error("sink crash")

  private class LinkCrash : Error("libsrt.so not found")

  private class BridgeCrash : Error("bridge crash")

  @Test
  fun `final review M-1 an Error from the record sink on the ended line never holds back the End`() {
    var endedFirst = false
    onLine = { line ->
      if (""""kind":"ended"""" in line) {
        endedFirst = Command.End(EndReason.OPERATOR_STOPPED) in executed
        throw SinkCrash()
      }
    }
    val engine = engine()
    engine.live()
    engine.send(Input.Stop)
    // The Error still reaches the scheduler's thread, as the platform's own would.
    assertFailsWith<SinkCrash> { scheduler.advanceBy(0) }
    // Live: A17's record, the End, and A8's final beat, which holds the service.
    assertEquals(listOf(Command.WriteStopped::class, Command.End::class, Command.PostHeartbeat::class), executed.takeLast(3).map { it::class })
    assertEquals(Command.End(EndReason.OPERATOR_STOPPED), executed[executed.size - 2])
    assertTrue(endedFirst, "the platform had the End before the record had the ended line")
    assertEquals(EndReason.OPERATOR_STOPPED, (published.last().second.state as? SnapshotState.Ended)?.reason)
    assertEquals(EndReason.OPERATOR_STOPPED, assertIs<Phase.Ended>(engine.phase).reason)
  }

  @Test
  fun `final review M-1 every effect of a step runs, and the first Error is the one rethrown`() {
    onCommand = { _, command -> if (command is Command.End) throw LinkCrash() }
    onLine = { line -> if (""""kind":"ended"""" in line) throw SinkCrash() }
    onSnapshot = { snapshot -> if (snapshot.state is SnapshotState.Ended) throw BridgeCrash() }
    val engine = engine()
    engine.live()
    engine.send(Input.Stop)
    // The End threw first, then the ended line, then the ended snapshot: each still ran.
    val thrown = assertFailsWith<LinkCrash> { scheduler.advanceBy(0) }
    assertEquals(1, engine.commandFailures, "an Error from the platform is counted too")
    // Plan D §3.4: the step's last line is the pairing's minute of beats, after the End's failure: the claim at 0
    // (answered go-live, so Open) and A8's final beat at 0.5 s, both 20 s into the minute that starts at 1_789_999_980_000.
    val failed = lines[lines.size - 2]
    assertTrue(failed.contains(""""kind":"command-failed"""") && "libsrt.so not found" in failed, failed)
    assertEquals("""{"at":"2026-09-21T14:13:20.500Z","kind":"beats","minuteEpochMs":1789999980000,"sent":2,"failed":0,"word":"Open"}""", lines.last())
    assertIs<SnapshotState.Ended>(published.last().second.state)
    // The later two ride on it, for plan C's crash report.
    assertEquals(listOf(SinkCrash::class, BridgeCrash::class), thrown.suppressed.map { it::class })
  }

  @Test
  fun `final review M-1 one Error thrown by two effects of a step is rethrown once, never suppressed by itself`() {
    // Throwable's own addSuppressed would throw on itself. Kotlin's extension, which the engine calls,
    // skips it (kotlin-stdlib 2.1.20, ExceptionsKt.addSuppressed: `if (this !== exception)`).
    val crash = SinkCrash()
    onLine = { line -> if (""""kind":"ended"""" in line) throw crash }
    onSnapshot = { snapshot -> if (snapshot.state is SnapshotState.Ended) throw crash }
    val engine = engine()
    engine.live()
    engine.send(Input.Stop)
    val thrown = assertFailsWith<SinkCrash> { scheduler.advanceBy(0) }
    assertTrue(thrown === crash)
    assertTrue(thrown.suppressed.isEmpty())
  }

  @Test
  fun `final review M-3 and I-1 a fatal error in a live session keeps how long it was live, and the network fact`() {
    onCommand = { e, command -> if (command is Command.Connect) e.send(Input.Connected(command.attemptId)) }
    val engine = engine { phase, input, now -> if (input == Input.SwitchCamera) error("bug") else SessionMachine.reduce(phase, input, now) }
    engine.sendAll(Configs.pairInputs())
    scheduler.advanceBy(0)
    engine.send(Input.Frames(1, 15, 23))
    scheduler.advanceBy(500)
    // 0.5 s: the first frame that advances. The session is live from here.
    engine.send(Input.Frames(1, 30, 46))
    scheduler.advanceBy(10_000)
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    val ended = assertIs<Phase.Ended>(engine.phase)
    assertEquals(EndReason.FATAL_ERROR, ended.reason)
    assertEquals(10_000L, ended.durationMs)
    assertTrue(ended.networkValidated)
    // A second failure, once ended, is only recorded (final review N-2): the session stays as it ended.
    scheduler.advanceBy(1_500)
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(ended, engine.phase)
    assertEquals(listOf(Command.End(EndReason.FATAL_ERROR)), executed.filterIsInstance<Command.End>())
    assertEquals(2, lines.count { """"kind":"engine-error"""" in it })
    assertEquals(listOf(true), lines.filter { """"kind":"ended"""" in it }.map { """"wasLive":true""" in it }, "the first failure's end only (I1)")
  }

  @Test
  fun `final review N-2 a fatal error after an operator stop is only recorded - the stop stands and one End goes out`() {
    // Owner-visible (final review N-2): plan A keeps a failed session's code for Continue, never a stopped one's.
    val engine = engine { phase, input, now -> if (input == Input.SwitchCamera) error("bug") else SessionMachine.reduce(phase, input, now) }
    engine.live()
    engine.send(Input.Stop)
    scheduler.advanceBy(0)
    val stopped = assertIs<Phase.Ended>(engine.phase)
    assertEquals(EndReason.OPERATOR_STOPPED, stopped.reason)
    val snapshots = published.size
    engine.send(Input.SwitchCamera)
    scheduler.advanceBy(0)
    assertEquals(stopped, engine.phase)
    assertEquals(listOf(Command.End(EndReason.OPERATOR_STOPPED)), executed.filterIsInstance<Command.End>())
    assertEquals(snapshots, published.size, "nothing changed, so nothing new goes up")
    assertEquals(listOf("operator-stopped"), lines.filter { """"kind":"ended"""" in it }.map { Regex(""""reason":"([^"]+)"""").find(it)!!.groupValues[1] }, "the stop's own: the failure once ended writes none (I1)")
    assertEquals(SnapshotState.Ended(EndReason.OPERATOR_STOPPED, durationMs = 0), published.last().second.state, "live from the first frame that advanced, stopped at once")
    assertTrue(""""kind":"engine-error"""" in lines.last() && "bug" in lines.last(), lines.last())
  }

  @Test
  fun `final review N-1 a step's lines go in the machine's order, a failed command's line in its place, before its snapshot`() {
    onCommand = { e, command ->
      if (command is Command.Connect) e.send(Input.Connected(command.attemptId))
      if (command is Command.Rebuild) throw IllegalStateException("encoder busy")
    }
    lateinit var engine: Engine
    var atSnapshot: List<String>? = null
    onSnapshot = { if (clock.mono == 5_000L) atSnapshot = engine.record.lastLines() }
    engine = engine().apply { start() }
    engine.sendAll(Configs.pairInputs())
    // Connected at once and no frame since: at 5 s the watchdog asks for a rebuild, and the platform throws on it.
    scheduler.advanceBy(4_500)
    lines.clear()
    scheduler.advanceBy(500)
    val kinds = lines.map { Regex(""""kind":"([^"]+)"""").find(it)!!.groupValues[1] }
    assertEquals(listOf("video-stalled", "command-failed", "connecting"), kinds)
    assertTrue("Rebuild" in lines[1] && "encoder busy" in lines[1], lines[1])
    assertEquals(lines.last(), atSnapshot?.last(), "the record held the step's last line when its snapshot went up")
  }

  @Test
  fun `final review M-5 a permanent platform failure that quotes a secret is masked in the record`() {
    val engine = engine()
    engine.sendAll(Configs.pairInputs(ready = false))
    scheduler.advanceBy(0)
    executed.clear()
    engine.send(Input.PlatformFailed(1, "srt://h?passphrase=${Configs.PASSPHRASE} cannot open"))
    scheduler.advanceBy(0)
    val ended = lines.single { """"kind":"ended"""" in it }
    assertFalse(Configs.PASSPHRASE in ended, ended)
    assertTrue("passphrase=${SessionRecord.MASK} cannot open" in ended, ended)
    assertEquals(listOf(Command.End(EndReason.FATAL_ERROR), Command.Release), executed)
  }

  @Test
  fun `final review M-6 a log line is posted through the scheduler into the record, scrubbed, on the wall clock`() {
    val engine = engine()
    scheduler.advanceBy(1_500)
    engine.sendAll(Configs.pairInputs(ready = false))
    engine.log(RecordEntry("js.warn", listOf("message" to "retrying with stream key ${Configs.STREAM_KEY}")))
    assertTrue(lines.isEmpty(), "nothing is written off the scheduler's thread")
    scheduler.advanceBy(0)
    // In order with the engine's own lines, after every line of the inputs queued before it.
    // 1_790_000_001_500 is 2026-09-21T14:13:21.500Z.
    assertEquals(1, lines.count { "js.warn" in it })
    assertEquals("""{"at":"2026-09-21T14:13:21.500Z","kind":"js.warn","message":"retrying with stream key ***"}""", lines.last())
  }
}
