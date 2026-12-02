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
 * the gap. A stamp at or before the previous one moves to the previous end; a buffer with no usable timestamp continues
 * from the previous end (the first one, with nothing before it, ends at the monotonic now). A gap over
 * max(1.5 × buffer, 30 ms) and up to 2 s is filled with silent buffers of this buffer's size, stamped from the previous
 * end; a longer one is not filled (the session's own rules apply) and is counted ([gapReport]). Pure: no Android.
 * Synchronized: the read thread stamps, the start restarts.
 */
class AudioClock(
  private val sampleRate: Int,
  private val bytesPerFrame: Int,
  /** The monotonic clock in ns, for the first buffer only when it has no timestamp. */
  private val nowNanos: () -> Long = System::nanoTime,
) {
  /** One `AudioRecord.getTimestamp(TIMEBASE_MONOTONIC)` answer: the newest frame's position and its capture time. */
  data class Stamp(val nanoTime: Long, val framePosition: Long)

  sealed interface Next {
    /** A real buffer, stamped [ptsUs]. */
    data class Real(val ptsUs: Long) : Next

    /** Silent buffers of the read's size at [silentPtsUs], to be given out before the real one, stamped [ptsUs]. */
    data class SilenceFirst(val silentPtsUs: List<Long>, val ptsUs: Long) : Next
  }

  /** Since the last report: the silence filled, in ms, the gaps it filled, and the gaps over [MAX_FILL_US] left. */
  data class GapReport(val filledMs: Long, val count: Int, val lost: Int)

  private var framesRead = 0L
  private var previousPtsUs: Long? = null
  private var previousEndUs = 0L

  private var filledUs = 0L
  private var filled = 0
  private var lost = 0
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
    val durationUs = frames * 1_000_000L / sampleRate
    val firstUs = stamp?.let { firstSampleUs(it, frames) }
    val before = previousPtsUs
    val next =
      when {
        before == null -> Next.Real(firstUs ?: (nowNanos() / 1_000 - durationUs))
        firstUs == null || firstUs <= before -> Next.Real(previousEndUs)
        else -> afterGap(firstUs, durationUs)
      }
    framesRead += frames
    val ptsUs = (next as? Next.Real)?.ptsUs ?: (next as Next.SilenceFirst).ptsUs
    previousPtsUs = ptsUs
    previousEndUs = ptsUs + durationUs
    return next
  }

  /** At most one report a minute, and none when no gap came since the last. */
  @Synchronized
  fun gapReport(nowMs: Long): GapReport? {
    if (filled == 0 && lost == 0) return null
    val last = reportedAtMs
    if (last != null && nowMs - last < REPORT_EVERY_MS) return null
    val report = GapReport(filledUs / 1_000, filled, lost)
    filledUs = 0
    filled = 0
    lost = 0
    reportedAtMs = nowMs
    return report
  }

  /** Null when the position is behind the frames already read with this one: no mic captures fewer than were read. */
  private fun firstSampleUs(stamp: Stamp, frames: Long): Long? {
    val backlog = stamp.framePosition - framesRead
    if (backlog < frames) return null
    return (stamp.nanoTime - backlog * 1_000_000_000L / sampleRate) / 1_000
  }

  private fun afterGap(firstUs: Long, durationUs: Long): Next {
    val gapUs = firstUs - previousEndUs
    if (gapUs <= maxOf(durationUs * 3 / 2, MIN_GAP_US) || durationUs <= 0) return Next.Real(firstUs)
    if (gapUs > MAX_FILL_US) {
      lost += 1
      return Next.Real(firstUs)
    }
    val silent = List((gapUs / durationUs).toInt()) { previousEndUs + it * durationUs }
    filledUs += silent.size * durationUs
    filled += 1
    return Next.SilenceFirst(silent, firstUs)
  }

  private companion object {
    const val MIN_GAP_US = 30_000L
    const val MAX_FILL_US = 2_000_000L
    const val REPORT_EVERY_MS = 60_000L
  }
}
