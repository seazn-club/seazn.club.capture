package com.seazn.capture.engine.endpoints

import com.seazn.capture.engine.adapter.CaptureClock
import com.seazn.capture.engine.adapter.PipelineLag
import com.seazn.capture.engine.core.RecordEntry
import io.github.thibaultbee.streampack.core.elements.utils.time.TimeUtils

/**
 * Carry 5: the last video frame's capture time on the wall clock. StreamPack stamps frames with
 * `TimeUtils.currentTime()` (uptime, in µs), so that is the clock read here. The first frame of each
 * attempt writes `capture-clock {lagMs}`: the device check reads it (Device-only claims). Stall fix D: each second whose
 * largest capture→endpoint lag passed 500 ms writes `pipeline-lag {lagMs}` ([PipelineLag]).
 */
class CaptureClockLine(private val line: (RecordEntry) -> Unit) {
  @Volatile
  var lastVideoEpochMs: Long? = null
    private set

  @Volatile private var firstPending = false
  private val lag = PipelineLag()

  fun newAttempt() {
    firstPending = true
    lag.newAttempt()
  }

  fun videoFrame(ptsUs: Long) {
    val wallNowMs = System.currentTimeMillis()
    val epochMs = CaptureClock.epochMs(ptsUs, TimeUtils.currentTime(), wallNowMs)
    lastVideoEpochMs = epochMs
    lag.frame(wallNowMs - epochMs, wallNowMs)?.let { line(RecordEntry("pipeline-lag", listOf("lagMs" to it))) }
    if (!firstPending) return
    firstPending = false
    line(RecordEntry("capture-clock", listOf("lagMs" to wallNowMs - epochMs)))
  }
}
