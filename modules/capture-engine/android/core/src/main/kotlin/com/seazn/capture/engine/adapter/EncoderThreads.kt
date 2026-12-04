package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry
import java.util.concurrent.atomic.AtomicBoolean

/**
 * N66 (focus-edge A/V design, "Proof"): StreamPack 3.2.1's encoders post every MediaCodec callback straight onto their
 * own dispatcher (`MediaCodecEncoder.launchProcessingMutex`), so the thread that dispatches is the thread the codec's
 * events arrive on. The glue hears each dispatch ([seen]); the first of each encoder after [arm], once a broadcast, is
 * one `encoder-thread {source, word}` line. Lock-free: [seen] runs on every callback.
 */
class EncoderThreads {
  private val video = AtomicBoolean(false)
  private val audio = AtomicBoolean(false)

  /** A broadcast to come: each encoder's next dispatch is said. */
  fun arm() {
    video.set(true)
    audio.set(true)
  }

  /** The line for this dispatch, when it is its encoder's first since the arm. */
  fun seen(video: Boolean, thread: String): RecordEntry? {
    val armed = if (video) this.video else audio
    if (!armed.compareAndSet(true, false)) return null
    return RecordEntry("encoder-thread", listOf("source" to (if (video) "video" else "audio"), "word" to thread))
  }
}
