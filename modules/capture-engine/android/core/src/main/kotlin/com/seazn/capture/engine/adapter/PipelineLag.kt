package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry

/**
 * Stall fix D (the on-air stall diagnosis §4 D): the largest capture→endpoint lag of each wall-clock second, said at the
 * first frame of a later second, and only when it passed [LIMIT_MS]. The glue's capture clock writes it as
 * `pipeline-lag {lagMs}`. A starved collector holds frames and releases them in a burst, so the burst's second carries
 * the hold; a second with no frames says nothing. Review M6 and round 3 (the controller's): once [RUN_LINES] seconds
 * within [WINDOW_SECONDS] passed the limit, said or not, in a row or not, a lag says one line per [THROTTLE_SECONDS],
 * `pipeline-lag {lagMs, count}` (the largest since the last line, and the seconds over it covers), so a lag over and under
 * the limit each second is capped too. A run of more than [RUN_LINES] seconds in a row ends at a second at or under the
 * limit, which says `pipeline-lag {state: cleared, count, lagMs}` (the run's seconds, and the largest lag not yet said,
 * 0 when every one was). One caller at a time: the pipeline's video collector.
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

  /** The seconds over the limit within the last [WINDOW_SECONDS], oldest first. */
  private val overs = ArrayDeque<Long>()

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
    while (overs.isNotEmpty() && overs.first() <= at - WINDOW_SECONDS) overs.removeFirst()
    val throttled = overs.size >= RUN_LINES
    overs.addLast(at)
    if (throttled && at - saidSecond < THROTTLE_SECONDS) return null
    val fields = if (throttled) listOf("lagMs" to heldMs, "count" to held) else listOf("lagMs" to ms)
    saidSecond = at
    heldMs = 0
    held = 0
    return RecordEntry("pipeline-lag", fields)
  }

  private fun cleared(): RecordEntry? {
    val count = run
    run = 0
    if (count <= RUN_LINES) return null // what it held rides the next line
    val line = RecordEntry("pipeline-lag", listOf("state" to CLEARED, "count" to count, "lagMs" to heldMs))
    heldMs = 0
    held = 0
    return line
  }

  /** A new attempt says nothing of the old one's last second. */
  @Synchronized
  fun newAttempt() {
    maxMs = 0
  }

  companion object {
    const val LIMIT_MS = 500L

    /**
     * Review M6 and round 3 (the controller's rulings): seconds over the limit within [WINDOW_SECONDS] before a lag is said
     * once per [THROTTLE_SECONDS], and in a row before its end is a `cleared` line.
     */
    const val RUN_LINES = 10
    const val THROTTLE_SECONDS = 10
    const val WINDOW_SECONDS = 60
    const val CLEARED = "cleared"
  }
}
