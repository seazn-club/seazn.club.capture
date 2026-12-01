package com.seazn.capture.engine.core

/**
 * Review I1, the owner's ruling (2026-12-01, "Restart after 3 min (Rec)", after F-P5-13): R-S1 waits out a clean-link
 * lag, but F-P5-13's drip advanced under 20 s apart while falling ~500 s behind, and only a new session fixed it. So
 * the delayed word ([DeliveryWatch.lagging], what the operator reads as "Viewers' picture is delayed") that has held for
 * [LAGGING_CEILING_MS] outside every transition window goes to judgement once, as a `lagging` verdict through the normal
 * restart path ([Deliveries.judged]: the window and M3's release still apply), with one `lagging-ceiling {ms}` line.
 *
 * The count follows the word, never the raw verdict (pre-merge item 1; the controller's ruling, 2026-12-01: it starts
 * whenever the word holds, after a transition's window too): the word starts at 20 s of growth in a minute and ends only
 * under 10 s, so a drip of 10–20 s a minute holds it with no `lagging` verdict at all, and a ceiling that waited for one
 * would leave "delayed" up for the rest of the match. A drip at 10–20 s a minute from the start never starts the word,
 * so the ceiling never covers it. The word holding starts the count or keeps it; a measured look once the word is off,
 * or a transition's window, starts it again; a look with no evidence (a failed fetch, a master that says nothing is
 * live) leaves it. Once due it goes at the next measured look while the word holds ([verdict]); on a link that failed
 * lately it restarts through the stuck ladder, like any verdict there (the controller's ruling, 2026-12-01). The restart
 * throws away what Cloudflare holds, as any restart does. A restart's new session has no word, and its first measured
 * look ends the count.
 */
internal object LaggingCeiling {
  /** The owner's 3 minutes, on the monotonic clock. */
  const val LAGGING_CEILING_MS = 180_000L

  /** The count after a look, [session] holding the look's watch; [measured]: the look saw the playlist (a new lag point). */
  fun counted(session: Session, measured: Boolean, nowMs: Long): Session =
    when {
      Transitions.quiet(session.transitionAtMs, nowMs) -> session.copy(laggingSinceMs = null)
      session.delivery.lagging -> session.copy(laggingSinceMs = session.laggingSinceMs ?: nowMs)
      measured -> session.copy(laggingSinceMs = null)
      else -> session
    }

  /** The word has held [LAGGING_CEILING_MS]. */
  fun due(session: Session, nowMs: Long): Boolean = session.laggingSinceMs?.let { nowMs - it >= LAGGING_CEILING_MS } == true

  /**
   * The verdict a look judges: the watch's own ([watched]: a stall is its own cause, and a `lagging` one keeps its own
   * numbers), else the ceiling's, a `lagging` verdict with the watch's growth, at a measured look with the word holding
   * and the ceiling due. A look with no evidence is never a verdict.
   */
  fun verdict(session: Session, watched: NotDelivered?, measured: Boolean, nowMs: Long): NotDelivered? {
    if (watched != null) return watched
    val watch = session.delivery
    if (!measured || !watch.lagging || !due(session, nowMs)) return null
    return NotDelivered(NotDeliveredCause.LAGGING, watch.sinceAdvanceMs, watch.lagGrowthMs)
  }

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
