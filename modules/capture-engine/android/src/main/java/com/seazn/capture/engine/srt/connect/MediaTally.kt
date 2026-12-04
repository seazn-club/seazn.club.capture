package com.seazn.capture.engine.srt.connect

import java.util.concurrent.atomic.AtomicLong

/**
 * N65: the bytes the muxer handed the SRT sink on one connection, video and audio as TS, before the start gate and the
 * send: the encoder's own output. libsrt's `byteSentTotal` counts retransmits and headers, and stops growing when the
 * link backs up; this does neither, so [com.seazn.capture.engine.core.BitrateRegulator] can measure how far the encoder
 * overshoots its target on a link that fails as well as one that carries it. The muxer's coroutine writes while the
 * poller reads on the scheduler, so the count is atomic. Imports nothing Android, so core's tests run it.
 */
class MediaTally {
  private val written = AtomicLong(0)

  /** A new connection counts from none, as libsrt's counters restart at each connect. */
  fun connected() = written.set(0)

  /** The muxer handed the sink [bytes]. */
  fun wrote(bytes: Int) {
    written.addAndGet(bytes.toLong())
  }

  /** The bytes written since this connection's connect. */
  val bytes: Long
    get() = written.get()
}
