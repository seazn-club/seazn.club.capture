package com.seazn.capture.engine.adapter

/**
 * Stall fix D (the on-air stall diagnosis §4 D): the largest capture→endpoint lag of each wall-clock second, said at the
 * first frame of a later second, and only when it passed [LIMIT_MS]. The glue's capture clock writes it as
 * `pipeline-lag {lagMs}`. A starved collector holds frames and releases them in a burst, so the burst's second carries
 * the hold; a second with no frames says nothing. One caller at a time: the pipeline's video collector.
 */
class PipelineLag {
  private var second = Long.MIN_VALUE
  private var maxMs = 0L

  /** A video frame reached the endpoint [lagMs] after its capture, at wall time [nowMs]: the closed second's lag, if over. */
  @Synchronized
  fun frame(lagMs: Long, nowMs: Long): Long? {
    val at = Math.floorDiv(nowMs, 1_000L)
    if (second == at) {
      maxMs = maxOf(maxMs, lagMs)
      return null
    }
    val closed = maxMs
    second = at
    maxMs = lagMs
    return closed.takeIf { it > LIMIT_MS }
  }

  /** A new attempt says nothing of the old one's last second. */
  @Synchronized
  fun newAttempt() {
    maxMs = 0
  }

  companion object {
    const val LIMIT_MS = 500L
  }
}
