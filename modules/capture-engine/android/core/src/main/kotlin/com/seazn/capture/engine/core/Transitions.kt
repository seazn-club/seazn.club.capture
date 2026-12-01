package com.seazn.capture.engine.core

/**
 * Stall fix C: a change the phone goes through that starves the app's media threads for 0.3–2 s on OxygenOS (build
 * 1470, record R-2Q5Q; diagnosis 2026-11-30 §0): the screen going off or on, and the app's activity losing or regaining
 * the foreground. The glue reports each as it happens ([Input.Transitioned]).
 */
enum class Transition(override val wire: String) : Wire {
  SCREEN_OFF("screen-off"),
  SCREEN_ON("screen-on"),
  FOCUS_LOST("focus-lost"),
  FOCUS_GAINED("focus-gained"),
}

/**
 * The owner's ruling R-S1 (2026-11-30, "Wait, don't restart"): a not-delivered restart never goes within
 * [TRANSITION_QUIET_MS] of a [Transition]. The playlist a transition held back is late, not lost, and a restart then
 * starts its new encoder on a starved phone (the 22:38:18 restart of R-2Q5Q, during a lock, lost 1.58 s at the sink and
 * needed a fourth restart). The verdict is judged again at the first look after the window.
 */
internal object Transitions {
  /** The brief's "about 10 s": the starvation lasts up to 2 s and Cloudflare's playlist lists late segments later. */
  const val TRANSITION_QUIET_MS = 10_000L

  /** Review M3 (the controller's ruling): a restart held this long in a row goes anyway. */
  const val HOLD_LIMIT_MS = 30_000L

  /** Inside the window of the transition at [atMs], or none heard ([atMs] null). */
  fun quiet(atMs: Long?, nowMs: Long): Boolean = atMs != null && nowMs - atMs < TRANSITION_QUIET_MS

  /**
   * Whether a restart due at [nowMs] waits: outside every window it goes ([Holding.CLEAR]); inside one it is held, until
   * restarts have been held [HOLD_LIMIT_MS] in a row ([Holding.RELEASED], review M3), so transitions under 10 s apart
   * never hold a real stall for good. A released row holds nothing more, a verdict's backoff wait included, until it
   * ends ([ended]).
   */
  fun holding(session: Session, nowMs: Long): Holding =
    when {
      !quiet(session.transitionAtMs, nowMs) -> Holding.CLEAR
      session.holdingSinceMs?.let { nowMs - it >= HOLD_LIMIT_MS } == true -> Holding.RELEASED
      else -> Holding.HELD
    }

  /** A restart is held now: the count starts at the first hold of a row. */
  fun held(session: Session, nowMs: Long): Session = session.copy(holdingSinceMs = session.holdingSinceMs ?: nowMs)

  /** The row is over: a window passed, or the playlist was seen delivering. */
  fun ended(session: Session): Session = session.copy(holdingSinceMs = null, holdReleased = false)

  /** A restart goes now ([holding] CLEAR or RELEASED): outside a window the row ends; a row that ran out says so once. */
  fun freed(session: Session, holding: Holding, nowMs: Long): Pair<Session, List<Command>> =
    when {
      holding == Holding.CLEAR -> ended(session) to emptyList()
      session.holdReleased -> session to emptyList()
      else -> {
        val line = RecordEntry("restart-released", listOf("ms" to nowMs - (session.holdingSinceMs ?: nowMs)))
        session.copy(holdReleased = true) to listOf(Command.Record(line))
      }
    }

  /** How long the window of the session's last transition has left at [nowMs]. */
  fun leftMs(session: Session, nowMs: Long): Long = (session.transitionAtMs ?: nowMs) + TRANSITION_QUIET_MS - nowMs

  /**
   * A held broadcast keeps when its last transition came; with none held there is nothing a window could hold. Stall fix
   * D: every transition while paired (Paired to On air, [beating]) is a `transition {state}` line, held broadcast or not;
   * unpaired there is nothing for it to explain (review M5).
   */
  fun heard(phase: Phase, transition: Transition, now: Now): Step {
    if (phase.beating == null) return Step(phase)
    val line = listOf(Command.Record(RecordEntry("transition", listOf("state" to transition.wire))))
    val session = phase.session ?: return Step(phase, line)
    // N62: and it opens the `srt-stats` window with a new stretch, so the record shows each second SRT sent across it.
    return Step(phase.withSession(session.copy(transitionAtMs = now.monoMs, srtStats = session.srtStats.transitioned(now.monoMs))), line)
  }
}

/** Review M3: what a transition's window does to a restart due now. */
enum class Holding {
  CLEAR,
  HELD,
  RELEASED,
}
