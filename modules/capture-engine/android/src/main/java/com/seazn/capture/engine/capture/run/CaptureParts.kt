package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.core.Antibanding
import com.seazn.capture.engine.core.BitrateMode
import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.GateConfirm
import com.seazn.capture.engine.core.MeterPoint
import com.seazn.capture.engine.core.PanCentre
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.SpeechState
import com.seazn.capture.engine.core.Tuning
import com.seazn.capture.engine.core.ZoomRange
import kotlinx.coroutines.flow.Flow

/**
 * What [CaptureRun]'s rules ask of StreamPack (Task 36). `StreamerAdapter` is the real one; core's tests
 * fake it. Every call comes from the run's one consumer, never two at once.
 */
interface CaptureParts {
  /** A streamer is built and not yet released. */
  val held: Boolean

  /**
   * Builds the camera, microphone and encoders, encoding at [rotation] (CD42), or says why it built nothing. Spec
   * 2026-11-24-capture-tuning §3: [tuning] is the run's latest; the encoder's bitrate mode is set from it here, and
   * only here, so it never changes under a held streamer.
   */
  suspend fun build(rotation: Int, tuning: Tuning): Built

  /** Releases the held streamer, if any, and closes the camera's session: the preview unbinds first (CD37). */
  suspend fun release()

  /** Before a connect: the meter's own recording stops, and the tally, the capture clock and the encoder's bitrate start [attemptId]. */
  fun beforeConnect(attemptId: Int, startBitrateBps: Int)

  /** Opens the endpoint and starts the stream. False when the target does not plan; a throw is the connect's failure. */
  suspend fun start(connect: Command.Connect): Boolean

  /**
   * Stops the stream and closes the endpoint. A call's failure is recorded, never thrown. N64 (b): its encoder gate.
   * N75: [drain] for a broadcast's Stop or End: the SRT socket is closed once its send buffer empties, at most 2 s
   * later, off the caller; a reconnect's or a replaced attempt's close is at once. N76 review M1/M2: [end] writes the
   * stop's lines that come after the machine's `ended` (the mic's flush, the drain's outcome, the held vendor lines), with
   * the sid the run took when the stop began.
   */
  suspend fun stop(drain: Boolean, end: (RecordEntry) -> Unit): StopGate

  /**
   * N76: asks the held streamer's video encoder for a keyframe now (StreamPack 3.2.1's `IEncoder.requestKeyFrame`,
   * MediaCodec's `PARAMETER_KEY_REQUEST_SYNC_FRAME`): the count of video keyframes written past the endpoint before the
   * ask, for [keyFrameWritten], or null when none could be asked (no streamer or encoder held, or the codec refused).
   * Never thrown, never waits.
   */
  fun askKeyFrame(): Long?

  /** N76: returns once a video keyframe past [mark] has been written past the endpoint. Unbounded: the run bounds it. */
  suspend fun keyFrameWritten(mark: Long)

  /** Returns once the held endpoint has closed. */
  suspend fun endpointClosed()

  /** The broadcast is over and the camera stays: the slate off, the tally idle, the meter's recording back. */
  suspend fun afterBroadcast()

  fun bitrate(bps: Int)

  fun maxBw(attemptId: Int, bytesPerSecond: Long)

  suspend fun switchCamera()

  /**
   * The slate's swap back to our camera: true when that opened it again. False over a camera source, which
   * StreamPack would skip as the same source (item (c)); the run builds the camera afresh when nothing is on air.
   */
  suspend fun reopenCamera(): Boolean

  suspend fun slate(on: Boolean)

  /** Whether StreamPack's AudioRecord session id can be read (N8). */
  fun micSessionKnown(): Boolean

  /**
   * C7 carry: the id of the camera another app holds, when [failure], a start's, is Camera2 saying ours
   * is busy. StreamPack (3.2.0 and 3.2.1, javap) opens the camera lazily, at the first preview or the start, so a camera
   * taken before then shows only there. Null for any other failure, the transport's included.
   */
  fun busyCamera(failure: Throwable): String?

  /**
   * Review C7 I-2: the id of each camera source the held streamer is given, each time StreamPack reports it open,
   * previewing or streaming (3.2.1, javap: `isPreviewingFlow` and `isStreamingFlow` turn true only after the
   * lazy open succeeds; F-S4-1: each time, so an open after a loss is seen). Nothing while nothing is held.
   */
  fun cameraOpens(): Flow<String>

  /**
   * Device session 4, F-S4-1: the id of each camera StreamPack reports lost (Camera2 disconnected it, or put it in a
   * device error), from its own log lines (`VendorLines`): 3.2.1 has no other word for it.
   */
  fun cameraLosses(): Flow<String>

  /**
   * N45: the id of each camera whose open StreamPack logs failed busy (Camera2's ERROR_CAMERA_IN_USE or
   * ERROR_MAX_CAMERAS_IN_USE: another app holds it), from its own log lines (`VendorLines`). A start's or a reopen's
   * open of it can fail so with nothing thrown (3.2.1 logs "Error to add target stream" and carries on), so this is
   * the only word of it then.
   */
  fun busyOpens(): Flow<String>

  /**
   * F-S4-1: the id of our camera when [failure], a start's, is the camera's own (`CameraFailures`), not the
   * transport's. Asked after [busyCamera]: another app's take is that one. Null for any other failure.
   */
  fun cameraFailed(failure: Throwable): String?

  /**
   * N45 I1: whether our camera opens now, while the slate is up: Camera2 opens it and closes it at once, beside no
   * source of StreamPack's, within [Probe.BOUND_MS]. Null when there is nothing to probe: nothing held, or StreamPack
   * holds a camera source, beside which a second open of ours would evict our own.
   */
  suspend fun probeCamera(): Probe?

  /**
   * Spec 2026-11-24-camera-stabilisation §4: whether camera [cameraId] has OIS (StreamPack's `isOpticalAvailable`, from
   * `LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION`). Null when the source held now is not that camera: a slate, a switch
   * since, or nothing held.
   */
  fun opticalStabiliser(cameraId: String): Boolean?

  /**
   * Turns OIS on for the held camera source [cameraId] and applies it to the running session. Asked only of a camera
   * that has OIS. A throw is the run's to record; it never reaches the session's failure path.
   */
  suspend fun stabilise(cameraId: String)

  /**
   * Spec 2026-11-24-capture-tuning §3.1: speech processing (AEC and NS) on, or off, on the held streamer's microphone,
   * at once, with no stop or start. Null when nothing is held or its recording's session is not known yet. A throw is
   * the run's to record; it never reaches the session's failure path.
   */
  suspend fun speech(on: Boolean): SpeechState?

  /**
   * Spec §3.3: antibanding AUTO on the held camera source [cameraId] where it lists it, and what the capture result
   * then said. Null when the source held now is not that camera. Asked only after an accepted open, as [stabilise] is.
   */
  suspend fun antibanding(cameraId: String): Antibanding?

  /**
   * Spec 2026-11-25-zoom-and-metering §3: camera [cameraId]'s zoom ratios (1x to `SCALER_AVAILABLE_MAX_DIGITAL_ZOOM`, a crop of the one camera). Null unless the
   * source held now is that camera and StreamPack reports it open now: a setter against a closed device opens it.
   */
  fun zoomRange(cameraId: String): ZoomRange?

  /**
   * Spec §3 and §3.5: zoom [ratio] of the picture, centred at [centre], as a digital crop of the one camera: the
   * `SCALER_CROP_REGION` window, with `CONTROL_ZOOM_RATIO` kept at 1.0. The whole array at 1x. False, with nothing set,
   * when the held source is not camera [cameraId] or is not open now.
   */
  suspend fun pan(cameraId: String, ratio: Float, centre: PanCentre, frameDegrees: Int): Boolean

  /**
   * Spec §4: focus and exposure metered at [point] of the picture (zoomed to [ratio], centred at [centre]) encoded at [frameDegrees], or the camera's own
   * metering with null; continuous focus stays the mode. False, with nothing set, when the held source is not camera
   * [cameraId] or is not open now.
   */
  suspend fun meter(cameraId: String, point: MeterPoint?, frameDegrees: Int, ratio: Float, centre: PanCentre): Boolean
}

/** N45 I1: what a probe of our camera found ([CaptureParts.probeCamera]). */
sealed interface Probe {
  /** Camera2 opened [cameraId] for us, and it is closed again: nothing holds it from us now. */
  data class Opened(val cameraId: String) : Probe

  /** It did not open: [error] is a plain word, Camera2's reason ([refusedOnError], [refusedOnAccess]) or a class name. */
  data class Refused(val error: String) : Probe

  companion object {
    /** The probe's bound: an open that answers nothing by then is refused, `timeout`. */
    const val BOUND_MS = 2_000L

    /**
     * Review R1-M2: how long a timed-out probe still waits for its open's close before the capture's queue moves on.
     * Camera2 cannot cancel an open asked; one that answers later still is closed as it comes.
     */
    const val SETTLE_MS = 1_000L

    fun refusedOnError(code: Int) = Refused(STATE_ERRORS[code] ?: "error-$code")

    fun refusedOnAccess(reason: Int) = Refused(ACCESS_REASONS[reason] ?: "access-$reason")

    /** `CameraDevice.StateCallback`'s ERROR_* codes (javap -constants, android-36's android.jar). */
    private val STATE_ERRORS = mapOf(1 to "in-use", 2 to "max-in-use", 3 to "disabled", 4 to "device", 5 to "service")

    /** `CameraAccessException`'s reasons (the same jar). */
    private val ACCESS_REASONS = mapOf(1 to "disabled", 2 to "disconnected", 3 to "error", 4 to "in-use", 5 to "max-in-use")
  }
}

/** What a build made: a streamer, or why none. */
sealed interface Built {
  /** A streamer, on [cameraId]: asked for, not yet opened (StreamPack opens it lazily, review C7 I-2). */
  data class Ready(val cameraId: String, val mode: BitrateMode = BitrateMode.VBR) : Built

  /**
   * Nothing built. [reason] is Camera2's `CameraAccessException` reason, when one is in the cause chain;
   * [encoder] when the camera was had and the codecs' configuration failed. [error] is the platform's own.
   */
  class Failed(val cameraId: String, val reason: Int?, val encoder: Boolean, val error: Throwable) : Built
}

/**
 * N64 (b): a stop's encoder gate, as the capture read it after the stop and the close (review minor 2). [confirmed]: the
 * GL thread ran the gate's no-op by then, or there was nothing to gate; false: it is stuck, and only a new streamer gets
 * a new one. [ms] (review minor 5): how long the confirm took from the shut, when a gate was shut and confirmed; null
 * otherwise, so it never says how long a stuck thread was waited for. The record carries it on a `capture-rebuilt` line;
 * nothing goes to logcat, since the glue never logs to the console (GlueRulesTest), so a stop that rebuilds nothing
 * reports no time: a ruling for the controller (the dispatch asked for logcat too).
 */
data class StopGate(val confirmed: Boolean, val ms: Long? = null) {
  companion object {
    /** Nothing was shut: the stream was not streaming, or its processor has no gate. */
    val UNGATED = StopGate(confirmed = true)

    /** [gate] read once: its time is there exactly when it was confirmed. Null is a stop with nothing shut. */
    fun of(gate: GateConfirm?): StopGate {
      if (gate == null) return UNGATED
      val ms = gate.confirmedMs
      return StopGate(confirmed = ms != null, ms = ms)
    }
  }
}
