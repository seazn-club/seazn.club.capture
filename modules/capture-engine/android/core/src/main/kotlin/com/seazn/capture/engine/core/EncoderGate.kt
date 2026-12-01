package com.seazn.capture.engine.core

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * N64 (b): whether the surface processor draws camera frames into the encoder's surface. StreamPack 3.2.1's stop
 * flushes the video encoder and resets it (a new input surface) before its output stops reading streaming
 * (`EncodingPipelineOutput.stopStreamUnsafe`: `stopStreamElements`, then `_isStreamingFlow.emit(false)`), and the old
 * surface leaves the processor only once the new one arrives (`StreamerPipeline`'s surface collector). A frame the GL
 * thread draws into the old surface in that gap can block it in `dequeueBuffer` for good, every buffer held by a codec
 * that will never hand one back: R-0ZXK's GL thread did (GBS 16/16), and every later post to it, the next surface
 * included, waited behind it.
 *
 * So the capture [shut]s the gate before it stops a stream, the processor asks [drawsEncoder] for each encoder output
 * of each camera frame beside the output's own `isStreaming`, and a new encoder surface [added] to the processor opens
 * it again. The viewfinder and the proof reader never read it: the operator's picture and the score layer go on.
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

  /** A new encoder surface was added to the processor: the encoder after the reset may be drawn into. */
  fun added() {
    shut = false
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
