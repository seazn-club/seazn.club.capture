package com.seazn.capture.engine.core

/**
 * RootEncoder copy, item 3 (owner, 2026-12-02; N70), after RootEncoder's `ForceRenderer`: when the camera goes quiet, the
 * last frame is drawn into the encoder again, so a hiccup reaches viewers as a held picture, not a gap. A camera frame
 * drawn into the encoder ([camera]) arms it; a repeat is due [QUIET_MS] after the last camera frame, then every
 * [EVERY_MS], for at most [LIMIT_MS] after it (the stall watch's `STALL_MS`: a repeat bridges a hiccup and never stands
 * in for a camera). Each repeat is stamped one [EVERY_MS] past the last stamp drawn, and a camera frame stamped at or
 * before a drawn stamp is not drawn into the encoder, so the encoder's timestamps only move forward.
 *
 * [forget] when there is nothing to repeat into or from: the stream input removed (a source swap, the slate), a new
 * encoder surface, the encoder gate shut, the processor released.
 *
 * Not thread-safe: the processor's GL thread only.
 */
class FrameRepeats {
  sealed interface Tick {
    /** Draw the last frame again, stamped [ptsNs]; tick again in [nextInMs]. */
    data class Repeat(val ptsNs: Long, val nextInMs: Long) : Tick

    /** Nothing yet: tick again in [inMs]. */
    data class Wait(val inMs: Long) : Tick

    /** Nothing to repeat until the next camera frame. */
    data object Idle : Tick
  }

  private var frameAtMs: Long? = null
  private var repeatAtMs: Long? = null
  private var stampNs: Long? = null

  /** A camera frame at [nowMs] stamped [ptsNs]: true when it is drawn into the encoder, false when a repeat is past it. */
  fun camera(nowMs: Long, ptsNs: Long): Boolean {
    frameAtMs = nowMs
    repeatAtMs = null
    val drawn = stampNs?.let { ptsNs > it } ?: true
    if (drawn) stampNs = ptsNs
    return drawn
  }

  fun tick(nowMs: Long): Tick {
    val frameAt = frameAtMs ?: return Tick.Idle
    val stamp = checkNotNull(stampNs) { "a camera frame always leaves a stamp" }
    if (nowMs - frameAt >= LIMIT_MS) return Tick.Idle
    val due = repeatAtMs ?: (frameAt + QUIET_MS)
    if (nowMs < due) return Tick.Wait(due - nowMs)
    val repeat = stamp + EVERY_MS * NS_PER_MS
    stampNs = repeat
    repeatAtMs = nowMs + EVERY_MS
    return Tick.Repeat(repeat, EVERY_MS)
  }

  fun forget() {
    frameAtMs = null
    repeatAtMs = null
    stampNs = null
  }

  companion object {
    /** Three frames at 30 fps: past a camera's normal jitter. */
    const val QUIET_MS = 100L

    /** One frame at 30 fps, the encode's rate. */
    const val EVERY_MS = 33L

    /** The stall watch's: past it, the camera has stalled and the watch acts. */
    const val LIMIT_MS = StallWatchdog.STALL_MS

    private const val NS_PER_MS = 1_000_000L
  }
}
