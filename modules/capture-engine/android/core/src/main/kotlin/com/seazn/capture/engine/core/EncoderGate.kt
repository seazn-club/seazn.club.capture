package com.seazn.capture.engine.core

import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * N64 (b): whether the surface processor draws camera frames into the encoder's surface. StreamPack 3.2.1's stop
 * flushes the video encoder and resets it (a new input surface) before its output stops reading streaming
 * (`EncodingPipelineOutput.stopStreamUnsafe`: `stopStreamElements`, then `_isStreamingFlow.emit(false)`). The encoder's
 * stop is a `MediaCodec.flush`; only after it does the reset emit no surface, which queues the old surface's removal on
 * the GL thread, then make the new surface and add it (`resetVideoEncoder`, `StreamerPipeline`'s surface collector), so
 * the removal is always queued before the add (review minor 8's wording). A frame the GL thread draws into the old
 * surface between the flush and its removal can block it in `dequeueBuffer` for good, every buffer held by a codec that
 * will never hand one back: R-0ZXK's GL thread did (GBS 16/16), and every later post to it, the next surface included,
 * waited behind it.
 *
 * So the capture [shut]s the gate before it stops a stream, the processor asks [drawsEncoder] for each encoder output
 * of each camera frame beside the output's own `isStreaming`, and an encoder surface [added] to the processor that the
 * gate has never had opens it again. The viewfinder and the proof reader never read it: the operator's picture and the
 * score layer go on.
 * Pure but for the GL thread's post, which the processor hands in; one per processor.
 */
class EncoderGate {
  @Volatile private var shut = false

  /** Whether a camera frame goes into an encoder output that reads [streaming]: only while the gate is open. */
  fun drawsEncoder(streaming: Boolean): Boolean = streaming && !shut

  /**
   * Shuts the gate, then confirms it on the GL thread: [post] queues a no-op there and says whether it was queued (false
   * for a thread that has quit). Once the no-op has run, every frame drawn before it is done and every frame after it
   * reads the gate shut. True when it ran within [CONFIRM_MS]; false when it was not queued, or did not run in time:
   * the GL thread is stuck in a draw, and only a new streamer has a new one. Shut either way, until [added]. Blocks the
   * caller, never the GL thread: for at most a frame or two on a healthy one, [CONFIRM_MS] on a stuck one.
   */
  fun shut(post: (Runnable) -> Boolean): Boolean {
    shut = true
    val ran = CountDownLatch(1)
    if (!post(Runnable { ran.countDown() })) return false
    return try {
      ran.await(CONFIRM_MS, TimeUnit.MILLISECONDS)
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
      false
    }
  }

  /**
   * Every encoder surface the processor was given, held weakly (a released one goes with its last reference), by
   * identity: `android.view.Surface` keeps `Object`'s equals and hashCode. Guarded by itself; read on the GL thread.
   */
  private val seen: MutableSet<Any> = Collections.newSetFromMap(WeakHashMap())

  /**
   * An encoder surface was added to the processor. Review minor 3: it opens the gate only when the gate has never had it,
   * the encoder after a reset. StreamPack re-adds the surfaces it already gave (`VideoInput.updateOutputSurfaces`:
   * removeAll, then the same ones again, at a source's or a config's change), and an add posted before a shut can land
   * after it; either is the surface being flushed, and opens nothing.
   */
  fun added(surface: Any) {
    synchronized(seen) { if (seen.add(surface)) shut = false }
  }

  companion object {
    /**
     * How long a stop waits for the GL thread to confirm the gate: the processor's own bound for a caller off its GL
     * thread (`GL_WAIT_MS`). The controller's value (N64), not the owner's. A healthy GL thread runs a post within a
     * frame or two (33 to 66 ms at 30 fps); one stuck in `dequeueBuffer` never does.
     */
    const val CONFIRM_MS = 500L
  }
}
