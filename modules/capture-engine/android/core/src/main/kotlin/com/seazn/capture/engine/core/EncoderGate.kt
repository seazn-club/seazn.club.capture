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
   * reads the gate shut. Returns once it has run or [CONFIRM_MS] has passed, whichever is first; the answer, the
   * [GateConfirm], is read when the capture needs it (review minor 2). Never confirmed: the no-op was not queued, or the
   * GL thread is stuck in a draw, and only a new streamer has a new one. Shut either way, until [added]. Blocks the
   * caller, never the GL thread: for at most a frame or two on a healthy one, [CONFIRM_MS] on a stuck one.
   */
  fun shut(post: (Runnable) -> Boolean): GateConfirm {
    shut = true
    val confirm = GateConfirm()
    if (post(confirm.noOp)) confirm.await(CONFIRM_MS)
    return confirm
  }

  /**
   * Review minor 1: shuts the gate for a stop StreamPack makes on its own (an endpoint that closes), waiting for no
   * confirm: that stop's flush has started or is about to, and a wait would only delay the shut. Until [open] or [added].
   */
  fun close() {
    shut = true
  }

  /**
   * Review minor 1: opens the gate once StreamPack's own stop is over: no encoder output reads streaming then, so nothing
   * is drawn into the flushed surface, and the next start draws into the reset's new one.
   */
  fun open() {
    shut = false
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

/**
 * One [EncoderGate.shut]'s confirm, read when it is needed. Review minor 2: [EncoderGate.CONFIRM_MS] cannot tell a GL
 * thread that is slow (lock starvation holds one for 0.3 to 2 s) from one that is stuck, so the capture reads [confirmed]
 * again after the stop and the close, which take their own time: a thread that has run the no-op by then was slow, and
 * only one that has not is stuck. A no-op the thread never queued (it had quit) never runs.
 */
class GateConfirm internal constructor() {
  private val ran = CountDownLatch(1)
  private val shutAt = System.nanoTime()

  /** Written on the GL thread before the count down, so a reader that sees the count at 0 sees it (the latch's order). */
  private var ranAt = 0L

  /** What the shut posts to the GL thread. */
  internal val noOp = Runnable {
    ranAt = System.nanoTime()
    ran.countDown()
  }

  /** Whether the GL thread has run the no-op by now: every frame it draws from then on reads the gate shut. */
  val confirmed: Boolean
    get() = ran.count == 0L

  /**
   * Review minor 5: how long the GL thread took to run the no-op from the shut, in ms, past the bound too; null while it
   * has not. What a healthy stop's confirm costs, and how far a slow one ran over.
   */
  val confirmedMs: Long?
    get() = if (confirmed) TimeUnit.NANOSECONDS.toMillis(ranAt - shutAt) else null

  /** Waits at most [ms] for the no-op, on the caller's thread; an interrupt ends the wait and is kept. */
  internal fun await(ms: Long) {
    try {
      ran.await(ms, TimeUnit.MILLISECONDS)
    } catch (e: InterruptedException) {
      Thread.currentThread().interrupt()
    }
  }
}
