package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry

/**
 * N75: a broadcast's last packets, given time to leave before its socket closes. R-AGD6: the phone was live 31.2 s and
 * Cloudflare's recording held 27.0 s, every broadcast losing about 4 s at its end. The sink closed its socket the moment
 * the stop reached it, and libsrt in live mode does not linger on a close (SRTO_LINGER is off in the live preset), so
 * whatever its send buffer still held was dropped. After the encoders have stopped, [drain] polls the send buffer's
 * bytes ([buffered], libsrt's `byteSndBuf`: sent and not yet acknowledged, or not yet sent) every [POLL_MS] until they
 * reach 0, at most [BOUND_MS]; a reading that fails or is not known ends it at once. Only a broadcast's Stop or End
 * drains: a reconnect's close is a link that failed, whose buffer would not empty, and its next socket must not meet
 * the old one at the ingest. It runs off the codecs' looper and off main, after the machine has already moved on.
 * Imports nothing Android, so core's tests run it.
 */
class SrtDrain(private val nowMs: () -> Long, private val pause: suspend (Long) -> Unit) {
  /** Whether the buffer emptied, after [ms], and the bytes it still held (null when not known). */
  data class Outcome(val drained: Boolean, val ms: Long, val leftBytes: Long?, val startBytes: Long?) {
    /**
     * N76 (D): `srt-drain {state, ms, bytes, held}`, counts and words only: `emptied`, `timed-out` (at [BOUND_MS]) or
     * `unknown` (a reading failed); the bytes the buffer held at the drain's start and at its end, each only when read
     * (capture-record's `bytes` is never null).
     */
    fun entry(): RecordEntry {
      val state = if (drained) "emptied" else if (leftBytes != null) "timed-out" else "unknown"
      val fields = listOf("state" to state, "ms" to ms) + listOfNotNull(startBytes?.let { "bytes" to it }, leftBytes?.let { "held" to it })
      return RecordEntry("srt-drain", fields)
    }
  }

  suspend fun drain(buffered: () -> Long?): Outcome {
    val start = nowMs()
    var startBytes: Long? = null
    var first = true
    while (true) {
      val left =
        try {
          buffered()
        } catch (e: Exception) {
          null
        }
      if (first) startBytes = left
      first = false
      val ms = nowMs() - start
      if (left == null) return Outcome(drained = false, ms = ms, leftBytes = null, startBytes = startBytes)
      if (left <= 0) return Outcome(drained = true, ms = ms, leftBytes = 0, startBytes = startBytes)
      if (ms >= BOUND_MS) return Outcome(drained = false, ms = ms, leftBytes = left, startBytes = startBytes)
      pause(POLL_MS)
    }
  }

  companion object {
    /** The longest a Stop's socket stays open for its buffer: the controller's bound (N75). */
    const val BOUND_MS = 2_000L

    const val POLL_MS = 20L
  }
}
