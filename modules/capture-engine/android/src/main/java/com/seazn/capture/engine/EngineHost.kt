package com.seazn.capture.engine

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import com.seazn.capture.engine.adapter.AttemptSignals
import com.seazn.capture.engine.adapter.BridgeCore
import com.seazn.capture.engine.adapter.CameraAvailability
import com.seazn.capture.engine.adapter.FrameTally
import com.seazn.capture.engine.adapter.MicSilenceWatch
import com.seazn.capture.engine.adapter.OwnedSlot
import com.seazn.capture.engine.adapter.RecordFile
import com.seazn.capture.engine.capture.Capture
import com.seazn.capture.engine.capture.StreamerAdapter
import com.seazn.capture.engine.capture.run.CoreCalls
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Transition
import com.seazn.capture.engine.endpoints.TlsGuard
import com.seazn.capture.engine.http.HttpAdapter
import com.seazn.capture.engine.overlay.PairingOverlay
import com.seazn.capture.engine.overlay.ScoreOverlayHost
import com.seazn.capture.engine.realtime.NudgeLink
import com.seazn.capture.engine.realtime.OkHttpNudgeSockets
import com.seazn.capture.engine.vendor.VendorLines
import com.seazn.capture.engine.watch.CameraWatch
import com.seazn.capture.engine.watch.DeviceSampler
import com.seazn.capture.engine.watch.MicWatch
import com.seazn.capture.engine.watch.NetworkWatch
import com.seazn.capture.engine.watch.PoseWatch
import com.seazn.capture.engine.watch.TransitionWatch
import expo.modules.kotlin.AppContext
import io.github.komedia.komuxer.logger.KomuxerLogger
import io.github.thibaultbee.streampack.core.logger.Logger
import java.io.File
import kotlinx.coroutines.flow.MutableSharedFlow

/**
 * One engine per process (carry 18), built on the application context so a JS reload never leaves
 * it holding a dead React context (CD32). Module instances come and go; each takes the listener and
 * the AppContext slots in OnCreate and releases them in OnDestroy, and a stale release is a no-op.
 */
object EngineHost {
  val listener = OwnedSlot<(String, Map<String, Any?>) -> Unit>()
  val appContext = OwnedSlot<AppContext>()

  private class Parts(val core: BridgeCore, val capture: Capture, val keeper: PairingKeeper, val record: RecordFile, val overlay: PairingOverlay)

  @Volatile private var parts: Parts? = null

  /** F-S4-1: camera losses held for the capture's watch; one loss per device event, so a few are plenty. */
  private const val LOSSES_HELD = 8

  fun core(context: Context): BridgeCore = parts(context).core

  fun capture(context: Context): Capture = parts(context).capture

  /** N53: the record file, for the module's `readRecord`; never the core's (AGENTS §2's third call that answers). */
  fun recordFile(context: Context): RecordFile = parts(context).record

  /** The pairing's keeper, for the foreground service (Task 38). */
  fun keeper(context: Context): PairingKeeper = parts(context).keeper

  /** Stage A, Task 7: the pairing's score page, for the preview, which sets itself again when its route moves. */
  fun overlay(context: Context): PairingOverlay = parts(context).overlay

  /**
   * Re-review 4 cap: the app's return to the foreground (the module's lifecycle), for the capture's camera
   * rebuilds. Only a capture already built hears it: a foreground builds nothing.
   */
  fun foreground() {
    parts?.capture?.foreground()
  }

  /**
   * Stall fix C: the app's activity lost or regained the foreground (the module's lifecycle: Home, the lock, another app),
   * for the core's transition window, and (N76) the capture's on-air keyframe asks. Dropped before the core exists: no
   * broadcast is held then.
   */
  fun focus(gained: Boolean) {
    val transition = if (gained) Transition.FOCUS_GAINED else Transition.FOCUS_LOST
    val held = parts ?: return
    held.core.report(Input.Transitioned(transition))
    held.capture.transitioned(transition)
  }

  /** A glue line into the record, from any thread; dropped before the core exists. */
  fun line(entry: RecordEntry) {
    parts?.core?.log(entry.level, entry.kind, entry.fields.toMap())
  }

  @Synchronized
  private fun parts(context: Context): Parts = parts ?: build(context.applicationContext).also { parts = it }

  private fun build(app: Context): Parts {
    // F-S4-1: StreamPack's own lines are its only word that a camera was lost; the capture hears them here. N45: and
    // that an open of it failed busy, which StreamPack can swallow (a start's, a reopen's).
    val cameraLosses = MutableSharedFlow<String>(extraBufferCapacity = LOSSES_HELD)
    val busyOpens = MutableSharedFlow<String>(extraBufferCapacity = LOSSES_HELD)
    val vendor = VendorLines({ id -> cameraLosses.tryEmit(id) }, { id -> busyOpens.tryEmit(id) }) { level, fields -> parts?.core?.log(level, "vendor-log", fields) }
    Logger.logger = VendorLogger(vendor)
    KomuxerLogger.logger = KomuxerVendorLogger(vendor) // C6 m-4: RTMPS's own
    TlsGuard.record = ::line
    TlsGuard.install(TlsGuard.MODE)
    val thread = HandlerThread("capture-engine").apply { start() }
    val scheduler = HandlerScheduler(Handler(thread.looper))
    lateinit var core: BridgeCore
    val report: (Input) -> Unit = { core.report(it) }
    // Review C7 fix rounds 2 and 3: EngineHost.line drops lines until this build returns, and every watcher started
    // here can write before that (the device sampler samples at once; a callback can answer at registration). Their
    // lines go to the core: the one line of every watcher the build starts. None writes before core.start(), after
    // which startWatchers starts them.
    val toCore: (RecordEntry) -> Unit = { core.log(it.level, it.kind, it.fields.toMap()) }
    val cameras = CameraAvailability()
    val pose = PoseWatch(app, { core.readiness(pose = it) }, ::line)
    // C6 carry: the build encodes the side held (CD42), the pose watch's, never a constant.
    // Stage A, Task 6: the pairing's score page, one source for every streamer. Task 7: what the page says reaches the
    // session's overlay policy; a signal only follows a load, which the core asks for, so the core exists by then.
    // Fix round 2: each word carries the core's number for the load it serves; the core drops any but the last load's.
    // Sponsor airtime: the proof reader's answers reach the session's proof policy, from a GL thread or the reader's own.
    val overlay =
      PairingOverlay(
        make = { ScoreOverlayHost(app) { epoch, signal -> core.overlaySignal(epoch, signal) } },
        answered = { ticket, picture, inVideo, glMs -> core.scoreLayerPicture(ticket, picture, inVideo, glMs) },
      )
    val capture = StreamerAdapter(app, FrameTally(), AttemptSignals(), cameras, coreCalls { core }, pose::side, cameraLosses, busyOpens, overlay, vendor::flush)
    val device = DeviceSampler(app, report, toCore)
    val keeper = keeper(app) { core }
    // Task 34: a debug build's seam may hold another HTTP path; a release build's never does.
    val http = HttpSeam.override?.invoke(app) ?: HttpAdapter()
    // Design 2026-11-24 §2.3: the nudge socket runs on the engine's thread, the one the core's commands reach it on.
    val nudges = NudgeLink(OkHttpNudgeSockets(), scheduler, AndroidClock::wallMs, report, toCore)
    val record = RecordFile(File(app.filesDir, "record"))
    val platform = AndroidPlatform(capture, http, record, pose, device, keeper, ::emit, power = { PowerState.mode(app) }, nudges = nudges, overlay = overlay)
    core = BridgeCore.shared { core(app, scheduler, platform) }
    core.start()
    // Review C7 M-9: the core runs from here, so a throw must not end this build half done; core.log, as
    // EngineHost.line drops lines until the build returns.
    try {
      ExitReader.previousLoss(app)?.let { core.log("warn", it.kind, it.fields.toMap()) }
    } catch (e: Exception) {
      core.log("warn", "watch-failed", mapOf("action" to "exit-read", "error" to e.javaClass.simpleName))
    }
    startWatchers(app, cameras, capture, device, report, toCore)
    return Parts(core, capture, keeper, record, overlay)
  }

  /** CD32, I2: the AppContext is read at request time, so a JS reload's new module is the one asked. */
  private fun keeper(app: Context, core: () -> BridgeCore) =
    PairingKeeper(
      app,
      Permissions { appContext.value },
      ::line,
      answered = { granted -> core().report(Input.PermissionsAnswered(granted)) },
      askFailed = { t -> core().askFailed(t) },
      language = { core().language() },
    )

  /**
   * After `core.start()`, so their first reports are posted to a running engine. Inside the first build,
   * so CameraWatch feeds the capture's own [CameraAvailability] before any open (C6 carry): the capture
   * opens only on the engine's word, which needs this build to have returned. The five live for the
   * process: the contended set and the network must be true before the first pairing.
   */
  private fun startWatchers(app: Context, cameras: CameraAvailability, capture: StreamerAdapter, device: DeviceSampler, report: (Input) -> Unit, toCore: (RecordEntry) -> Unit) {
    CameraWatch(app, cameras, report, toCore, capture::cameraMayBeFree).start()
    MicWatch(app, capture::audioSessionId, MicSilenceWatch(), report, toCore).start()
    NetworkWatch(app, report, toCore).start()
    TransitionWatch(app, report, toCore, capture::transitioned).start()
    device.start()
  }

  /**
   * Each call reads the core when it runs, after `build` has assigned it: nothing reaches the capture
   * until `core.start()` has run and an intent arrives.
   */
  private fun coreCalls(core: () -> BridgeCore) =
    CoreCalls(
      report = { core().report(it) },
      failure = { core().failure(it) },
      pairFailed = { request, t -> core().pairFailed(request, t) },
      cameraBusy = { request -> core().cameraBusy(request) },
      readiness = { frames, peak -> core().readiness(cameraFrames = frames, audioPeak = peak) },
      line = ::line,
      broadcastHeld = { core().broadcastHeld() },
      endSid = { core().endSid() },
      sidLine = { entry, sid -> core().endLine(entry, sid) },
    )

  /**
   * The phone's facts for the claim (G0-e): the app's version and the model, never a hardware id. D15:
   * the model is `Build.MODEL` alone; the beat trims it, caps it at 80 characters and sends a blank one
   * as null (`Beats.model`).
   */
  private fun core(app: Context, scheduler: HandlerScheduler, platform: AndroidPlatform) =
    BridgeCore(
      AndroidClock,
      scheduler,
      platform,
      AndroidStore(File(app.noBackupFilesDir, "capture")),
      appVersion(app),
      Build.MODEL.orEmpty(),
    )

  /**
   * The build's version and number, `1.0.0-656` (owner, 2026-10-26): the number is the commit count app.config.ts
   * builds it with, so a record or a beat names the build that wrote it. A plain word, under the beat's 40 characters.
   * minSdk 31 (CD34): the `Int` overload runs on every supported phone; the flags overload is API 33.
   */
  @Suppress("DEPRECATION")
  private fun appVersion(app: Context): String {
    val info = app.packageManager.getPackageInfo(app.packageName, 0)
    return "${info.versionName ?: "0.0.0"}-${info.longVersionCode}"
  }

  private fun emit(event: String, body: Map<String, Any?>) {
    listener.value?.invoke(event, body)
  }
}
