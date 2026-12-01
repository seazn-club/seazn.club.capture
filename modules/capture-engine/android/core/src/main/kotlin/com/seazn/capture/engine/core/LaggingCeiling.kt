package com.seazn.capture.engine.core

/**
 * Review I1, the owner's ruling (2026-12-01, "Restart after 3 min (Rec)", after F-P5-13): R-S1 waits out a clean-link
 * `lagging` verdict, but F-P5-13's drip advanced under 20 s apart while falling ~500 s behind, and only a new session
 * fixed it. So a `lagging` verdict that stands on every look for [LAGGING_CEILING_MS] outside every transition window
 * goes to judgement once, through the normal restart path ([Deliveries.judged]: the window and M3's release still
 * apply), with one `lagging-ceiling {ms}` line. A measured look that is not lagging, or a transition's window, starts the
 * count again; a look with no evidence (a failed fetch) leaves it. After the restart the new connection's first look
 * starts it from zero.
 */
internal object LaggingCeiling {
  /** The owner's 3 minutes, on the monotonic clock. */
  const val LAGGING_CEILING_MS = 180_000L

  /** The session's count after a look: [measured] is whether the look saw the playlist (a new lag point). */
  fun counted(session: Session, verdict: NotDelivered?, measured: Boolean, nowMs: Long): Session =
    when {
      Transitions.quiet(session.transitionAtMs, nowMs) -> session.copy(laggingSinceMs = null)
      verdict?.cause == NotDeliveredCause.LAGGING -> session.copy(laggingSinceMs = session.laggingSinceMs ?: nowMs)
      measured -> session.copy(laggingSinceMs = null)
      else -> session
    }

  /** The lag has stood [LAGGING_CEILING_MS]. */
  fun due(session: Session, nowMs: Long): Boolean = session.laggingSinceMs?.let { nowMs - it >= LAGGING_CEILING_MS } == true

  /**
   * The line for a `lagging` verdict judged with the ceiling due, else none. A `stalled` one (a master that says nothing
   * is live keeps the count, since it measures nothing) is its own cause, never the ceiling's.
   */
  fun lines(session: Session, verdict: NotDelivered, nowMs: Long): List<Command> {
    val since = session.laggingSinceMs ?: return emptyList()
    if (verdict.cause != NotDeliveredCause.LAGGING || !due(session, nowMs)) return emptyList()
    return listOf(Command.Record(RecordEntry("lagging-ceiling", listOf("ms" to nowMs - since))))
  }
}
