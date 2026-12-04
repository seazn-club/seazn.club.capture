package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.core.RecordEntry

/**
 * N76: the writer for the mic's flush lines, which StreamPack's own stop calls from inside it, so the mic cannot be
 * handed one. Within a stop or a release of ours ([within]) they go through that event's writer, its sid taken as it
 * began (review M2). Outside one, which is StreamPack stopping on its own when its endpoint closes, each line takes the
 * broadcast held, or last held, when it is written (review N1): never the writer of a stop that has already ended, which
 * named an older broadcast. Safe from any thread; one stop or release at a time (the capture's serial).
 */
class EndingLines(private val calls: CoreCalls) {
  @Volatile private var during: ((RecordEntry) -> Unit)? = null

  fun write(entry: RecordEntry) {
    (during ?: calls.endWriter())(entry)
  }

  /** Runs [block] with [end] as the writer, and leaves none behind, however [block] ends. */
  suspend fun <T> within(end: (RecordEntry) -> Unit, block: suspend () -> T): T {
    during = end
    try {
      return block()
    } finally {
      during = null
    }
  }
}
