package com.seazn.capture.engine.capture

import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import com.seazn.capture.engine.adapter.KeptPriority
import io.github.thibaultbee.streampack.core.logger.Logger
import io.github.thibaultbee.streampack.core.pipelines.DispatcherProvider
import io.github.thibaultbee.streampack.core.pipelines.IDispatcherProvider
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
 * (R-RE1N). So [default] is a looper thread of ours, `media-default`, at the video priority: the codecs are made there
 * and their events come there. It also carries the rest of StreamPack's default work, which is not control work only
 * (review I2): the control calls (pipeline start, stop and release, codec flush and stop, the endpoint's open, a
 * snapshot, a source change), and one per-frame launch, the audio processor's consumer effects, so our level meter
 * (`AudioLevelEffect`) runs once per audio frame here. Nothing of ours blocks it but the microphone's bounded waits
 * (N71, AGENTS §8): the processor's snapshot suspends and its input surface waits at most 500 ms (review I1), and the
 * RTMP endpoint's scope is not it (`RtmpDispatcherProvider`). The encoders' own dispatchers (`processDispatcher`), the
 * outputs', the audio read's and the GL thread are StreamPack's own [DispatcherProvider]'s, at the priorities stall fix
 * A pinned; the encoders' are watched ([watched]): every codec callback dispatches onto them at once, so the
 * dispatching thread is the thread the events came on, and [encoderDispatch] hears it.
 *
 * N72 (R-528Z, build 1580): the looper is ONE for the process and is never quit. Every StreamPack object made with this
 * provider captures [default] (`CameraSourceFactory.create` hands it to `CameraSource` and its `CameraController`) and
 * may dispatch onto it after its streamer is released: the preview view still held the released streamer's camera,
 * whose `stopPreview` at the viewfinder's rebuild met a quit looper, so kotlinx cancelled the view's job, the new camera
 * was never previewed, and the next Go live sent black. A late stop or reset is safe: a released `CameraController`
 * clears its outputs on this looper. A late set then start is not, since it adds the output again and `addTarget`
 * reopens the camera (review 2 I1, re-review), so the capture retires the camera before its release and the preview
 * wrapper skips every call on it (`ReleasedCameras`). Streamers share the looper one after another.
 */
class LooperDispatchers(
  audioPriority: Int,
  videoPriority: Int,
  /** Each dispatch onto an encoder's own dispatcher: whether it is the video encoder's, and the dispatching thread. */
  private val encoderDispatch: (video: Boolean, thread: String) -> Unit,
) : IDispatcherProvider {
  private val base = DispatcherProvider(audioThreadPriority = audioPriority, videoThreadPriority = videoPriority)

  override val audioThreadPriority: Int get() = base.audioThreadPriority
  override val videoThreadPriority: Int get() = base.videoThreadPriority
  override val default: CoroutineDispatcher = Handler(mediaLooper()).asCoroutineDispatcher(DEFAULT_THREAD)
  override val io: CoroutineDispatcher get() = base.io

  override fun createAudioDispatcher(numOfThread: Int, componentName: String): CoroutineDispatcher =
    base.createAudioDispatcher(numOfThread, componentName).let { if (componentName == ENCODER) watched(it, video = false) else it }

  override fun createVideoDispatcher(numOfThread: Int, componentName: String): CoroutineDispatcher =
    base.createVideoDispatcher(numOfThread, componentName).let { if (componentName == ENCODER) watched(it, video = true) else it }

  override fun createVideoExecutor(numOfThread: Int, componentName: String) = base.createVideoExecutor(numOfThread, componentName)

  override fun createVideoHandlerExecutor(componentName: String) = base.createVideoHandlerExecutor(componentName)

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

  companion object {
    /** The looper thread's name, which the record's `encoder-thread` line and a trace show. */
    private const val DEFAULT_THREAD = "media-default"

    /** StreamPack 3.2.1's encoders' dispatcher name (`DispatcherProvider.THREAD_NAME_ENCODER_PREFIX`, internal). */
    private const val ENCODER = "encoder-"

    /** N72: the process's one media looper thread, made by the first streamer and never quit; at video priority always (review 2 m6). */
    private var shared: HandlerThread? = null

    @Synchronized
    fun mediaLooper(): Looper =
      (shared ?: HandlerThread(DEFAULT_THREAD, Process.THREAD_PRIORITY_VIDEO).apply { start() }.also { shared = it }).looper.also(::keepPriority)

    /**
     * N74 B: R-ZEE5's trace found the thread at nice 0 throughout, not video. Each streamer's build, on the thread itself:
     * read, set again when moved, and said as a `vendor-log` line (KeptPriority), which the next device round reads.
     */
    /** Review N74 M4: the same check once a stream has started, its codecs made on the looper: no line, it held. */
    @Synchronized
    fun keepMediaPriority() {
      shared?.looper?.let(::keepPriority)
    }

    private fun keepPriority(looper: Looper) {
      Handler(looper).post {
        KeptPriority.keep(Process.THREAD_PRIORITY_VIDEO, { Process.getThreadPriority(Process.myTid()) }, Process::setThreadPriority) { found ->
          Logger.w(DEFAULT_THREAD, "media-default was at priority $found, not ${Process.THREAD_PRIORITY_VIDEO}; set again")
        }
      }
    }
  }
}
