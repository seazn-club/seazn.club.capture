package com.seazn.capture.engine.core

/**
 * N62, the per-second egress line (the owner's ruling, 2026-12-01, "merge now and do one more fix"). R-NDKT lost about
 * 3 s at a lock and about 13 s while locked, with the encoder at 30 fps and the regulator never cutting, so whether the
 * phone or Cloudflare held the media there was unproven: the record had no per-second egress line around a transition.
 *
 * While on air on SRT, each link reading ([Input.Link], about once a second) writes libsrt's own sender counters as one
 * `srt-stats` line, from a [Transition], a connection's start or a `pipeline-lag` line ([Input.PipelineLagged]) until
 * [WINDOW_MS] after the last of them. Outside those windows nothing extra is written. At most one line per [LINE_MS]: a
 * sooner reading (a queue that bunched two) is held, and its counts ride the next line, so no second's sending is lost
 * and each line says how long it covers. A window survives a reconnect; each connection's counters start at zero, so a
 * connect counts from its own zero.
 *
 * capture-record.v1 has no key of its own for most of these, so each takes the contract's key that fits (never a new
 * one, which the web refuses): `sent` packets sent, `dropped` sender drops (libsrt's too-late ones and our full send
 * buffer's, as every other line's `dropped`), `lost` packets the receiver reported lost, `count` packets retransmitted,
 * `ms` the round trip, `sendBufferMs` and `bytes` the send buffer, `egressBps` the bits sent a second over the line's
 * span, and `sinceLastMs` that span. `bytes` is left out when there is no reading: the contract has it an integer of at
 * least 0, and a null would drop the line. No URL, key, passphrase or stream id is ever in it: it carries numbers only.
 */
data class SrtStats(
  /** The window's end, monotonic: [WINDOW_MS] after its last opener. Null when none was heard. */
  val untilMs: Long? = null,
  /** The counters the next line counts from, and when; null counts from the reading before (the meter's). */
  val from: LinkCounters? = null,
  val fromAtMs: Long = 0,
  /** When the last line was written; null before the first. */
  val lineAtMs: Long? = null,
) {
  /** A transition or a `pipeline-lag` line at [nowMs]: lines until [WINDOW_MS] after it. */
  fun opened(nowMs: Long): SrtStats = copy(untilMs = nowMs + WINDOW_MS)

  /** A connection's start at [nowMs]: it opens the window, and its counters start at zero, never at the last one's. */
  fun connected(nowMs: Long): SrtStats = opened(nowMs).copy(from = null)

  /**
   * The reading [counters] of [attemptId] at [nowMs], on air on [transport]; [before] is the meter as it was before this
   * reading. The line it writes, if any, and what the next reading counts from.
   */
  fun read(before: LinkMeter, counters: LinkCounters, attemptId: Int, transport: Transport, nowMs: Long): Pair<SrtStats, RecordEntry?> {
    val until = untilMs
    if (transport != Transport.SRT || until == null || nowMs > until) return copy(from = null) to null
    val base = from ?: before.last ?: return copy(from = counters, fromAtMs = nowMs) to null
    val baseAtMs = if (from != null) fromAtMs else before.lastAtMs
    if (lineAtMs?.let { nowMs - it < LINE_MS } == true) return copy(from = base, fromAtMs = baseAtMs) to null
    val line = line(base, counters, attemptId, nowMs - baseAtMs)
    return copy(from = counters, fromAtMs = nowMs, lineAtMs = nowMs) to line
  }

  private fun line(base: LinkCounters, now: LinkCounters, attemptId: Int, spanMs: Long): RecordEntry {
    val bytes = delta(base.bytesSent, now.bytesSent)
    val fields =
      listOfNotNull(
        "attempt" to attemptId,
        "sinceLastMs" to spanMs,
        "sent" to delta(base.packetsSent, now.packetsSent),
        "dropped" to delta(base.packetsDropped, now.packetsDropped),
        "lost" to delta(base.packetsLost, now.packetsLost),
        "count" to delta(base.packetsRetransmitted, now.packetsRetransmitted),
        "ms" to now.rttMs,
        "sendBufferMs" to now.sendBufferMs,
        now.sendBufferBytes?.takeIf { it >= 0 }?.let { "bytes" to it },
        "egressBps" to if (spanMs > 0) bytes * 8_000 / spanMs else null,
      )
    return RecordEntry(KIND, fields)
  }

  /** A counter that went backwards counts as none, as [LinkMeter] has it. */
  private fun delta(base: Long, now: Long): Long = (now - base).coerceAtLeast(0)

  companion object {
    const val KIND = "srt-stats"

    /** The brief's "until 30 s after the last of them". */
    const val WINDOW_MS = 30_000L

    /** The brief's "at most one per second". */
    const val LINE_MS = 1_000L

    /** An opener ([Input.PipelineLagged]) heard in [phase]: the window opens on a broadcast held, else nothing. */
    fun heard(phase: Phase, now: Now): Step {
      val session = phase.session ?: return Step(phase)
      return Step(phase.withSession(session.copy(srtStats = session.srtStats.opened(now.monoMs))))
    }
  }
}
