package com.seazn.capture.engine.core

import java.util.concurrent.atomic.AtomicLong

/**
 * Sponsor airtime (spec §6.4.1, §6.4.3): what the GL thread knows of the score layer, frame by frame, for the session's
 * [ProofPolicy]. Two facts, one boolean add a camera frame:
 *
 * - **The capture.** [ask] names a ticket to capture; the next camera frame that has the score layer's picture takes it,
 *   once ([frame]). A processor with no picture never takes it, so another that has one can. A new ask replaces one not
 *   yet taken: at most one capture is waiting here.
 * - **In video.** [inVideoTotalMs] is the running sum of camera-frame intervals in which the score was drawn into at
 *   least one streaming encoder output: each frame with a picture adds the interval since the last frame with a picture
 *   when its score went into the video, at most [MAX_GAP_MS] (a stalled camera put nothing in the video). Frames with no
 *   picture neither add nor move the last frame.
 *
 * [ask] from the scheduler thread, [frame] from a processor's GL thread, [inVideoTotalMs] from any thread. [frame] is
 * synchronized only against another processor's GL thread (a streamer makes two); it never waits on any other thread.
 * It holds nothing of a picture.
 */
class ScoreFrames {
  private val asked = AtomicLong(NONE)

  @Volatile private var total = 0L
  private var lastFrameMs: Long? = null

  /** The scheduler thread: capture on the next frame with a picture, replacing a ticket not yet taken. */
  fun ask(ticket: Long) {
    asked.set(ticket)
  }

  /**
   * A processor's GL thread, once a camera frame. Adds the interval since the last frame with a picture to the in-video
   * total when [inVideo] (capped at [MAX_GAP_MS]). Returns the ticket to capture on this frame, taken once, only when
   * [hasPicture]; a processor with no picture never takes it.
   */
  @Synchronized
  fun frame(nowMs: Long, hasPicture: Boolean, inVideo: Boolean): Long? {
    if (!hasPicture) return null
    val last = lastFrameMs
    if (last != null && inVideo) total += (nowMs - last).coerceIn(0, MAX_GAP_MS)
    lastFrameMs = nowMs
    return asked.getAndSet(NONE).takeIf { it != NONE }
  }

  /** Any thread: the in-video total so far, a volatile read. */
  fun inVideoTotalMs(): Long = total

  companion object {
    /** The most one camera-frame interval adds: a camera that stalled for longer put nothing new in the video. */
    const val MAX_GAP_MS = 100L

    /** No ticket waiting: tickets count up from 1 ([ProofState.lastTicket]). */
    private const val NONE = 0L
  }
}
