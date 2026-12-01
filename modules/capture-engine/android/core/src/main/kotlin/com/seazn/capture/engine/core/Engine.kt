package com.seazn.capture.engine.core

/** Plan C's adapters: carry out one command. Called on the scheduler's thread; must not block. */
fun interface CommandSink {
  fun execute(command: Command)
}

/** Plan C's bridge: hand one snapshot up to JavaScript. Called on the scheduler's thread; must not block. */
fun interface SnapshotSink {
  fun publish(snapshot: Snapshot)
}

/**
 * The driver: the only stateful object in the core. Every input — an intent from the bridge, a fact
 * from an adapter, its own tick — is posted to the injected [Scheduler] and run there one at a time,
 * so the reducer never sees two inputs at once and a command that answers synchronously is simply
 * the next input. It holds no rule: those are all in [SessionMachine].
 *
 * Threads: [send] may be called from any thread. [start] and [stop] must run on the scheduler's
 * thread (post them through the scheduler), because the tick reads what they write. The public
 * fields are written only there and are volatile, so any thread reads a current value.
 */
class Engine(
  private val clock: Clock,
  private val scheduler: Scheduler,
  private val commands: CommandSink,
  private val snapshots: SnapshotSink,
  val record: SessionRecord,
  private val reducer: (Phase, Input, Now) -> Step = SessionMachine::reduce,
  private val projection: (Phase, Now) -> Snapshot = Projection::snapshot,
  /** R6 of the D3 findings design: Idle, or Idle naming a Forget the last process wrote and JS may not have heard. */
  initial: Phase = Phase.Idle(),
) {
  @Volatile
  var phase: Phase = initial
    private set

  /** Commands the platform threw on. Each is also a record line. */
  @Volatile
  var commandFailures: Int = 0
    private set

  /** Snapshots that were not handed up: the projection or the bridge threw. Counted only: the next tick sends a fresh one. */
  @Volatile
  var snapshotFailures: Int = 0
    private set

  /** The last snapshot published, as [Snapshot.shown] reads it. Scheduler thread. */
  private var lastShown: Snapshot? = null

  /** S12: when the last `snapshot-failed` line was written, and the failures since it. Scheduler thread. */
  private var failedSaidAtMs: Long? = null
  private var failedUnsaid = 0
  private var failedError: String? = null
  private var ticking: Cancellable? = null

  /** Starts the tick. Idempotent. On the scheduler's thread only. */
  fun start() {
    if (ticking == null) scheduleTick()
  }

  /** Stops the tick. On the scheduler's thread only: a tick running elsewhere could reschedule itself. */
  fun stop() {
    ticking?.cancel()
    ticking = null
  }

  /** Thread-safe as far as the [Scheduler] is. Returns at once: intents, not RPC (AGENTS §2). */
  fun send(input: Input) {
    scheduler.schedule(0) { process(input) }
  }

  /**
   * Appends [entry] to the record, posted through the scheduler like every input, so the record has
   * one writer (carry 12). The line is stamped when the scheduler runs it, not when [log] was called:
   * a line logged just before an input that is already queued is written, and timed, after it.
   */
  fun log(entry: RecordEntry) {
    scheduler.schedule(0) { record.append(clock.now().wallMs, entry) }
  }

  /**
   * The next tick is scheduled in a `finally` (carry 15): an `Error` from a tick still reaches the
   * scheduler's thread, where plan C's adapter reports it, but it never stops the tick for good. A
   * tick reschedules only while it is still the engine's tick, so a [stop] from inside it is the last
   * one, and a [stop] then [start] from inside it leaves exactly one tick running.
   */
  private fun scheduleTick() {
    lateinit var tick: Cancellable
    tick =
      scheduler.schedule(TICK_MS) {
        try {
          process(Input.Tick)
        } finally {
          if (ticking === tick) scheduleTick()
        }
      }
    ticking = tick
  }

  /**
   * One input, contained (B6 review m7): an exception inside the machine, or while protecting the
   * secrets of a pair or a code answer that would take effect, ends the pairing fatal-error, never
   * paired or armed with its secrets unprotected: its `engine-error` line, then the `ended` line every
   * end writes (Batch 13, I1); an exception from a command, the record's sink or
   * the snapshot is counted. No exception reaches the scheduler's thread. A pair or a code answer the
   * machine does not act on never reaches the platform: an exception while protecting it is
   * recorded, and the pairing carries on (B7 E1).
   * Once the session has ended, an exception inside the machine is only recorded: the first end reason
   * stands and no second End goes out (final review N-2).
   *
   * An `Error` is not the engine's to catch, and it does reach the scheduler's thread (carry 15), but
   * never halfway through a step (final review M-1). The platform's commands go first, so nothing
   * the record or the snapshot throws can hold one back, an End least of all; then every record line,
   * in the machine's order, then the snapshot. Each runs whatever the one before it threw, and the
   * first `Error` is rethrown once all of them have, with any later ones attached as suppressed. One
   * from the machine itself is thrown before the step changes anything.
   */
  private fun process(input: Input) {
    val now = clock.now()
    val step = reduced(input, now)
    val ending = step.phase is Phase.Ended && phase !is Phase.Ended
    phase = step.phase
    val errors = mutableListOf<Throwable>()
    val lines = mutableListOf<RecordEntry>()
    for (command in step.commands) {
      if (command is Command.Record) lines += command.entry else contained(errors) { execute(command, lines) }
    }
    for (entry in lines) contained(errors) { record.append(now.wallMs, entry) }
    contained(errors) { publish(input, now) }
    // Review of batch 2, item 4: the session's end says the failures the minute held back.
    if (ending) contained(errors) { flushFailed(now) }
    val first = errors.firstOrNull() ?: return
    for (later in errors.drop(1)) first.addSuppressed(later)
    throw first
  }

  private fun reduced(input: Input, now: Now): Step =
    try {
      val unprotected = protectFailure(input)
      // A secret that could not be protected is never handed to an input that would act on it.
      if (unprotected != null && acts(input)) throw unprotected
      val reduced = reducer(phase, input, now)
      if (unprotected == null) reduced else reduced.copy(commands = listOf(engineError(unprotected)) + reduced.commands)
    } catch (failure: Exception) {
      if (phase is Phase.Ended) Step(phase, listOf(engineError(failure)))
      else {
        // Release only where a Hold went (review C0b M4). The end writes `ended` as every end does (Batch 13, I1).
        val release = if (phase.holdsService) listOf(Command.Release) else emptyList()
        val lines = listOf(engineError(failure), SessionMachine.endedLine(phase, EndReason.FATAL_ERROR))
        val fatal = Step(phase.ended(EndReason.FATAL_ERROR, now), lines + Command.End(EndReason.FATAL_ERROR) + release)
        // The machine did not take this step, so its minute of beats is written here (plan D §3.4, B2 review Minor 1).
        BeatLogs.closed(phase, NeverLiveRetries.closed(phase, FloorCuts.closed(phase, fatal)))
      }
    }

  /**
   * A pair from Idle, Pairing or Paired (a re-pair while permissions are asked acts too), or a code
   * answer at Arming: the inputs whose secrets reach the platform.
   */
  private fun acts(input: Input): Boolean =
    (input is Input.Pair && (phase is Phase.Idle || phase is Phase.Pairing || phase is Phase.Paired)) ||
      (input is Input.CodeAnswered && phase is Phase.Arming)

  /** Runs [effect]; what it throws is kept in [errors], so the step's next effect still runs. */
  private inline fun contained(errors: MutableList<Throwable>, effect: () -> Unit) {
    try {
      effect()
    } catch (failure: Throwable) {
      errors += failure
    }
  }

  /**
   * Protects an input's secrets before any line can carry them: the token at a pair, and the code in
   * free text only (M3); the credentials at an open code answer; and the score page's link in any answer's waiting
   * fields (Stage A final review M2), a beat's or a code answer's, before a Hold and whether or not one comes. The
   * exception, when protecting threw.
   */
  private fun protectFailure(input: Input): Exception? =
    try {
      when (input) {
        is Input.Pair -> record.protect(input.request.secrets(), inTextOnly = input.request.textSecrets())
        is Input.CodeAnswered -> (input.answer as? CodeAnswer.Open)?.descriptor?.let { record.protect(it.secrets(), notInUrls = it.streamIds()) }
        else -> Unit
      }
      waitingPage(input)?.let { record.protect(listOf(it)) }
      null
    } catch (failure: Exception) {
      failure
    }

  /** The score page's link an input's waiting fields carry, if any (M2). */
  private fun waitingPage(input: Input): String? {
    val waiting =
      when (input) {
        is Input.HeartbeatAnswered -> (input.response as? HeartbeatResponse.Answered)?.reply?.waiting
        is Input.CodeAnswered ->
          when (val answer = input.answer) {
            is CodeAnswer.Open -> answer.waiting
            is CodeAnswer.Waiting -> answer.waiting
            else -> null
          }
        else -> null
      }
    return waiting?.scoreOverlay?.url?.takeIf { it.isNotBlank() }
  }

  private fun engineError(failure: Exception): Command = Command.Record(RecordEntry("engine-error", listOf("message" to failure.toString())))

  /**
   * On every tick, and at once when an input changes what the snapshot shows, state or not (review
   * C4c I-1): a refusal, a readiness check, the automatic switch. The intent's ack, posted after its
   * tasks, then follows every change it caused itself (CD8). Telemetry alone waits for the tick.
   */
  private fun publish(input: Input, now: Now) {
    try {
      val snapshot = projection(phase, now)
      val shown = snapshot.shown()
      if (input != Input.Tick && shown == lastShown) return
      lastShown = shown
      snapshots.publish(snapshot)
      // Review of batch 2, item 4: a snapshot that goes up again says the failures held back, at the line's own rate
      // (re-review of d006c2dd, item 1): failures and recoveries by turns never write a line each.
      if (failedSaidAtMs?.let { now.monoMs - it >= SNAPSHOT_LINE_MS } != false) flushFailed(now)
    } catch (failure: Exception) {
      snapshotFailures += 1
      snapshotFailed(failure, now)
    }
  }

  /**
   * S12: a failed snapshot is counted, and said: at once the first time, then at most once a [SNAPSHOT_LINE_MS] with the
   * failures since the last line. The class name only, never the message, which may quote what it failed on (CD30).
   */
  private fun snapshotFailed(failure: Exception, now: Now) {
    failedUnsaid += 1
    failedError = failure::class.java.simpleName
    val said = failedSaidAtMs
    if (said != null && now.monoMs - said < SNAPSHOT_LINE_MS) return
    failedSaidAtMs = now.monoMs
    flushFailed(now)
  }

  /** The `snapshot-failed` line for the failures not yet said, if any, which restarts the line's minute. */
  private fun flushFailed(now: Now) {
    if (failedUnsaid == 0) return
    failedSaidAtMs = now.monoMs
    val line = RecordEntry("snapshot-failed", listOf("error" to failedError, "count" to failedUnsaid))
    failedUnsaid = 0
    record.append(now.wallMs, line)
  }

  /** A command the platform throws on is counted and gets a line in [lines], in its place; an `Error` is rethrown too. */
  private fun execute(command: Command, lines: MutableList<RecordEntry>) {
    try {
      commands.execute(command)
    } catch (failure: Throwable) {
      commandFailures += 1
      lines += RecordEntry("command-failed", listOf("message" to "${command::class.simpleName}: $failure"))
      if (failure !is Exception) throw failure
    }
  }

  companion object {
    /** Twice a second: the watchdog's cadence in P5, and a snapshot at least once a second (AGENTS §2). */
    const val TICK_MS = 500L

    /** S12: at most one `snapshot-failed` line a minute, as `engine-error`'s facts lines are (G3). */
    const val SNAPSHOT_LINE_MS = 60_000L
  }
}
