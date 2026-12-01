package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry

/**
 * Stall fix D (the on-air stall diagnosis §4 D): the largest capture→endpoint lag of each wall-clock second, said at the
 * first frame of a later second, and only when it passed [LIMIT_MS]. The glue's capture clock writes it as
 * `pipeline-lag {lagMs}`. A starved collector holds frames and releases them in a burst, so the burst's second carries
 * the hold; a second with no frames says nothing. Review M6: after [RUN_LINES] lines in a row, a standing lag says one
 * line per [THROTTLE_SECONDS], `pipeline-lag {lagMs, count}` (the largest since the last line, and the seconds over it
 * covers), until a second at or under the limit, which says `pipeline-lag {state: cleared, count}` (the run's seconds).
 * One caller at a time: the pipeline's video collector.
 */
class PipelineLag {
  private var second = Long.MIN_VALUE
  private var maxMs = 0L

  /** Seconds over the limit in a row. */
  private var run = 0

  /** The last second said, and the largest lag and the seconds over the limit since it. */
  private var saidSecond = Long.MIN_VALUE
  private var heldMs = 0L
  private var held = 0

  /** A video frame reached the endpoint [lagMs] after its capture, at wall time [nowMs]: the line it closes, if any. */
  @Synchronized
  fun frame(lagMs: Long, nowMs: Long): RecordEntry? {
    val at = Math.floorDiv(nowMs, 1_000L)
    if (second == at) {
      maxMs = maxOf(maxMs, lagMs)
      return null
    }
    val closed = second
    val closedMs = maxMs
    second = at
    maxMs = lagMs
    return if (closedMs > LIMIT_MS) over(closed, closedMs) else cleared()
  }

  private fun over(at: Long, ms: Long): RecordEntry? {
    run += 1
    heldMs = maxOf(heldMs, ms)
    held += 1
    val throttled = run > RUN_LINES
    if (throttled && at - saidSecond < THROTTLE_SECONDS) return null
    val fields = if (throttled) listOf("lagMs" to heldMs, "count" to held) else listOf("lagMs" to ms)
    saidSecond = at
    heldMs = 0
    held = 0
    return RecordEntry("pipeline-lag", fields)
  }

  private fun cleared(): RecordEntry? {
    val count = run
    run = 0 // what it held is wiped by the next run's first line, which is never throttled
    return if (count > RUN_LINES) RecordEntry("pipeline-lag", listOf("state" to CLEARED, "count" to count)) else null
  }

  /** A new attempt says nothing of the old one's last second. */
  @Synchronized
  fun newAttempt() {
    maxMs = 0
  }

  companion object {
    const val LIMIT_MS = 500L

    /** Review M6 (the controller's ruling): lines in a row before a standing lag is said once per [THROTTLE_SECONDS]. */
    const val RUN_LINES = 10
    const val THROTTLE_SECONDS = 10
    const val CLEARED = "cleared"
  }
}
