package com.seazn.capture.engine.adapter

/**
 * The microphone's stamp-and-gap rule (focus-edge A/V design, 2026-12-02; N66). StreamPack 3.2.1 stamps each buffer
 * with `AudioTimestamp.nanoTime`, the time of the NEWEST frame the mic holds, so a backlog of unread audio moved every
 * later stamp (R-RE1N: audio +145 ms ahead of video after the first focus edge). This stamps a buffer with its FIRST
 * sample's capture time on the monotonic clock (`TIMEBASE_MONOTONIC`, `System.nanoTime`'s, as StreamPack's
 * `TimeUtils.currentTime` and the camera's are), in µs:
 *
 * `t_first = nanoTime − (framePosition − framesReadBefore) × 1e9 / rate`
 *
 * `framesReadBefore` counts frames read since the recording's start ([restart]): AOSP's `AudioRecord::start` zeroes
 * the client's frames read and rebases the server position onto it, and the position counts only frames released to
 * the client, so frames the mic lost to an overrun are not counted and the next buffer's `t_first` lands after them:
 * the gap. A backlog over max(the recording's buffer and this read, 2 s) is no stamp, and is counted: the position
 * did not count from zero at the start (review M4, the guard on that AOSP reading), which carries a whole earlier
 * recording, seconds to minutes. A read delayed at a lock or Home holds up to about 1 s of real backlog, and the
 * recording may hold more than the size asked for, so the bound is never the buffer alone (the controller's ruling on
 * re-review N2, fix round 2). A stamp at or before the
 * previous one moves to the previous end; a buffer with no usable timestamp continues from the previous end, counted in
 * frames from the last real stamp so a buffer of 2 048 frames (42 666.67 µs) never drifts (review M5); the first one,
 * with nothing before it, ends at the monotonic now. "Buffer" below is the normal read, the largest one seen (review M2:
 * a read cut short by a stop is not the size of the silence). N74 (review I1): a real stamp within [FOLLOW_ON_US] of the
 * previous end, either side, is that end, so reads under a starved phone's timestamp jitter follow on exactly and
 * [MicQueue] joins them; each such step moves the audio by at most that from its own timestamp, and never further,
 * since the next stamp is measured against the end it continued. A gap over max(1.5 × buffer, 30 ms) and up to 2 s is
 * filled with silent buffers of that size, stamped from the previous end, at most [MAX_SILENT] of them; a longer one is
 * not filled (the session's own rules apply) and is counted ([gapReport], [flush]). Pure: no Android. Synchronized: the
 * mic's own reader stamps (N71), the audio encoder's thread reports, the start restarts, the stop flushes.
 *
 * N71 kept the 2 s limit (the controller's ruling): R-489H's 2–2.8 s gaps came from a mic read on the encoder's path,
 * which a reader of its own with a 500 ms recording ([MicPlan]) removes; a gap over 2 s now means an urgent-audio thread
 * starved for 2.5 s or the recording interrupted, which silence would only hide, and the fill would crowd [MicQueue]'s
 * 4 s. The silence for a gap is its normal read, 1 024 frames, so 2 s at 48 kHz is 94 buffers, under [MAX_SILENT].
 */
class AudioClock(
  private val sampleRate: Int,
  private val bytesPerFrame: Int,
  /** The recording's buffer, in bytes, as the platform granted it (N71: 500 ms asked): the most backlog the mic holds. */
  bufferBytes: Int,
  /** The monotonic clock in ns, for the first buffer only when it has no timestamp. */
  private val nowNanos: () -> Long = System::nanoTime,
) {
  /** One `AudioRecord.getTimestamp(TIMEBASE_MONOTONIC)` answer: the newest frame's position and its capture time. */
  data class Stamp(val nanoTime: Long, val framePosition: Long)

  sealed interface Next {
    /** A real buffer, stamped [ptsUs]. */
    data class Real(val ptsUs: Long) : Next

    /** Silent buffers of [silentBytes] at [silentPtsUs], to be given out before the real one, stamped [ptsUs]. */
    data class SilenceFirst(val silentPtsUs: List<Long>, val silentBytes: Int, val ptsUs: Long) : Next
  }

  /**
   * Since the last report: the silence filled, in ms, the gaps it filled, the gaps left unfilled, and the stamps refused
   * for a backlog over [maxBacklogFrames].
   */
  data class GapReport(val filledMs: Long, val count: Int, val lost: Int, val dropped: Int = 0)

  private val bufferFrames = (bufferBytes / bytesPerFrame).toLong()
  private val twoSecondsFrames = 2L * sampleRate
  private var framesRead = 0L
  private var previousPtsUs: Long? = null

  /** The last real stamp, and the frames given out from it on: the previous end, with no per-buffer rounding. */
  private var anchorUs = 0L
  private var framesSinceAnchor = 0L

  /** The normal read: the largest seen, in frames. */
  private var normalFrames = 0L

  private var filledUs = 0L
  private var filled = 0
  private var lost = 0
  private var dropped = 0
  private var reportedAtMs: Long? = null

  /** A new recording: its frames count from zero and nothing came before its first buffer. The tally stays. */
  @Synchronized
  fun restart() {
    framesRead = 0
    previousPtsUs = null
  }

  /** The stamp for a read of [read] bytes, with the timestamp read after it, or null when `getTimestamp` failed. */
  @Synchronized
  fun next(read: Int, stamp: Stamp?): Next {
    val frames = (read / bytesPerFrame).toLong()
    normalFrames = maxOf(normalFrames, frames)
    val firstUs = stamp?.let { firstSampleUs(it, frames) }
    val before = previousPtsUs
    val next =
      when {
        before == null -> Next.Real(firstUs ?: (nowNanos() / 1_000 - usOf(frames)))
        firstUs == null || firstUs <= before -> Next.Real(previousEndUs())
        kotlin.math.abs(firstUs - previousEndUs()) <= FOLLOW_ON_US -> Next.Real(previousEndUs()) // N74: jitter
        else -> afterGap(firstUs)
      }
    framesRead += frames
    val ptsUs = (next as? Next.Real)?.ptsUs ?: (next as Next.SilenceFirst).ptsUs
    if (before != null && next is Next.Real && ptsUs == previousEndUs()) {
      framesSinceAnchor += frames // continues from the previous end: the anchor stands
    } else {
      anchorUs = ptsUs
      framesSinceAnchor = frames
    }
    previousPtsUs = ptsUs
    return next
  }

  /** At most one report a minute, and none when no gap came since the last. */
  @Synchronized
  fun gapReport(nowMs: Long): GapReport? {
    val last = reportedAtMs
    if (last != null && nowMs - last < REPORT_EVERY_MS) return null
    return flush(nowMs)
  }

  /** N71: [gaps] left unfilled outside the clock (the mic's queue dropped its oldest audio), counted as [GapReport.lost]. */
  @Synchronized
  fun countLost(gaps: Int) {
    lost += gaps
  }

  /** What is held, at once, whatever the minute: a stop or a release says it (review M3). Null when nothing is held. */
  @Synchronized
  fun flush(nowMs: Long): GapReport? {
    if (filled == 0 && lost == 0 && dropped == 0) return null
    val report = GapReport(filledUs / 1_000, filled, lost, dropped)
    filledUs = 0
    filled = 0
    lost = 0
    dropped = 0
    reportedAtMs = nowMs
    return report
  }

  /**
   * Null when the position is behind the frames already read with this one (no mic captures fewer than were read), or
   * further ahead of them than [maxBacklogFrames] (the position carries an earlier recording): that one is counted.
   */
  private fun firstSampleUs(stamp: Stamp, frames: Long): Long? {
    val backlog = stamp.framePosition - framesRead
    if (backlog < frames) return null
    if (backlog > maxBacklogFrames(frames)) {
      dropped += 1
      return null
    }
    return (stamp.nanoTime - backlog * 1_000_000_000L / sampleRate) / 1_000
  }

  /** The most backlog a real stamp has: the recording's buffer and this read, or 2 s of frames when that is more. */
  private fun maxBacklogFrames(frames: Long): Long = maxOf(bufferFrames + frames, twoSecondsFrames)

  private fun previousEndUs(): Long = anchorUs + usOf(framesSinceAnchor)

  private fun usOf(frames: Long): Long = frames * 1_000_000L / sampleRate

  private fun afterGap(firstUs: Long): Next {
    val endUs = previousEndUs()
    val gapUs = firstUs - endUs
    val durationUs = usOf(normalFrames)
    if (gapUs <= maxOf(durationUs * 3 / 2, MIN_GAP_US) || durationUs <= 0) return Next.Real(firstUs)
    val count = gapUs / durationUs
    if (gapUs > MAX_FILL_US || count > MAX_SILENT) {
      lost += 1
      return Next.Real(firstUs)
    }
    val silent = List(count.toInt()) { endUs + it * durationUs }
    filledUs += silent.size * durationUs
    filled += 1
    return Next.SilenceFirst(silent, (normalFrames * bytesPerFrame).toInt(), firstUs)
  }

  companion object {
    /**
     * N74 (review I1), the builder's: 4 ms, the most a read's own stamp may miss the previous end and still
     * continue from it. Under the smallest gap the mic loses (a period of the platform's capture, 5 ms and more),
     * and a fifth of a read of 1 024 frames, so a continued stamp is never a video frame off. A miss past it keeps
     * its own stamp.
     */
    const val FOLLOW_ON_US = 4_000L
    private const val MIN_GAP_US = 30_000L
    private const val MAX_FILL_US = 2_000_000L

    /** Silent buffers for one gap at most: each costs the encoder an input request (review M2). */
    private const val MAX_SILENT = 256L
    private const val REPORT_EVERY_MS = 60_000L
  }
}
