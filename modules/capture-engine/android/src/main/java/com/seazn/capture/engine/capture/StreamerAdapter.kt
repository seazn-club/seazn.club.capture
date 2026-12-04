package com.seazn.capture.engine.capture

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCharacteristics
import android.media.AudioFormat
import android.media.MediaFormat
import android.os.Process
import android.os.SystemClock
import android.util.Size
import android.view.SurfaceHolder
import com.seazn.capture.engine.adapter.AttemptSignals
import com.seazn.capture.engine.adapter.CameraAvailability
import com.seazn.capture.engine.adapter.CameraFailures
import com.seazn.capture.engine.adapter.EncoderDumpRules
import com.seazn.capture.engine.adapter.EncoderFormatLine
import com.seazn.capture.engine.adapter.EncoderKeys
import com.seazn.capture.engine.adapter.EncoderThreads
import com.seazn.capture.engine.adapter.FrameTally
import com.seazn.capture.engine.adapter.KeyFrames
import com.seazn.capture.engine.adapter.MicPlan
import com.seazn.capture.engine.adapter.MicSilenceWatch
import com.seazn.capture.engine.adapter.PeakMeter
import com.seazn.capture.engine.adapter.RtmpsLink
import com.seazn.capture.engine.adapter.SrtOptions
import com.seazn.capture.engine.capture.photo.PhotoRun
import com.seazn.capture.engine.capture.run.Built
import com.seazn.capture.engine.capture.run.CaptureParts
import com.seazn.capture.engine.capture.run.CaptureRun
import com.seazn.capture.engine.capture.run.CoreCalls
import com.seazn.capture.engine.capture.run.EndingLines
import com.seazn.capture.engine.capture.run.Probe
import com.seazn.capture.engine.capture.run.StopGate
import com.seazn.capture.engine.core.Antibanding
import com.seazn.capture.engine.core.BitrateMode
import com.seazn.capture.engine.core.CameraTouch
import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.Encode
import com.seazn.capture.engine.core.GateConfirm
import com.seazn.capture.engine.core.MeterPoint
import com.seazn.capture.engine.core.PanCentre
import com.seazn.capture.engine.core.PairRequest
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.RtmpsTarget
import com.seazn.capture.engine.core.Side
import com.seazn.capture.engine.core.SpeechState
import com.seazn.capture.engine.core.SrtTarget
import com.seazn.capture.engine.core.Transition
import com.seazn.capture.engine.core.Tuning
import com.seazn.capture.engine.core.ZoomRange
import com.seazn.capture.engine.endpoints.CaptureClockLine
import com.seazn.capture.engine.net.HostLookup
import com.seazn.capture.engine.endpoints.CaptureEndpointFactory
import com.seazn.capture.engine.endpoints.EncoderDump
import com.seazn.capture.engine.endpoints.EncoderTap
import com.seazn.capture.engine.endpoints.RtmpDispatcher
import com.seazn.capture.engine.overlay.EncoderGated
import com.seazn.capture.engine.overlay.OverlayProcessorFactory
import com.seazn.capture.engine.overlay.PairingOverlay
import com.seazn.capture.engine.preview.PreviewSizes
import com.seazn.capture.engine.srt.SeaznSrtSink
import io.github.thibaultbee.streampack.core.elements.encoders.AudioCodecConfig
import io.github.thibaultbee.streampack.core.elements.encoders.VideoCodecConfig
import io.github.thibaultbee.streampack.core.elements.endpoints.composites.muxers.ts.data.TSServiceInfo
import io.github.thibaultbee.streampack.core.elements.sources.video.IVideoSourceInternal
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.CameraException
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.CameraSourceFactory
import com.seazn.capture.engine.ReleasedCameras
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.ICameraSource
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.extensions.backCameras
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.extensions.cameraManager
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.extensions.defaultCameraId
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.extensions.frontCameras
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.extensions.isBackCamera
import io.github.thibaultbee.streampack.core.interfaces.startStream
import io.github.thibaultbee.streampack.core.logger.Logger
import io.github.thibaultbee.streampack.core.streamers.single.SingleStreamer
import io.github.thibaultbee.streampack.core.streamers.single.cameraSingleStreamer
import io.github.thibaultbee.streampack.ext.srt.configuration.mediadescriptor.SrtMediaDescriptor
import com.seazn.capture.engine.threads.MediaThreads
import java.net.URLEncoder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Capture and publish with StreamPack (CD27, CD37, CD42). Holds no rule: [CaptureRun] decides which call
 * comes when and what is reported, on one consumer (PV38); [Parts] makes StreamPack's calls.
 */
@SuppressLint("MissingPermission") // CD37: the capture opens only after CAMERA and RECORD_AUDIO are granted
class StreamerAdapter(
  private val context: Context,
  private val tally: FrameTally,
  signals: AttemptSignals,
  private val cameras: CameraAvailability,
  private val calls: CoreCalls,
  side: () -> Side,
  /** F-S4-1: StreamPack's word that a camera was lost, from its own log lines (EngineHost's `VendorLines`). */
  private val losses: Flow<String>,
  /** N45: StreamPack's word that an open of a camera failed busy, from the same lines. */
  private val busies: Flow<String>,
  /** Stage A, Task 6: the pairing's score page (EngineHost's PairingOverlay), which outlives every streamer. */
  overlay: PairingOverlay,
  /**
   * N71 re-review m2: EngineHost's `VendorLines.flush`, so a stop's and a release's held vendor lines are said then; N76
   * review M1: through the writer it is handed, as lines about the broadcast ([flushVendor]).
   */
  private val vendorFlush: (write: (level: String, fields: Map<String, Any?>) -> Unit) -> Unit,
) : Capture {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default + CoroutineExceptionHandler { _, t -> calls.failure(t) })
  private val shown = PeakMeter()
  private val ready = PeakMeter()
  private val sound = SoundMeter(::level, calls.line)
  // Stall fix A: the sink's connect and srtdroid's socket calls run on two threads of their own at video priority, not
  // on `Dispatchers.IO`, whose normal priority the system starves at a lock, a wake or a focus change (diagnosis §4 A).
  private val sink =
    SeaznSrtSink(MediaThreads.pool(2, "srt-io-", Process.THREAD_PRIORITY_VIDEO, Process::setThreadPriority).asCoroutineDispatcher(), signals, calls.report, calls.line)

  /**
   * N76 review M2/N1: the mic's flush lines, through the writer of the stop or release under way, or, when StreamPack
   * stops on its own, with the sid held as each is written ([EndingLines]).
   */
  private val ending = EndingLines(calls)

  /** N76 review M1: the held vendor lines, said through [end] as `vendor-log` lines about the broadcast. */
  private fun flushVendor(end: (RecordEntry) -> Unit) = vendorFlush { level, fields -> end(RecordEntry("vendor-log", fields.toList(), level)) }
  private val lookup = HostLookup()
  private val clock = CaptureClockLine(calls.line, calls.report)

  /** Spec 2026-11-25-encoder-diagnostics §2: the encoder's format, a line when it changes, in every build. */
  private val format = EncoderFormatLine(calls.line)

  /** Spec §3: the dev twin's dump; null in the production app, whose package is not the dev twin's. */
  private val dump = if (EncoderDumpRules.allowed(context.packageName)) EncoderDump(context.filesDir, calls.line) else null
  private val encoder = EncoderTap(format, dump, { lastMode }, { current.value?.videoEncoder?.info?.name }, calls.line)

  /** N76: the video keyframes written past the endpoint, for the process: an ask's mark is the count before it. */
  private val keyFrames = MutableStateFlow(0L)
  private val endpoints = CaptureEndpointFactory(tally, sink, RtmpDispatcher.create(), clock, SERVICE, encoder) { keyFrames.update { it + 1 } }

  /**
   * Stage A: our copy of StreamPack's surface processor, which draws the score page's picture into the outputs the
   * targets name. The source is the pairing's page (Task 6) and the targets are the session's (Task 7: the overlay
   * policy's, none while the slate is up or no page is ready): until a page says ready, the camera alone. Sponsor
   * airtime: the pairing's score frames, and the proof reader's answer, which the overlay hands to the session. N70: the
   * repeats a processor draws are counted in the frame tally, so the stall watch reads camera frames alone.
   */
  private val overlayFactory = OverlayProcessorFactory(overlay, overlay::targets, overlay::routed, overlay.scoreFrames, overlay::answer, tally::repeated)

  /** Session 7, item 2: RTMPS's link reading, for the RTMPS attempt begun at its start. */
  private val rtmps = RtmpsLink()
  private val current = MutableStateFlow<SingleStreamer?>(null)
  override val streamer: StateFlow<SingleStreamer?> = current

  @Volatile private var cameraId: String? = null

  /** The last camera whose preview sizes were written, so a reopen of the same camera writes none (a change of camera writes again). */
  @Volatile private var sizedCamera: String? = null

  /** Spec 2026-11-24-capture-tuning §3.1: our own speech effects on the held recording, none while match sound is on. */
  private val speechEffects = SpeechEffects.create()

  /**
   * Spec §3.2: the mode the last customize asked the encoder for. Written inside StreamPack's encoder creation, read
   * by the build once `setVideoConfig` returns.
   */
  @Volatile private var lastMode: BitrateMode = BitrateMode.VBR

  /** N66: the thread each encoder's events came on, said once a broadcast. */
  private val threads = EncoderThreads()
  private var readinessJob: Job? = null

  /** D2 (1): a scope of its own, so a throw on a photo cannot reach `scope`'s handler above, which fails the session. */
  private val photoScope = CoroutineScope(SupervisorJob() + Dispatchers.Default + CoroutineExceptionHandler { _, t -> calls.line(RecordEntry("capture-call-failed", listOf("action" to "photo", "error" to t.javaClass.simpleName))) })
  private val gallery = GalleryPhoto(context.contentResolver, { current.value }, side)
  private val photo = PhotoRun({ name -> gallery.shoot(name) }, { current.value?.let(::cameraOurs) ?: false }, System::currentTimeMillis, calls.line)

  /** N45 I1: Camera2's own answer to whether our camera opens, while the slate is up. */
  private val probe = CameraProbe(context.cameraManager, context.mainExecutor)

  // Last: the run's consumer starts here, and only ever calls the parts for a call made after construction.
  private val run = CaptureRun(Parts(), signals, cameras, calls, side, scope)

  override fun open(request: PairRequest) = run.open(request)

  override fun close() = run.close()

  override fun execute(command: Command) = run.execute(command)

  override fun foreground() = run.foreground()

  override fun touch(touch: CameraTouch) = run.touch(touch)

  /** N76: a lock, a wake or a focus change, as the machine hears it: an on-air keyframe ask ([CaptureRun.transitioned]). */
  override fun transitioned(transition: Transition) = run.transitioned(transition)

  /** N45 I1: CameraWatch's word that our camera may be free now (an available, Camera2's priorities): a probe at once. */
  fun cameraMayBeFree() = run.mayBeFree()

  override fun takePhoto(done: (String) -> Unit) {
    photoScope.launch { done(photo.take().wire) }
  }

  override fun frames(attemptId: Int) = tally.read(attemptId)

  override fun link(attemptId: Int) = sink.counters(attemptId) ?: rtmps.counters(attemptId, endpoints::rtmpMetrics)

  override fun facts() = CaptureFacts(shown.take() ?: 0.0, clock.lastVideoEpochMs)

  /**
   * Review C7 I-2: the preview's open of the camera source failed (StreamPack 3.2.1's `PreviewView` catches it
   * and hands it to its `PreviewListener`, javap). The camera is not ready, and another app's hold of it is
   * contention, whose release has the machine reopen it.
   */
  override fun previewFailed(failure: Throwable) {
    val camera = current.value?.videoInput?.sourceFlow?.value as? ICameraSource ?: return
    cameras.openFailed(camera.cameraId, busy(failure))?.let(calls.report)
  }

  /**
   * C7 carry: Camera2's busy word anywhere in [failure]'s cause chain. An open that throws keeps Camera2's own
   * reason; one that fails in `StateCallback.onError` reaches us as a message-only `CameraException`, whose
   * busy messages are [BUSY_WORDS].
   */
  private fun busy(failure: Throwable): Boolean =
    generateSequence(failure) { it.cause }.take(8).any { cause ->
      (cause is CameraException && cause.message in BUSY_WORDS) || (cause is CameraAccessException && CameraAvailability.busy(cause.reason))
    }

  /**
   * Task 37's MicWatch: the session id of our recording that records (review I-1). Before air the meter's, which
   * every connect stops first; on air StreamPack's.
   */
  fun audioSessionId(): Int? = MicSilenceWatch.ours(sound.sessionId(), ::streamerSession)

  /** N66: the broadcast's recording's session id, our own source's ([ClockedMicSource]). */
  private fun streamerSession(): Int? = (current.value?.audioInput?.sourceFlow?.value as? ClockedMicSource)?.sessionId

  /** N66: a dispatch onto an encoder's own dispatcher, on the thread its codec's event came on. */
  private fun encoderDispatch(video: Boolean, thread: String) = threads.seen(video, thread)?.let(calls.line)

  private fun level(peak: Double) {
    shown.offer(peak)
    ready.offer(peak)
  }

  /** A11, CD42: every 500 ms while open, until the release cancels it. BridgeCore sends only a change of check on. */
  private suspend fun reportReadiness() {
    while (true) {
      calls.readiness(current.value?.let(::cameraOurs) ?: false, ready.take())
      delay(READINESS_MS)
    }
  }

  /**
   * CD42: before the connect, our camera is the video source and its open has not failed (review C7 I-2);
   * contention is the engine's `camera` field.
   */
  private fun cameraOurs(held: SingleStreamer): Boolean = cameras.ready(held.videoInput.sourceFlow.value is ICameraSource)

  /**
   * Preview-fill review I-1: one `preview-size` line each time the camera changes (the id differs from the last one
   * reported; `sizedCamera` holds only that last id, so a switch A to B and back to A writes three lines), when
   * StreamPack reports its source open (a preview or the start): the sizes the camera lists for a SurfaceHolder, the
   * class StreamPack's PreviewView asks for, and the size the preview gets ([PreviewSizes]). Wired (N30):
   * CapturePreviewView shows the PreviewView the camera through the 16:9 rule (`SixteenNineCamera`), so the size is
   * ours when a 16:9 size is listed and StreamPack's area pick otherwise, and the line says which. A reopen of the same
   * camera writes none. StreamPack's own log of its pick is dropped with the rest of its INFO, so this is the only word
   * the record has of it. Evidence only; a failure is one `capture-call-failed` line and the open is told on
   * regardless.
   */
  private suspend fun reportPreviewSizes(id: String) {
    if (id == sizedCamera) return
    sizedCamera = id
    quietly("preview-size") {
      val map = context.cameraManager.getCameraCharacteristics(id).get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
      val sizes = map?.getOutputSizes(SurfaceHolder::class.java).orEmpty().map { it.width to it.height }
      calls.line(PreviewSizes.entry(PreviewSizes.report(sizes, wired = true)))
    }
  }

  /** A teardown call whose failure is recorded and does not stop the next one. Never swallows cancellation. */
  private suspend fun quietly(action: String, block: suspend () -> Unit): Boolean =
    try {
      block()
      true
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      calls.line(RecordEntry("capture-call-failed", listOf("action" to action, "error" to e.javaClass.simpleName)))
      false
    }

  /** StreamPack's calls, one at a time on the run's consumer. */
  private inner class Parts : CaptureParts {
    override val held: Boolean
      get() = current.value != null

    /** P11, P12, I4: a failure is returned, with Camera2's reason when one is in its cause chain; never thrown. */
    override suspend fun build(rotation: Int, tuning: Tuning): Built {
      val id = context.cameraManager.backCameras.firstOrNull() ?: context.defaultCameraId
      cameras.selfChange(SystemClock.elapsedRealtime()) // our own open's availability events are ours
      // Stall fix A's priorities; N66: the codecs are made, and their events come, on the media looper, which N72 keeps for
      // the process: a released streamer's camera may still dispatch onto it.
      val dispatchers = LooperDispatchers(Process.THREAD_PRIORITY_AUDIO, Process.THREAD_PRIORITY_VIDEO, ::encoderDispatch)
      return buildOn(dispatchers, id, rotation, tuning)
    }

    /** [build] on [dispatchers]. */
    private suspend fun buildOn(dispatchers: LooperDispatchers, id: String, rotation: Int, tuning: Tuning): Built {
      val made =
        try {
          // Spec 2026-11-24-capture-tuning §3.1: CAMCORDER with no effects: match sound on is the ground's sound. Speech
          // processing, when wanted, is ours ([speech]). N66: our own source, which stamps each buffer's first sample.
          cameraSingleStreamer(
            context,
            cameraId = id,
            audioSourceFactory = ClockedMicSource.Factory(calls.line, ending::write),
            endpointFactory = endpoints,
            defaultRotation = rotation,
            surfaceProcessorFactory = overlayFactory,
            dispatcherProvider = dispatchers,
          )
        } catch (e: CancellationException) {
          throw e
        } catch (e: Exception) {
          return Built.Failed(id, accessReason(e), encoder = false, error = e)
        }
      lastMode = BitrateMode.of(tuning.constantBitrate, supported = null)
      configured(made, tuning)?.let { return Built.Failed(id, accessReason(it), encoder = true, error = it) }
      cameraId = id
      current.value = made
      threads.arm()
      sound.start()
      readinessJob = scope.launch { reportReadiness() }
      return Built.Ready(id, lastMode) // I-2: asked for, not opened: StreamPack opens it at the first preview or the start
    }

    /** I4: the Camera2 reason anywhere in the cause chain, so a wrapper of StreamPack's does not hide it. */
    private fun accessReason(e: Throwable): Int? =
      generateSequence(e) { it.cause }.take(8).filterIsInstance<CameraAccessException>().firstOrNull()?.reason

    /**
     * The codecs and the level effect; the streamer is released when they fail, and the failure returned. A cancelled
     * build releases it too, so no codec of a streamer nobody holds keeps running (review M8; N72: the looper is never
     * quit).
     */
    private suspend fun configured(made: SingleStreamer, tuning: Tuning): Exception? =
      try {
        made.setAudioConfig(AUDIO)
        made.setVideoConfig(video(tuning.constantBitrate))
        made.audioInput.processor.add(AudioLevelEffect(::level))
        null
      } catch (e: CancellationException) {
        withContext(NonCancellable) { quietly("release") { made.release() } }
        throw e
      } catch (e: Exception) {
        quietly("release") { made.release() }
        e
      }

    override suspend fun release() {
      val end = calls.endWriter() // N76 review M2: the release's lines, the sid taken as it begins
      ending.within(end) { releaseStreamer(end) } // review N1: and none left behind for a later self-stop
    }

    private suspend fun releaseStreamer(end: (RecordEntry) -> Unit) {
      rtmps.end()
      sound.stop()
      readinessJob?.cancel()
      readinessJob = null
      val held = current.value
      current.value = null // the preview unbinds first (Task 39)
      sizedCamera = null
      speechEffects.release() // spec 2026-11-24-capture-tuning §3.1: before the recording goes
      if (held != null) {
        // N72, review 2 I1: the view may still set and start the old camera's preview, which would reopen it (same id).
        (held.videoInput.sourceFlow.value as? ICameraSource)?.let(ReleasedCameras.gate::retire)
        gateEncoder(held) // N64 (b): the streamer goes either way, so the answer changes nothing here
        quietly("stop") { held.stopStream() }
        quietly("close") { held.close() }
        quietly("release") { held.release() }
      }
      flushVendor(end) // re-review m2: and the capture's, at its release
      cameras.held(null) // C6: another app's take of our old camera is heard again
      cameras.sessionEnded()
      tally.begin(-1)
      dump?.broadcastOver() // spec 2026-11-25-encoder-diagnostics §3: a new capture's next attempt dumps again
      calls.readiness(false, null) // no buffer: the capture is gone (spec §4, pre-flight F5)
    }

    override fun beforeConnect(attemptId: Int, startBitrateBps: Int) {
      sound.stop()
      tally.begin(attemptId)
      clock.newAttempt()
      format.newAttempt()
      dump?.attempt(lastMode)
      current.value?.videoEncoder?.bitrate = startBitrateBps
    }

    override suspend fun start(connect: Command.Connect): Boolean {
      val held = checkNotNull(current.value) { "no streamer held" }
      when (val target = connect.target) {
        is SrtTarget -> {
          rtmps.end()
          val plan = SrtOptions.plan(target, connect.maxBwBytesPerSecond) ?: return false
          sink.next(plan, connect.attemptId, connect.network) // N49: bound to the network the attempt was asked on
          held.startStream(SrtMediaDescriptor(plan.host, plan.port, serviceInfo = SERVICE))
        }
        is RtmpsTarget -> {
          lookup.warm(target.url) // C6 re-review: komuxer's own lookup is blocking; this one is inside the start's bound
          rtmps.begin(connect.attemptId)
          held.startStream(target.url.trimEnd('/') + "/" + URLEncoder.encode(target.streamKey, "UTF-8"))
        }
      }
      LooperDispatchers.keepMediaPriority() // review N74 M4: once the codecs are made and started on it
      // Review N74 I2/M5: which AAC encoder the device round's joins went to (a name, never a credential).
      Logger.w("StreamerAdapter", "Audio encoder: ${runCatching { held.audioEncoder?.info?.name }.getOrNull() ?: "unknown"}")
      return true
    }

    // N76 review M2: the mic's flush is about the broadcast this stop began for; review N1: and only within it.
    override suspend fun stop(drain: Boolean, end: (RecordEntry) -> Unit): StopGate = ending.within(end) { stopStreamer(drain, end) }

    private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit): StopGate {
      rtmps.end()
      dump?.stopped()
      val held = current.value ?: return StopGate.UNGATED
      sink.drainNextClose(drain, end) // N75: a broadcast's Stop or End drains the SRT socket its close closes (review N74 M2: held)
      val gate = gateEncoder(held)
      quietly("stop") { held.stopStream() }
      quietly("close") { held.close() }
      sink.drainNextClose(false) // an RTMPS close never reached the sink: the flag is never left for a later close
      flushVendor(end) // re-review m2: the broadcast's held vendor lines, counted as its own (N76 M1: with its sid)
      // Review minor 2: read after the stop and the close, not at the confirm's bound: a GL thread that was slow has run
      // the no-op by now, and only a stuck one has not.
      return StopGate.of(gate)
    }

    /**
     * N64 (b): before a stop flushes the encoder, the processor stops drawing into it, confirmed on its GL thread
     * ([EncoderGated]); the next encoder surface, which the stop's reset makes, opens it again. Only while the stream is
     * streaming: StreamPack's stop of one that is not resets no encoder and adds no surface, so a gate shut then would
     * never open. Null when nothing was shut. A stop StreamPack makes on its own when the endpoint closes is gated by
     * [shutOnSelfStop]; one it makes on an encoder's error is not (review minor 1).
     */
    private fun gateEncoder(held: SingleStreamer): GateConfirm? {
      if (!held.isStreamingFlow.value) return null
      val gated = held.videoInput.processor as? EncoderGated ?: return null
      return gated.shutEncoder()
    }

    /**
     * N76: StreamPack 3.2.1's `IEncoder.requestKeyFrame` (MediaCodecEncoder: `setParameters` with
     * `PARAMETER_KEY_REQUEST_SYNC_FRAME`), from the run's queue, never the media looper; a codec not executing throws,
     * which is no keyframe, never a failure.
     */
    override fun askKeyFrame(): Long? {
      val encoder = current.value?.videoEncoder ?: return null
      val mark = keyFrames.value
      return try {
        encoder.requestKeyFrame()
        mark
      } catch (e: Exception) {
        null
      }
    }

    override suspend fun keyFrameWritten(mark: Long) {
      keyFrames.first { KeyFrames.past(it, mark) }
    }

    override suspend fun endpointClosed() {
      val held = current.value ?: awaitCancellation()
      held.endpoint.isOpenFlow.first { open -> !open }
      shutOnSelfStop(held)
    }

    /**
     * Review minor 1: StreamPack 3.2.1 stops a stream on its own when its endpoint closes (`EncodingPipelineOutput`'s
     * `isOpenFlow` collector launches `stopStream`), flushing and resetting the encoder as a stop of ours does, but with
     * no gate. Heard here from the same flow, the gate is closed at once, unconfirmed: that flush has started or is about
     * to, and a wait would only delay the shut. Only the reset's new surface opens it again (`EncoderGate.added`); a
     * streamer released first takes its processor, and its gate, with it. A stop of ours for the drop that follows
     * confirms as ever.
     *
     * Re-review of minor 1: nothing else reopens it. The streamer's `isStreamingFlow` is the pipeline's
     * (`SingleStreamerImpl.kt:111`), which drops when the camera input stops (`onStopStream`, `StreamerPipeline`'s
     * `stopStreamInputsIfNeededUnsafe`), before the encoder's flush and before the output's own flag
     * (`EncodingPipelineOutput.stopStreamUnsafe`: `onStopStream`, `stopStreamElements`, then `_isStreamingFlow.emit`):
     * an opener on it reopened the gate through the flush it covers, and over a stop of ours that overlapped it (N52's
     * provisional retry). Read here, just before the close, it orders the close before the reset's add: a stream that
     * still reads streaming may already have a self-stop launched, or be stopping its input, but that input stop,
     * which comes before the reset, has not finished; so the reset's add cannot have run yet.
     *
     * An encoder's error stops the stream the same way (`onInternalError`) and is not gated: nothing tells the capture of
     * it first, and N64 (a)'s whole rebuild is its recovery.
     */
    private fun shutOnSelfStop(held: SingleStreamer) {
      if (!held.isStreamingFlow.value) return
      val gated = held.videoInput.processor as? EncoderGated ?: return
      gated.closeEncoder()
    }

    override suspend fun afterBroadcast() {
      threads.arm() // N66: the next broadcast says its encoders' threads
      dump?.broadcastOver()
      slate(false)
      tally.begin(-1)
      sound.start()
    }

    override fun bitrate(bps: Int) {
      current.value?.videoEncoder?.bitrate = bps
    }

    override fun maxBw(attemptId: Int, bytesPerSecond: Long) = sink.setMaxBw(attemptId, bytesPerSecond)

    override suspend fun switchCamera() {
      val held = current.value ?: return
      val manager = context.cameraManager
      val onBack = cameraId?.let(manager::isBackCamera) ?: true
      val other = (if (onBack) manager.frontCameras else manager.backCameras).firstOrNull() ?: return
      cameras.selfChange(SystemClock.elapsedRealtime())
      cameras.opening(other) // I-2: before the source, so its open is ours; held once StreamPack reports it open
      held.setVideoSource(CameraSourceFactory(other))
      cameraId = other
    }

    override suspend fun reopenCamera(): Boolean {
      val held = current.value ?: return false
      val id = cameraId ?: return false
      // Item (c): StreamPack skips a camera source of the same id (isSourceEquals), so only the slate's swap opens one.
      if (held.videoInput.sourceFlow.value is ICameraSource) return false
      cameras.selfChange(SystemClock.elapsedRealtime())
      cameras.opening(id) // I-2, review C7 M-4: held once StreamPack reports the new source open
      return quietly("reopen") { held.setVideoSource(CameraSourceFactory(id)) }
    }

    override suspend fun slate(on: Boolean) {
      val held = current.value ?: return
      // Decision 7: the slate goes on air with silent audio, muted before it goes up.
      if (on) held.audioInput.isMuted = true
      val onSlate = held.videoInput.sourceFlow.value !is ICameraSource
      if (on != onSlate) {
        if (on) {
          held.setVideoSource(SlateSource.factory(context))
        } else {
          cameraId?.let {
            cameras.opening(it) // I-2: a new camera source, opened afresh
            held.setVideoSource(CameraSourceFactory(it))
          }
        }
      }
      // N45: the mic back once our camera is the source again (review M2: not over the slate), past the source
      // check: on air the reopen has swapped the camera in by the time the slate comes down, and a return at the
      // check left the mic silent for the rest of the broadcast.
      if (!on) held.audioInput.isMuted = false
    }

    override fun micSessionKnown(): Boolean = streamerSession() != null

    /** C7 carry: our camera's id when the start failed on Camera2's busy word ([busy]). */
    override fun busyCamera(failure: Throwable): String? = cameraId?.takeIf { busy(failure) }

    /** F-S4-1: our camera's id when the start failed on the camera's own failure, by the core's reading of it. */
    override fun cameraFailed(failure: Throwable): String? = cameraId?.takeIf { CameraFailures.camera(failure) }

    override fun cameraLosses(): Flow<String> = losses

    override fun busyOpens(): Flow<String> = busies

    /**
     * N45 I1: Camera2's answer ([CameraProbe]) for the camera the slate stands in for. Never beside a camera source of
     * StreamPack's (after a reopen's swap, before the slate is down): a second open of ours would evict our own.
     */
    override suspend fun probeCamera(): Probe? {
      val held = current.value ?: return null
      if (held.videoInput.sourceFlow.value is ICameraSource) return null
      val id = cameraId ?: return null
      return probe.open(id)
    }

    /**
     * Spec 2026-11-24-camera-stabilisation §4: camera settings belong to one camera source (3.2.1, javap:
     * `ICameraSource.getSettings`), so only the source held now, of that id, is read. `isOpticalAvailable` is StreamPack's
     * read of `LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION` for ON.
     */
    override fun opticalStabiliser(cameraId: String): Boolean? =
      heldCamera(cameraId)?.settings?.stabilization?.isOpticalAvailable

    /**
     * Spec §4: StreamPack 3.2.1's `setIsEnableOptical(true)` only sets the key (javap: its ON branch returns after
     * `CameraSettings.set`; only OFF applies the repeating request), so the repeating request is applied here after it.
     * The run asks only after an accepted open: against a device not open, `set` and `applyRepeatingSession` open it.
     */
    override suspend fun stabilise(cameraId: String) {
      val camera = heldCamera(cameraId) ?: return
      camera.settings.stabilization.setIsEnableOptical(true)
      camera.settings.applyRepeatingSession()
    }

    /** Spec 2026-11-24-capture-tuning §3.1: null when nothing is held or its recording's session is not readable yet. */
    override suspend fun speech(on: Boolean): SpeechState? {
      val session = streamerSession() ?: return null
      return speechEffects.set(session, on)
    }

    /** Spec §3.3: the source held now, of that id, only, as [stabilise]. */
    override suspend fun antibanding(cameraId: String): Antibanding? = heldCamera(cameraId)?.let { Antibands.set(it) }

    /**
     * Spec 2026-11-25-zoom-and-metering (owner, 2026-11-26): zoom is a digital crop of the one camera, 1x to the camera's
     * `SCALER_AVAILABLE_MAX_DIGITAL_ZOOM`, of the held camera source [cameraId] while it is open now. No lens switch.
     */
    override fun zoomRange(cameraId: String): ZoomRange? =
      openCamera(cameraId)?.let { Pans.range(it.settings.characteristics) }

    /** Spec §3.5: the crop window for the zoom and centre on the held camera source [cameraId], only while it is open now. */
    override suspend fun pan(cameraId: String, ratio: Float, centre: PanCentre, frameDegrees: Int): Boolean {
      val camera = openCamera(cameraId) ?: return false
      Pans.set(camera, ratio, centre, frameDegrees)
      return true
    }

    /** Spec §4: the focus and exposure regions ([Meters]) on the held camera source [cameraId], only while it is open now. */
    override suspend fun meter(cameraId: String, point: MeterPoint?, frameDegrees: Int, ratio: Float, centre: PanCentre): Boolean {
      val camera = openCamera(cameraId) ?: return false
      Meters.set(camera, point, frameDegrees, ratio, centre)
      return true
    }

    /**
     * Spec 2026-11-25-zoom-and-metering: the held source of that id while StreamPack reports it open now, previewing or
     * streaming (the flows [cameraOpens] reads; javap, 3.2.1: both turn false when its device closes, a loss's included).
     * Against a device not open, `CameraSettings.set` and `applyRepeatingSession` open it. The run's accepted-open gate
     * comes first; this is the device's own word at the moment of the call.
     */
    private fun openCamera(cameraId: String): ICameraSource? =
      heldCamera(cameraId)?.takeIf { it.isPreviewingFlow.value || (it as? IVideoSourceInternal)?.isStreamingFlow?.value == true }

    /** The held streamer's camera source, when it is camera [cameraId]: never a slate, a switch's other camera or none. */
    private fun heldCamera(cameraId: String): ICameraSource? =
      (current.value?.videoInput?.sourceFlow?.value as? ICameraSource)?.takeIf { it.cameraId == cameraId }

    /**
     * Review C7 I-2: each camera source's id when StreamPack 3.2.1 reports it open, previewing or streaming
     * (javap: `CameraSource.startPreview` and `startStream` emit true after `CameraController.addTarget`, the
     * lazy open). A new source, a switch's or a reopen's, is watched afresh. F-S4-1: each time it turns open,
     * not once: a camera lost on air reads not ready until StreamPack's next start opens it again, and only
     * that open says so (CameraSource turns both false when its device closes, the 3.2.1 sources).
     */
    @OptIn(ExperimentalCoroutinesApi::class) // transformLatest
    override fun cameraOpens(): Flow<String> {
      val held = current.value ?: return emptyFlow()
      return held.videoInput.sourceFlow.transformLatest { source ->
        val camera = source as? ICameraSource ?: return@transformLatest
        val streaming = (camera as? IVideoSourceInternal)?.isStreamingFlow ?: MutableStateFlow(false)
        combine(camera.isPreviewingFlow, streaming) { previewing, streams -> previewing || streams }
          .distinctUntilChanged()
          .filter { it }
          .collect {
            reportPreviewSizes(camera.cameraId)
            emit(camera.cameraId)
          }
      }
    }
  }

  /**
   * Spec 2026-11-24-capture-tuning §3.2: [constant] asks for CBR only when the encoder StreamPack picks lists it
   * ([EncoderModes]); [lastMode] says what was asked. customize runs inside StreamPack's encoder creation.
   */
  private fun video(constant: Boolean) =
    VideoCodecConfig(
      mimeType = MediaFormat.MIMETYPE_VIDEO_AVC,
      startBitrate = Encode.START_BPS,
      resolution = Size(Encode.WIDTH, Encode.HEIGHT),
      fps = 30,
      // N47: 3 s, not 2 s. Cloudflare requires 2–10 s and a 60-frame GOP's timing jitter (1986–2012 ms) crossed the floor.
      // S5: one constant, which the delivery watch's segment is too.
      gopDurationInS = Encode.GOP_MS / 1_000f,
      customize = { _ ->
        val mode = BitrateMode.of(constant, if (constant) EncoderModes.cbrSupported(this) else null)
        lastMode = mode
        EncoderKeys.video(mode).forEach { (key, value) -> setInteger(key, value) }
      },
    )

  private companion object {
    const val READINESS_MS = 500L

    /**
     * StreamPack's `CameraException` messages (3.2.0 and 3.2.1) for `StateCallback.onError`'s ERROR_CAMERA_IN_USE (1) and
     * ERROR_MAX_CAMERAS_IN_USE (2), read with javap from `CameraUtils$openCamera$2$callbacks$1`. Its other
     * codes (disabled, device, service, unknown) are no other app's hold.
     */
    val BUSY_WORDS = setOf("Camera already in use", "Max cameras in use")


    // StreamPack's TSServiceInfo declares `id: Short` (3.2.0's source, TSServiceInfo.kt:20; 3.2.1 javap).
    val SERVICE = TSServiceInfo(TSServiceInfo.ServiceType.DIGITAL_TV, 0x4698.toShort(), "Seazn", "Seazn Capture")

    /** M10: PcmPeak reads 16-bit samples, so the byte format is set, never left to a default. */
    val AUDIO =
      AudioCodecConfig(
        mimeType = MediaFormat.MIMETYPE_AUDIO_AAC,
        startBitrate = 128_000,
        sampleRate = 48_000,
        channelConfig = AudioFormat.CHANNEL_IN_STEREO,
        byteFormat = AudioFormat.ENCODING_PCM_16BIT,
        // N74: after StreamPack's `max-input-size` 0, so the codec's input buffer holds a backlog's reads (MicQueue.take).
        customize = { setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, MicPlan.inputBytes(AUDIO_BYTES_PER_FRAME)) },
      )

    /** Stereo 16-bit: the frame [AUDIO] asks for, so the codec's input buffer is sized in its frames (N74). */
    private const val AUDIO_BYTES_PER_FRAME = 4
  }
}
