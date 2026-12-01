package com.seazn.capture.engine.srt.connect

import com.seazn.capture.engine.core.RecordEntry

/**
 * N57: the frames [com.seazn.capture.engine.adapter.TsPad] padded on one SRT connection, said in one line when the
 * connection ends: `ts-pad {count, bytes, ms, source}`, the frames padded, the bytes added, how long after the connect
 * padding started, and the stream it padded (`video`, `audio`, or `both`). A connection that padded nothing says
 * nothing. A pad with no connection held (between attempts) is never said: no line is written unless a connection is
 * held, and the next connect counts from none. The muxer's coroutine pads while the sink opens and closes on others, so
 * every call holds the lock, as [SrtStartGate] does. Imports nothing Android, so core's tests run it.
 */
class TsPadTally(private val line: (RecordEntry) -> Unit, private val clock: () -> Long) {
  private var held = false
  private var connectedAtMs = 0L
  private var count = 0
  private var bytes = 0L
  private var firstAtMs = 0L
  private var video = false
  private var audio = false

  /** A new connection: the last one's count is said, and this one's starts at none. */
  @Synchronized
  fun connected() {
    ended()
    held = true
    connectedAtMs = clock()
    count = 0
    bytes = 0
    video = false
    audio = false
  }

  /** The sink closed. */
  @Synchronized
  fun closed() = ended()

  /** A frame of the [video] stream, or audio, padded by [added] bytes. */
  @Synchronized
  fun padded(video: Boolean, added: Int) {
    if (count == 0) firstAtMs = clock()
    count += 1
    bytes += added
    if (video) this.video = true else audio = true
  }

  private fun ended() {
    if (held && count > 0) {
      val source = if (video && audio) BOTH else if (video) VIDEO else AUDIO
      line(RecordEntry("ts-pad", listOf("count" to count, "bytes" to bytes, "ms" to firstAtMs - connectedAtMs, "source" to source)))
    }
    held = false
  }

  companion object {
    const val VIDEO = "video"
    const val AUDIO = "audio"
    const val BOTH = "both"
  }
}
