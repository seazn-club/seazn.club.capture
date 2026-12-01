package com.seazn.capture.engine.core

/**
 * N62, the per-second egress line (the owner's ruling, 2026-12-01, "merge now and do one more fix"). R-NDKT lost about
 * 3 s at a lock and about 13 s while locked, with the encoder at 30 fps and the regulator never cutting, so whether the
 * phone or Cloudflare held the media there was unproven: the record had no per-second egress line around a transition.
 *
 * While on air on SRT, each link reading ([Input.Link], about once a second) writes libsrt's own sender counters as one
 * `srt-stats` line, from a [Transition], a connection's start or a `pipeline-lag` line ([Input.PipelineLagged]) until
 * [WINDOW_MS] after the last of them. Outside those windows nothing extra is written. A reading under [BUNCHED_MS] after
 * the last line (a queue that bunched two) is held, and its counts ride the next line, so no second's sending is lost
 * and each line says how long it covers. The hold is that short because a reading's time is when the engine's queue
 * reached it: at the busy moments the window is for, a delayed reading can land 700 ms after the one before, and a
 * one-second hold would merge two seconds there (review minor 1, the controller's). A window survives a reconnect; each
 * connection's counters start at zero, so a connect counts from its own zero.
 *
 * A standing pipeline lag (a line every 10 s) or a reconnect loop keeps a window open for as long as it lasts, about
 * 3,600 lines an hour. So past [STRETCH_LINES] lines in one stretch (from a window opening while none was open, or from
 * the last [Transition], until it closes) a line is written only [CAPPED_MS] after the last, carrying the readings held
 * since (review minor 2). A transition starts a new stretch even inside an open window ([transitioned]), so the seconds
 * after a lock or a focus change get a line each again, but for the first: inside a capped stretch it carries every
 * reading held since the last line, a span of up to [CAPPED_MS]. In R-QDX4 a stretch open since about the first lock
 * reached the cap 6 s into the slate, which then got one line per 10 s. A `pipeline-lag` line or a connect inside an
 * open window does not start one: those are what a standing lag and a reconnect loop repeat. A run of transitions is not
 * capped (one a second at most from the link reading, about 3,600 lines an hour): the record file's own size bound and
 * Send record's cut, which puts `srt-stats` last with StreamPack's lines, hold it. Device-unproven: core's tests only.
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
  /** The lines written since a window last opened while none was open, or since the last transition. */
  val stretchLines: Int = 0,
) {
  /** A `pipeline-lag` line at [nowMs]: lines until [WINDOW_MS] after it; a closed window starts a stretch. */
  fun opened(nowMs: Long): SrtStats =
    copy(untilMs = nowMs + WINDOW_MS, stretchLines = if (nowMs > (untilMs ?: Long.MIN_VALUE)) 0 else stretchLines)

  /** A [Transition] at [nowMs]: it opens the window as [opened] does, and starts a new stretch, open window or not. */
  fun transitioned(nowMs: Long): SrtStats = opened(nowMs).copy(stretchLines = 0)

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
    val gapMs = if (stretchLines >= STRETCH_LINES) CAPPED_MS else BUNCHED_MS
    if (lineAtMs?.let { nowMs - it < gapMs } == true) return copy(from = base, fromAtMs = baseAtMs) to null
    val line = line(base, counters, attemptId, nowMs - baseAtMs)
    return copy(from = counters, fromAtMs = nowMs, lineAtMs = nowMs, stretchLines = stretchLines + 1) to line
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

    /** A reading this soon after the last line was bunched by the queue: held (review minor 1, the controller's). */
    const val BUNCHED_MS = 500L

    /** A stretch's lines before the cap, about two minutes of them, and the cap's one line per 10 s (review minor 2). */
    const val STRETCH_LINES = 120
    const val CAPPED_MS = 10_000L

    /** An opener ([Input.PipelineLagged]) heard in [phase]: the window opens on a broadcast held, else nothing. */
    fun heard(phase: Phase, now: Now): Step {
      val session = phase.session ?: return Step(phase)
      return Step(phase.withSession(session.copy(srtStats = session.srtStats.opened(now.monoMs))))
    }
  }
}
