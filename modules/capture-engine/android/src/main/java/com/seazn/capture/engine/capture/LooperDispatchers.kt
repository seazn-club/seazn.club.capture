package com.seazn.capture.engine.capture

import android.os.Handler
import android.os.HandlerThread
import io.github.thibaultbee.streampack.core.pipelines.DispatcherProvider
import io.github.thibaultbee.streampack.core.pipelines.IDispatcherProvider
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Runnable
import kotlinx.coroutines.android.asCoroutineDispatcher

/**
 * N66 (focus-edge A/V design, 2026-12-02): one streamer's dispatchers, with its MediaCodec events off the main thread.
 *
 * StreamPack 3.2.1 makes both codecs inside `withContext(dispatcherProvider.default)` (`EncodingPipelineOutput`'s
 * `withContextMutex` -> `buildAudioEncoder` / `buildVideoEncoder` -> `MediaCodecEncoder.<init>` ->
 * `MediaCodecUtils.createCodec` -> `MediaCodec.createByCodecName`) and sets their callback with no handler
 * (`MediaCodecEncoder.configureUnsafe`), so Android delivers the events on the making thread's looper, and a
 * `Dispatchers.Default` worker has none: the main looper, which a lock, an unlock or Home blocks for up to a second
 * (R-RE1N). So [default] is a looper thread of this streamer's own, at the video priority: the codecs are made there and
 * their events come there. It also carries the rest of StreamPack's default work, which is not control work only
 * (review I2): the control calls (pipeline start, stop and release, codec flush and stop, the endpoint's open, a
 * snapshot, a source change), and one per-frame launch, the audio processor's consumer effects, so our level meter
 * (`AudioLevelEffect`) runs once per audio frame here. Nothing of ours blocks it: the processor's snapshot suspends and
 * its input surface waits at most 500 ms (review I1), and the RTMP endpoint's scope is not it (`RtmpDispatcherProvider`).
 * The encoders' own dispatchers (`processDispatcher`), the outputs', the audio
 * read's and the GL thread are StreamPack's own [DispatcherProvider]'s, at the priorities stall fix A pinned; the
 * encoders' are watched ([watched]): every codec callback dispatches onto them at once, so the dispatching thread is the
 * thread the events came on, and [encoderDispatch] hears it.
 *
 * [close] quits the looper once, after the streamer's release; a dispatch after it is cancelled
 * (kotlinx-coroutines-android 1.10.2 `HandlerContext.cancelOnRejection`), never left waiting.
 */
class LooperDispatchers(
  audioPriority: Int,
  videoPriority: Int,
  /** Each dispatch onto an encoder's own dispatcher: whether it is the video encoder's, and the dispatching thread. */
  private val encoderDispatch: (video: Boolean, thread: String) -> Unit,
) : IDispatcherProvider {
  private val base = DispatcherProvider(audioThreadPriority = audioPriority, videoThreadPriority = videoPriority)
  private val events = HandlerThread(DEFAULT_THREAD, videoPriority).apply { start() }
  private val closed = AtomicBoolean(false)

  override val audioThreadPriority: Int get() = base.audioThreadPriority
  override val videoThreadPriority: Int get() = base.videoThreadPriority
  override val default: CoroutineDispatcher = Handler(events.looper).asCoroutineDispatcher(DEFAULT_THREAD)
  override val io: CoroutineDispatcher get() = base.io

  override fun createAudioDispatcher(numOfThread: Int, componentName: String): CoroutineDispatcher =
    base.createAudioDispatcher(numOfThread, componentName).let { if (componentName == ENCODER) watched(it, video = false) else it }

  override fun createVideoDispatcher(numOfThread: Int, componentName: String): CoroutineDispatcher =
    base.createVideoDispatcher(numOfThread, componentName).let { if (componentName == ENCODER) watched(it, video = true) else it }

  override fun createVideoExecutor(numOfThread: Int, componentName: String) = base.createVideoExecutor(numOfThread, componentName)

  override fun createVideoHandlerExecutor(componentName: String) = base.createVideoHandlerExecutor(componentName)

  /** Quits the looper, once. Call after the streamer's release, or when its build failed. */
  fun close() {
    if (closed.compareAndSet(false, true)) events.quitSafely()
  }

  private fun watched(delegate: CoroutineDispatcher, video: Boolean): CoroutineDispatcher = Watched(delegate, video)

  /** [delegate], telling [encoderDispatch] the thread of every dispatch onto it first. */
  private inner class Watched(private val delegate: CoroutineDispatcher, private val video: Boolean) : CoroutineDispatcher() {
    override fun isDispatchNeeded(context: CoroutineContext): Boolean = delegate.isDispatchNeeded(context)

    override fun dispatch(context: CoroutineContext, block: Runnable) {
      encoderDispatch(video, Thread.currentThread().name)
      delegate.dispatch(context, block)
    }

    override fun toString(): String = delegate.toString()
  }

  private companion object {
    /** The looper thread's name, which the record's `encoder-thread` line and a trace show. */
    const val DEFAULT_THREAD = "media-default"

    /** StreamPack 3.2.1's encoders' dispatcher name (`DispatcherProvider.THREAD_NAME_ENCODER_PREFIX`, internal). */
    const val ENCODER = "encoder-"
  }
}
