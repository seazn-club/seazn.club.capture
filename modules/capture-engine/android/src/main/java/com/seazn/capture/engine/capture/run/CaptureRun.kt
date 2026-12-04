package com.seazn.capture.engine.capture.run

import com.seazn.capture.engine.adapter.AttemptSignals
import com.seazn.capture.engine.adapter.CameraAvailability
import com.seazn.capture.engine.adapter.EncoderKeys
import com.seazn.capture.engine.adapter.KeyFrameCause
import com.seazn.capture.engine.adapter.KeyFrameSpacing
import com.seazn.capture.engine.adapter.KeyFrameState
import com.seazn.capture.engine.adapter.KeyFrames
import com.seazn.capture.engine.adapter.PermanentPlatformFailure
import com.seazn.capture.engine.adapter.StartEnd
import com.seazn.capture.engine.core.Antibanding
import com.seazn.capture.engine.core.BitrateMode
import com.seazn.capture.engine.core.CameraTouch
import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.ConnectFailure
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.PairRequest
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.SessionMachine
import com.seazn.capture.engine.core.Side
import com.seazn.capture.engine.core.SpeechProcessing
import com.seazn.capture.engine.core.SpeechState
import com.seazn.capture.engine.core.Stabilisation
import com.seazn.capture.engine.core.Stabiliser
import com.seazn.capture.engine.core.Transition
import com.seazn.capture.engine.core.Tuning
import java.io.IOException
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The capture's rules (Task 36, CD37, CD42), apart from StreamPack so core's tests run them: which call
 * comes when, which attempt the endpoint holds, and what is reported. [CaptureParts] makes the calls.
 * Everything runs on [CaptureSerial]'s one consumer, so `open`, `close` and `execute` return at once.
 *
 * One streamer at a time (N2), and one endpoint, held for one attempt. `Disconnect(n)` closes attempt
 * n's endpoint only while the streamer holds it (C6, CRITICAL): the machine also answers a late open of
 * an attempt it gave up on with `Disconnect(n)`, by which time a newer attempt may be on air.
 */
class CaptureRun(
  private val parts: CaptureParts,
  private val signals: AttemptSignals,
  private val cameras: CameraAvailability,
  private val calls: CoreCalls,
  private val side: () -> Side,
  private val scope: CoroutineScope,
  /** N45 I1: the monotonic clock in ms, which spaces the probe's record lines; the test's virtual clock in core's tests. */
  private val monoMs: () -> Long = { System.nanoTime() / 1_000_000 },
  /** S9 (N50): where a start runs; the scope's own dispatcher. Core's tests hand it a real thread to block. */
  private val startContext: CoroutineContext = EmptyCoroutineContext,
) {
  private val serial = CaptureSerial(scope, calls.failure)

  /** The pairing the capture serves. Null while closed (ledger advisory): a later reopen serves no ended pairing. */
  @Volatile
  var request: PairRequest? = null
    private set

  /** The rotation the held streamer encodes at (CD42); null while none is held. */
  private var rotation: Int? = null

  /** The attempt whose endpoint the streamer holds, if any: the only one a `Disconnect` may close. */
  @Volatile private var attempt: Int? = null

  /**
   * Every attempt up to this one had its stop asked for, so its endpoint's close is no drop. A mark that
   * only grows, never reset by the next connect: a drop watch can be past its endpoint's close on another
   * thread when that attempt is stopped, and read the mark only after a newer attempt began. Attempt ids
   * start at 1 and only grow (Task 19).
   */
  @Volatile private var stoppedThrough = 0

  private var micNoted = false

  /** S9 (N50): releases so far; an abandoned start's late close acts only within the opening it was made in. */
  private var releases = 0
  private var closeWatch: Job? = null

  /** I-2: the opening's watch of StreamPack's camera opens, and of its losses (F-S4-1), from the build to the release. */
  private var openWatch: Job? = null

  /** Re-review 3 m2: the spacing after a loss rebuild ([rebuildLost]), and whether a loss inside it is owed one. */
  private var lossSpacing: Job? = null
  private var lossOwed = false

  /** Re-review 4 cap: loss rebuilds since an open was last seen, and whether they stopped at [MAX_LOSS_REBUILDS]. */
  private var lossRebuilds = 0
  private var lossGaveUp = false

  /** N45 I1: the take's probe ([probeWhileSlated]), from the slate's rise to its fall. */
  private var probing: Job? = null

  /** N45 I1: a word that the camera may be free now ([mayBeFree]): the next probe goes at once. */
  private val nudges = Channel<Unit>(Channel.CONFLATED)

  /** Re-review 2 (R2-M1 ruling): the app's return to the foreground ([foreground]): the next probe goes at once, backed off too. */
  private val returns = Channel<Unit>(Channel.CONFLATED)

  /** Re-review 2 (R2-M2 ruling): Stops and unpairs asked ([abandonProbe]); a probe queued before the last of them is never made. */
  private val abandons = AtomicInteger()

  /** Re-review 2 (R2-M2 ruling): the probe the queue is making now, which [abandonProbe] cancels. */
  @Volatile private var probeInFlight: Job? = null

  /** N45 I1: refused probes since the last that opened, and when the last line of them was written. */
  private var probeFails = 0
  private var probeLineAt: Long? = null

  /**
   * N45 I1, review M1: when a probe last told a take over, and how many takes came back within [RETAKE_MS] of one. The
   * count is written on the queue and read by the probing ([awaitTurn]).
   */
  private var probeReleasedAt: Long? = null
  @Volatile private var quickRetakes = 0

  /** Spec 2026-11-24-camera-stabilisation §4: the camera and OIS state the last `stabilisation` line said, in this opening. */
  private var stabilisedLine: Pair<String, Stabiliser>? = null

  /**
   * Spec 2026-11-24-capture-tuning §3: the pairing's latest capture choices, from its last [Command.Tune], kept while
   * closed too, so every build reads them: the camera-stabilisation spec's trap (§6) was a choice that reached no open.
   */
  private var tuning = Tuning.DEFAULT

  /**
   * Spec §3.1: the speech processing the last `speech-processing` line said, in this opening; null when unknown. An
   * opening starts OFF, the microphone as built (no effects), so match sound on, the default, writes no line.
   */
  private var speechLine: SpeechState? = SpeechState.OFF

  /** Spec §3.1: whether a speech call has answered in this opening; until one has, the connect asks again. */
  private var speechSet = false

  /** Spec §3.3: the camera and antibanding the last `antibanding` line said, in this opening. */
  private var bandedLine: Pair<String, Antibanding>? = null

  /** Spec 2026-11-25-zoom-and-metering: the pinch zoom and the place tapped, carried out only on an accepted open. */
  private val framing = CameraFraming(parts, calls.line, calls.broadcastHeld)

  /** Spec §3: pinches waiting for the queue, taken as one. */
  private val pinches = PinchBuffer()
  private val drags = DragBuffer()

  /** N76: the edge keyframes' spacing, on the queue. */
  private val edgeSpacing = KeyFrameSpacing()

  fun open(asked: PairRequest) = serial.submit { opened(asked) }

  /** Re-review 2 (R2-M2 ruling): the unpair never waits behind a probe ([abandonProbe]). */
  fun close() {
    serial.submit { closed() }
    abandonProbe()
  }

  /**
   * Re-review 2 (R2-M2 ruling): nor does Stop, or an end. Anything else waits for a probe's answer, a reconnect's Connect
   * included, so a probe never runs beside a reopen or a build of ours. Queued before the probe is abandoned, so a probe
   * queued after it waits behind it, and one queued before it is never made or ends ([probeUnlessAbandoned]).
   */
  fun execute(command: Command) {
    serial.submit { run(command) }
    if (command == Command.StopBroadcast || command is Command.End) abandonProbe()
  }

  /**
   * Re-review 4 cap: the app came back to the foreground, which re-arms the camera's loss rebuilds ([rearm]). N45 I1:
   * and the camera may be free: the operator's return is the likeliest moment its holder let it go. Re-review 2 (R2-M1
   * ruling): the operator is there, so a take's next probe goes at once even when backed off ([awaitTurn]): one per
   * return, never a loop.
   */
  fun foreground() {
    serial.submit { rearm() }
    returns.trySend(Unit)
  }

  /**
   * N76: a lock, a wake or a focus change (the core's [Transition], heard by the glue as it tells the machine), any thread.
   * On air, a keyframe is asked: at once for a lost focus or a screen going off, [KeyFrames.RESUME_AFTER_MS] later for a
   * return, when the attempt is still held then ([edgeKeyFrame]).
   */
  fun transitioned(transition: Transition) {
    for ((cause, afterMs) in KeyFrames.asks(transition)) {
      if (afterMs == 0L) {
        serial.submit { edgeKeyFrame(cause) }
        continue
      }
      scope.launch {
        delay(afterMs)
        serial.submit { edgeKeyFrame(cause) }
      }
    }
  }

  /**
   * N45 I1: a word that our camera may be free now (Camera2's available for a camera, its access priorities' change):
   * while a take holds the slate up, the next probe goes at once. Any thread; nothing otherwise.
   */
  fun mayBeFree() {
    nudges.trySend(Unit)
  }

  /**
   * Spec 2026-11-25-zoom-and-metering: a gesture on the preview, from the main thread; returns at once. Pinches that
   * come faster than the queue takes them are one, by their product ([PinchBuffer]).
   */
  fun touch(touch: CameraTouch) {
    if (touch is CameraTouch.Drag) {
      if (drags.offer(touch.dx, touch.dy)) serial.submit { drags.take().let { framing.touch(CameraTouch.Drag(it.first, it.second), frameDegrees()) } }
      return
    }
    if (touch !is CameraTouch.Pinch) return serial.submit { framing.touch(touch, frameDegrees()) }
    if (pinches.offer(touch.scale)) serial.submit { framing.touch(CameraTouch.Pinch(pinches.take()), frameDegrees()) }
  }

  /** The picture's turn, as the held streamer encodes it (CD42), or as the side held would build it. */
  private fun frameDegrees(): Int = (rotation ?: EncoderKeys.surfaceRotation(side())) * 90

  /** N2: never two streamers. One already held serves the new pairing, which its failures now name. */
  private suspend fun opened(asked: PairRequest) {
    request = asked
    rearm() // re-review 4 cap: a re-pair re-arms
    framing.paired(asked, frameDegrees()) // spec 2026-11-25: a new pairing starts at 1x
    if (parts.held) return
    build(asked, EncoderKeys.surfaceRotation(side()))
  }

  /**
   * Spec 2026-11-24-capture-tuning §3.2: an encoder that lists CBR and then refuses to configure with it would fail
   * every pair while the choice stays saved, so a build asked for CBR whose encoder failed is built once more with VBR,
   * and says `unsupported`. Only an encoder failure on a CBR build is retried; anything else fails as before.
   */
  private suspend fun build(asked: PairRequest, wanted: Int, with: Tuning = tuning) {
    when (val built = parts.build(wanted, with)) {
      is Built.Ready -> {
        rotation = wanted
        micNoted = false
        val mode = if (with.constantBitrate == tuning.constantBitrate) built.mode else BitrateMode.UNSUPPORTED
        // Spec §3.2: a line only when the operator asked for constant bitrate (cbr or unsupported).
        if (mode != BitrateMode.VBR) calls.line(mode.entry())
        speak()
        watchOpens(built.cameraId)
      }
      is Built.Failed ->
        if (built.encoder && with.constantBitrate) build(asked, wanted, with.copy(constantBitrate = false)) else failed(asked, built)
    }
  }

  /**
   * Review C7 I-2: StreamPack (3.2.0 and 3.2.1) opens the camera lazily, at the first preview or the start,
   * so the build holds nothing yet: a take heard before it stands, and the opening tells it. The camera is
   * ours, and the take told over, once StreamPack reports its source open. The watch starts after
   * [CameraAvailability.opening]: the sources' flows keep their state, so an open that came first is seen.
   * Every build follows a release, or none, so no watch is running here; [closed] ends this one. F-S4-1: the
   * same watch hears StreamPack's word that the camera was lost, and hands it to the queue ([lostByDevice]); N45:
   * and its word that an open of it failed busy ([busyByDevice]).
   */
  private fun watchOpens(camera: String) {
    cameras.opening(camera)
    cameras.sessionStarted()?.let(calls.report)
    openWatch =
      scope.launch {
        launch {
          parts.cameraOpens().collect { id ->
            // Spec 2026-11-24 §5: read as the report is heard, as [CameraAvailability.opened] reads it.
            val accepted = !cameras.falseOpen(id)
            cameras.opened(id)?.let(calls.report)
            serial.submit {
              openSeen()
              // Every camera source opened, a switch's, a reopen's and the slate's fall included; never a busy open's
              // false report, as a setting against a device not open opens it outside the take and the probe.
              if (accepted) {
                stabilise(id)
                antiband(id)
                framing.opened(id, frameDegrees())
              }
            }
          }
        }
        // N45 I2: the busy word is marked as it is heard, before its take is queued: StreamPack's report of the same
        // failed open, if it makes one, comes on the opens' flow, and is no open once marked. Review R1-I2: on air only.
        // Re-review R2-M3, javap (3.2.1): the preview and the stream alike report the source open once
        // `CameraController.addTarget` returns, and it swallows a failure of its session, not of the device's own open,
        // so which busy failures report an open is device-only. On air such a report told the take over and the machine
        // reopened into the hold (review probe A). Off air nothing reconnects, and a false open costs at most a start
        // that meets busy, which is probed (R2-I1); marked off air, the preview's own restart could never tell an
        // error-2 take over once the holder let go, and Go live stayed off (re-review probe G).
        launch {
          parts.busyOpens().collect { id ->
            cameras.busyHeard(id) // spec 2026-11-24 §4: the stabilise gate's, on air or off
            if (attempt != null) cameras.busyOpen(id)
            serial.submit {
              framing.unopened(id) // spec 2026-11-25: an open that met another app's hold is no open
              busyByDevice(id)
            }
          }
        }
        parts.cameraLosses().collect { id -> serial.submit { lostByDevice(id) } }
      }
  }

  /**
   * Device session 4, F-S4-1: StreamPack lost our camera (Camera2 disconnected it, or put it in a device error). It
   * reads not ready ([CameraAvailability.lost]), so the Armed gate holds the go-live, and, with nothing on air, it is
   * built afresh. Another camera's loss, or one after the release, is nothing.
   *
   * N45 (device check 2026-11-17): with an attempt held it is another app's take. An app that opens OUR camera evicts
   * us, and Camera2 says so only as this disconnect, so the availability watch never told it; the machine kept the
   * camera ours and its stall watchdog reconnected the uplink every few seconds, which no reconnect could cure. Told
   * as a take, the machine puts the slate up in the camera's place and holds the watchdog (F-P5-10, decision 7), and
   * the holder's release reopens it. Never a rebuild: the capture never cuts a broadcast on its own guess. A camera
   * service that restarts reads the same, and its cameras' return is the release.
   */
  private suspend fun lostByDevice(camera: String) {
    framing.unopened(camera) // spec 2026-11-25: a lost camera's device is closed; a setter would open it
    if (!cameras.lost(camera)) return
    calls.line(RecordEntry("camera-lost", listOf("from" to "device", "attempt" to attempt)))
    if (attempt == null) return rebuildLost()
    tellTaken(camera)
  }

  /**
   * N45: StreamPack's open of our camera failed busy while an attempt is held: a start's or a reopen's, which 3.2.1
   * logs and carries on from ("Error to add target stream"), so nothing else says so. Another app holds it: a take,
   * as [lostByDevice]'s. The device check's reconnects each met it (15:19:40 and 15:19:46Z), and a reopen told by our
   * own eviction's "available" can meet it too. With nothing on air it is the open's own failure, which the build,
   * the preview and the start read where it fails (I4, I-2), so nothing is done here.
   */
  private fun busyByDevice(camera: String) {
    if (attempt == null || !cameras.lost(camera)) return
    calls.line(RecordEntry("camera-lost", listOf("from" to "busy", "attempt" to attempt)))
    tellTaken(camera)
  }

  /**
   * N45: the take told once. Review M1: one that comes back within [RETAKE_MS] of a probe telling the last one over is
   * a camera that fails as it opens, not a holder; after [QUICK_RETAKES] such, the probe waits [PROBE_SLOW_MS].
   */
  private fun tellTaken(camera: String) {
    val told = cameras.taken(camera) ?: return
    val released = probeReleasedAt
    quickRetakes = if (released != null && monoMs() - released < RETAKE_MS) quickRetakes + 1 else 0
    probeReleasedAt = null
    calls.report(told)
  }

  /**
   * N45 I1 (review, probe B): a take's only release was an available for the camera the other app held, which may never
   * come: a holder on an id hidden from our watch (the device check's error 2), or ours made available once, by our
   * own eviction. So while the slate is up the capture asks Camera2 itself whether our camera opens
   * ([CaptureParts.probeCamera]): every [PROBE_EVERY_MS], and at once on a word that it may be free ([mayBeFree],
   * [foreground]). A probe that opens it tells the take over and the machine reopens it; a refused one keeps the slate.
   * Never the transport: nothing here rebuilds, reconnects or stops. It ends itself once no take is told or there is
   * nothing to probe (StreamPack holds a camera source again, or nothing is held), so a release needs no cancel; Stop
   * and unpair end it at once ([probeUnlessAbandoned]).
   */
  private fun probeWhileSlated() {
    probeFails = 0
    probeLineAt = null
    heard() // review R1-I1: a word from before this slate is no news of its take; re-review 2: nor is a return
    probing =
      scope.launch {
        do {
          delay(PROBE_GAP_MS)
          awaitTurn()
          heard() // re-review 2: the probe answers every word heard before it, a return and Camera2's alike
          val asked = abandons.get()
          val going = CompletableDeferred<Boolean>()
          serial.submit {
            var more = false
            try {
              more = probeUnlessAbandoned(asked)
            } finally {
              going.complete(more)
            }
          }
        } while (going.await())
      }
  }

  /**
   * The next probe's turn: [PROBE_EVERY_MS] after the last, or at once on a word that the camera may be free. Review
   * R1-I1: backed off, it is [PROBE_SLOW_MS], a floor no word of Camera2's shortens: Camera2 announces our camera
   * available at every close of it, each loss's and each probe's, and those words brought a camera that fails at every
   * open back about once a second. Re-review 2 (R2-M1 ruling): the app's return goes through the floor, since the
   * operator is there; the floor holds again after its probe.
   */
  private suspend fun awaitTurn() {
    val slow = backedOff()
    withTimeoutOrNull((if (slow) PROBE_SLOW_MS else PROBE_EVERY_MS) - PROBE_GAP_MS) {
      select<Unit> {
        returns.onReceive {}
        if (!slow) nudges.onReceive {}
      }
    }
  }

  /** The words heard so far, taken: the next probe answers them. */
  private fun heard() {
    nudges.tryReceive()
    returns.tryReceive()
  }

  private fun backedOff(): Boolean = quickRetakes >= QUICK_RETAKES

  /**
   * Re-review 2 (R2-M2 ruling): one probe ([probeTake]) on the queue, which Stop and unpair abandon ([abandonProbe]): one
   * asked since this probe was queued means it is never made, and one asked while it waits for Camera2's answer ends the
   * wait, so neither waits behind it (up to [Probe.BOUND_MS] and then [Probe.SETTLE_MS]). Camera2 cannot cancel an open
   * it was asked for: `CameraProbe`'s callbacks close it as it lands. False when abandoned, which ends the probing.
   */
  private suspend fun probeUnlessAbandoned(asked: Int): Boolean =
    coroutineScope {
      val probe = async(start = CoroutineStart.LAZY) { probeTake() }
      probeInFlight = probe
      try {
        if (abandons.get() != asked) probe.cancel()
        probe.await()
      } catch (e: CancellationException) {
        false // abandoned; the queue's own end still ends it, since a cancelled scope throws as it closes
      }
    }

  /** Re-review 2 (R2-M2 ruling): any thread. Set before the probe in flight is read, so a probe starting now sees one or the other. */
  private fun abandonProbe() {
    abandons.incrementAndGet()
    probeInFlight?.cancel()
  }

  /** The slate's: each slate starts its probing afresh, never on the last one's count and 30 s (see [slate]). */
  private fun stopProbing() {
    probing?.cancel()
    probing = null
  }

  /** N45 I1: one probe, on the queue, so never beside a reopen or a build of ours. False ends the probing. */
  private suspend fun probeTake(): Boolean {
    if (!cameras.oursTaken()) return false
    val found =
      try {
        parts.probeCamera() ?: return false
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        Probe.Refused(e.javaClass.simpleName) // a probe's throw is a refusal, never the session's failure
      }
    return when (found) {
      is Probe.Refused -> refused(found.error)
      is Probe.Opened -> opened(found.cameraId)
    }
  }

  /** N45 I1: a refused probe keeps the slate. One line at the first, then one each [PROBE_LINE_MS], with the count. */
  private fun refused(error: String): Boolean {
    probeFails += 1
    val now = monoMs()
    if (probeLineAt?.let { now - it < PROBE_LINE_MS } != true) {
      probeLineAt = now
      calls.line(RecordEntry("camera-probe", listOf("ok" to false, "error" to error, "failures" to probeFails)))
    }
    return true
  }

  /** N45 I1: the probe opened our camera: the take is told over, and the machine reopens it under the slate. */
  private fun opened(camera: String): Boolean {
    calls.line(RecordEntry("camera-probe", listOf("ok" to true, "failures" to probeFails)))
    cameras.probed(camera)?.let { released ->
      probeReleasedAt = monoMs()
      calls.report(released)
    }
    return false
  }

  /**
   * Re-review 3 m2: a camera that fails as it opens is lost again as soon as its rebuild opens it, so loss rebuilds
   * are spaced by the machine's own retry rhythm ([SessionMachine.RETRY_MS], which retries a start forever before
   * live): the first at once, and a loss inside the spacing is owed, however many come, and built when it ends if
   * the camera still reads lost and nothing is on air. Spaced, not stopped: a camera service that restarts comes
   * back, where waiting for an open that never comes would leave it not ready with nothing to retry it.
   */
  private suspend fun rebuildLost() {
    if (lossSpacing?.isActive == true) {
      lossOwed = true
      return
    }
    if (lossRebuilds >= MAX_LOSS_REBUILDS) return giveUp()
    lossRebuilds += 1
    rebuild("camera")
    lossSpacing =
      scope.launch {
        delay(SessionMachine.RETRY_MS)
        serial.submit {
          // Re-review 4: this block can run while its own job is still active (a dispatcher that resumes at
          // once), and read that as "inside the spacing", owing the rebuild to itself. The spacing is over here.
          lossSpacing = null
          if (lossOwed) {
            lossOwed = false
            if (attempt == null && !cameras.ready(camera = true)) rebuildLost()
          }
        }
      }
  }

  /**
   * Re-review 4 cap: [MAX_LOSS_REBUILDS] loss rebuilds with no open seen between them stop. The camera stays not
   * ready (the chip says so; no new copy), and one line says so, once, until [rearm].
   */
  private fun giveUp() {
    if (lossGaveUp) return
    lossGaveUp = true
    calls.line(RecordEntry("camera-gave-up", listOf("rebuilds" to lossRebuilds)))
  }

  /** Re-review 4 cap: an open StreamPack reported proves the camera opens; the count of loss rebuilds starts again. */
  private fun openSeen() {
    lossRebuilds = 0
    lossGaveUp = false
  }

  /**
   * Re-review 4 cap: the next foreground or a re-pair re-arms the loss rebuilds. A camera given up on, still lost
   * with nothing on air, is built at once, and the count starts again; otherwise only the count does.
   */
  private suspend fun rearm() {
    val stuck = lossGaveUp
    openSeen()
    if (stuck && attempt == null && !cameras.ready(camera = true)) rebuildLost()
  }

  /**
   * F-S4-1: the camera built afresh, at the rotation held (CD42), a real open: StreamPack 3.2.1's
   * `VideoInput.setSource` skips a camera source of the same id (its sources), so a reopen of the same camera
   * opens nothing, and only a new build opens it again. The release closes the attempt held, as a stop asked for.
   * [action] names why: `camera` for a loss, `reopen` for a release with nothing on air ([reopen]).
   */
  private suspend fun rebuild(action: String, gateMs: Long? = null) {
    val asked = request ?: return
    val wanted = rotation ?: EncoderKeys.surfaceRotation(side())
    // Review minor 5: a rebuild after a gated stop says how long its encoder gate took to confirm.
    calls.line(RecordEntry("capture-rebuilt", listOf("action" to action) + listOfNotNull(gateMs?.let { "ms" to it })))
    closed()
    request = asked
    build(asked, wanted)
  }

  /**
   * P11, P12, I4: reported against [asked], never thrown. Another app holding the camera is no failure:
   * Camera2's reason says so, or, since StreamPack (3.2.0 and 3.2.1) keeps no code from `onError`, the device's own
   * availability does (C6); the pairing waits for the release. The camera's own failure passes as it
   * is, so only `Failures.permanent` makes it permanent; the encoder's configuration failure is (CD11).
   */
  private fun failed(asked: PairRequest, built: Built.Failed) {
    when {
      CameraAvailability.busy(built.reason) || cameras.contended(built.cameraId) -> {
        cameras.waiting(built.cameraId)
        calls.cameraBusy(asked)
      }
      built.encoder -> calls.pairFailed(asked, PermanentPlatformFailure("encoder: ${built.error.javaClass.simpleName}", built.error))
      else -> calls.pairFailed(asked, built.error)
    }
  }

  private suspend fun closed() {
    releases += 1
    request = null
    attempt?.let(::asked)
    closeWatch?.cancel() // cleanup: the mark, not the cancel, decides the drop
    closeWatch = null
    openWatch?.cancel()
    openWatch = null
    attempt = null
    rotation = null
    stabilisedLine = null
    speechLine = SpeechState.OFF
    speechSet = false
    bandedLine = null
    framing.closed()
    parts.release()
  }

  /**
   * Spec 2026-11-24-camera-stabilisation §3: camera [camera], just reported open, gets OIS wherever it has it (owner,
   * 2026-11-24: "OIS only"). One line when the camera or its state differs from the last said in this opening. A setter
   * that throws writes one `capture-call-failed` line and is never the session's failure: the picture goes on
   * unstabilised rather than the broadcast ending, and the next open says its state again.
   */
  private suspend fun stabilise(camera: String) {
    try {
      val available = parts.opticalStabiliser(camera) ?: return
      val state = Stabilisation.optical(available)
      if (state == Stabiliser.ON) parts.stabilise(camera)
      if (stabilisedLine == camera to state) return
      stabilisedLine = camera to state
      calls.line(Stabilisation.entry(state))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      stabilisedLine = null
      calls.line(RecordEntry("capture-call-failed", listOf("action" to "stabilisation", "error" to e.javaClass.simpleName)))
    }
  }

  /**
   * Spec 2026-11-24-capture-tuning §3.3: camera [camera], just reported open, gets antibanding AUTO where it lists it,
   * at the same gate as OIS (never a busy open's false report). One line when the camera or the state read differs from
   * the last said in this opening; a throw is one `capture-call-failed` line, never the session's failure.
   */
  private suspend fun antiband(camera: String) {
    try {
      val state = parts.antibanding(camera) ?: return
      if (bandedLine == camera to state) return
      bandedLine = camera to state
      calls.line(state.entry())
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      bandedLine = null
      calls.line(RecordEntry("capture-call-failed", listOf("action" to "antibanding", "error" to e.javaClass.simpleName)))
    }
  }

  /**
   * Spec §3: the pairing's choices, held or not. Match sound reaches a held microphone at once, on air included (owner,
   * 2026-11-24), with no stop or start. Constant bitrate is the encoder's, set only at a build: over a held capture
   * with nothing on air it rebuilds it, and under an attempt it waits for the next build (the machine ignores it while
   * a broadcast is held, so only a re-pair's could come then). The held rebuild is near-unreachable in practice: the
   * capture is held only while the viewfinder shows (`BridgeCore.noticeCapture`), and both Settings screens cover it,
   * so a change made there usually reaches the next build instead. It stays for a re-pair's Tune over a held capture.
   */
  private suspend fun tune(next: Tuning) {
    val before = tuning
    tuning = next
    if (!parts.held) return
    if (before.matchSound != next.matchSound) speak()
    if (before.constantBitrate != next.constantBitrate && attempt == null) rebuild("tuning")
  }

  /**
   * Spec §3.1: speech processing as [tuning] wants it on the held microphone. One line when the state differs from the
   * last said in this opening, which starts OFF. Null from the parts (the recording's session not known yet) says nothing, and the
   * connect asks again ([connect]). A throw is one `capture-call-failed` line and leaves the state unknown.
   */
  private suspend fun speak() {
    try {
      val state = parts.speech(SpeechProcessing.wanted(tuning)) ?: return
      speechSet = true
      if (state == speechLine) return
      speechLine = state
      calls.line(SpeechProcessing.entry(state))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      speechLine = null
      speechSet = false
      calls.line(RecordEntry("capture-call-failed", listOf("action" to "speech-processing", "error" to e.javaClass.simpleName)))
    }
  }

  private suspend fun run(command: Command) {
    if (command is Command.Tune) return tune(command.tuning)
    if (!parts.held) return unheld(command)
    when (command) {
      is Command.Orient -> orient(command.side)
      is Command.Connect -> connect(command)
      is Command.Disconnect -> disconnect(command.attemptId)
      is Command.Rebuild -> reconnect(command.previousAttemptId, command.next, command.whole)
      is Command.StartNewSession -> reconnect(command.previousAttemptId, command.next)
      is Command.SetBitrate -> parts.bitrate(command.bps)
      is Command.SetMaxBw -> parts.maxBw(command.attemptId, command.bytesPerSecond)
      Command.SwitchCamera -> {
        framing.unopened() // spec 2026-11-25: the other camera, opened afresh
        parts.switchCamera()
      }
      Command.ReopenCamera -> reopen()
      is Command.Slate -> slate(command.on)
      Command.StopBroadcast -> stopBroadcast()
      is Command.End -> stopBroadcast(ending = true)
      else -> Unit // HTTP, the store, permissions, the service and record lines are BridgeCore's or the keeper's
    }
  }

  /**
   * Nothing open: nothing to carry out, except the reopen a busy camera's release asked for (I4, [reopen]). A
   * connect, a Rebuild's or a new session's next one too, is answered at once with a line (C6 m-3): the
   * machine would otherwise wait out its connect timeout on an attempt nothing can open, with no word why.
   */
  private suspend fun unheld(command: Command) {
    when (command) {
      is Command.Connect -> nothingHeld(command)
      is Command.Rebuild -> nothingHeld(command.next)
      is Command.StartNewSession -> nothingHeld(command.next)
      Command.ReopenCamera -> reopen()
      else -> Unit
    }
  }

  /**
   * The camera opened again for real once its holder let it go. Nothing held: the busy build's release (I4) builds
   * the pairing's request. An attempt held: the slate is up (I2, it goes up only while sending), and the swap back
   * to our camera is a real open, since the slate is no camera source. Otherwise (device fix round, item (c)) no
   * slate is up and the source held is our camera, which StreamPack 3.2.1's `VideoInput.setSource` skips as the
   * same source (`CameraSourceFactory.isSourceEquals`, javap): a swap opens nothing, so the camera is built afresh.
   * The reopen is claimed only once something holds it; a build that finds it taken again is the busy build's.
   */
  private suspend fun reopen() {
    val asked = request ?: return calls.report(Input.CameraReopened(false))
    when {
      !parts.held -> build(asked, EncoderKeys.surfaceRotation(side()))
      attempt != null -> return calls.report(Input.CameraReopened(parts.reopenCamera()))
      else -> rebuild("reopen")
    }
    if (parts.held) calls.report(Input.CameraReopened(true))
  }

  /**
   * N45 I1: the slate, and the probe of the take it stands for while it is up. Each slate ends the last one's
   * probing, which may still wait for its next step (a take told over by an available or an open seen), so the
   * next take's first refusal is written with its own count.
   */
  private suspend fun slate(on: Boolean) {
    framing.unopened() // spec 2026-11-25: the slate is no camera, and its fall asks a new open
    parts.slate(on)
    stopProbing()
    if (on) probeWhileSlated()
  }

  private fun nothingHeld(connect: Command.Connect) {
    calls.line(RecordEntry("capture-unheld", listOf("action" to "connect", "attempt" to connect.attemptId)))
    calls.report(Input.ConnectFailed(connect.attemptId, ConnectFailure.UNHELD, "no capture held")) // C6 I-3: never counted, never an ask
  }

  /** CD42: the build's rotation is the broadcast's; another side rebuilds before the connect, never setTargetRotation. */
  private suspend fun orient(turned: Side) {
    val wanted = EncoderKeys.surfaceRotation(turned)
    val asked = request ?: return
    if (wanted == rotation) return
    calls.line(RecordEntry("capture-rebuilt", listOf("action" to "orient")))
    closed()
    request = asked
    build(asked, wanted)
  }

  /**
   * One endpoint: a connect replaces whatever attempt it still holds, as a stop asked for. The start is
   * bounded by [START_BOUND_MS] (C6 I-1): every later command waits behind it on the one queue, so a hung
   * start would hold an unpair's release, and the camera, for as long as it hung.
   *
   * S9 (N50): the start runs as a job of its own, never the queue's child, and the bound stops the wait for
   * it, not only the start. A cancel ends komuxer's connect, but not Ktor's lookup of the ingest host inside
   * it, a blocking call on StreamPack's IO thread; a start awaited as a child (`withContext`) would hold the
   * queue until that call returned, however long, the bound notwithstanding.
   */
  private suspend fun connect(command: Command.Connect) {
    val id = command.attemptId
    attempt?.let { if (it != id) stopHeld(it) }
    if (!parts.held) return nothingHeld(command) // review minor 4: a stuck stop's rebuild that built nothing
    parts.beforeConnect(id, command.startBitrateBps)
    attempt = id
    signals.starting(id) // M-3: a drop while the start is in flight waits for its end
    val start = scope.async(startContext) { parts.start(command) }
    val started =
      try {
        withTimeoutOrNull(START_BOUND_MS) { start.await() }
      } catch (e: CancellationException) {
        signals.startEnded(id, StartEnd.RETURNED)?.let(calls.report)
        throw e
      } catch (e: Exception) {
        calls.line(startFailed(id, e))
        val busy = parts.busyCamera(e)
        val lost = if (busy == null) parts.cameraFailed(e) else null
        signals.startEnded(id, if (busy != null || lost != null) StartEnd.CAMERA else StartEnd.FAILED)?.let(calls.report)
        if (busy != null) return busyAtStart(id, busy, e)
        if (lost != null) return cameraAtStart(id, lost, e)
        signals.connectFailed(id, e)?.let(calls.report)
        return
      }
    signals.startEnded(id, if (started == null) StartEnd.FAILED else StartEnd.RETURNED)?.let(calls.report)
    if (started == null) return timedOut(id, start)
    if (!started) return calls.report(Input.ConnectFailed(id, ConnectFailure.OTHER, "srt url does not parse"))
    signals.connected(id)?.let(calls.report)
    framing.airing() // spec 2026-11-25: the zoom in use, once a broadcast
    noteMicSession()
    if (!speechSet) speak() // spec §3.1: a recording whose session the build could not read is set now
    watchClose(id)
  }

  /**
   * F-S4-1: which call failed a start, by class only (CD30): the throwable's class, where the first throw of its cause
   * chain was made (`Type.method`, the type's simple name without its inner parts; F-S7-1, the first frame outside the
   * Java and Kotlin runtimes, whose bounds checks name no caller), and that throw's class when one of another class
   * wraps it. Never a message: a vendor's can quote the SRT URL. StreamPack logs nothing on that path,
   * so this line is what names it (device session 4 could not).
   */
  private fun startFailed(id: Int, failure: Throwable): RecordEntry {
    val root = generateSequence(failure) { it.cause }.take(MAX_CAUSES).last()
    val fields = mutableListOf<Pair<String, Any?>>("attempt" to id, "error" to failure.javaClass.simpleName, "site" to site(root))
    // Coroutines' stack-trace recovery may hand the run a copy that wraps the throw: the same class is no second name.
    if (root.javaClass != failure.javaClass) fields += "rootError" to root.javaClass.simpleName
    return RecordEntry("capture-start-failed", fields)
  }

  /**
   * Where [thrown] was made, as `Type.method`: names only, each cut at its first `$` so a lambda's stays a plain word.
   * The first frame outside [RUNTIME]; a stack of runtime frames alone keeps its first.
   */
  private fun site(thrown: Throwable): String? =
    (thrown.stackTrace.firstOrNull { frame -> RUNTIME.none(frame.className::startsWith) } ?: thrown.stackTrace.firstOrNull())?.let { frame ->
      val type = frame.className.substringAfterLast('.').substringBefore('$')
      "$type.${frame.methodName.substringBefore('$')}".take(SITE_MAX)
    }

  /**
   * C6 I-1: the start did not end within its bound, a TIMEOUT (the text is what `SrtOptions.failure`
   * reads). The cancelled start may have left the endpoint half open: it is closed as a stop asked for.
   *
   * S9 (N50): a start that ends within [ABANDON_MS] of its cancel is closed now, as before. One that does not
   * holds a thread no cancel reaches, and StreamPack's endpoint `Mutex`: it is abandoned and the queue goes on.
   * That frees a Stop, which needs no endpoint close. It does not free an unpair: the release closes the
   * endpoint, and that close waits on the same `Mutex`, so the queue, and everything behind the unpair, waits
   * until the abandoned call returns. The next RTMPS attempt is not held by the queue, but its own open waits on
   * the `Mutex`, within its own bound. The abandoned start's endpoint is closed once it ends, only while no newer
   * attempt holds the endpoint (C6 CRITICAL) and within the same opening: after a release, or a re-pair's new
   * build, its late end touches nothing.
   */
  private suspend fun timedOut(id: Int, start: Job) {
    signals.connectFailed(id, TimeoutException("start timed out after $START_BOUND_MS ms"))?.let(calls.report)
    start.cancel()
    if (withTimeoutOrNull(ABANDON_MS) { start.join() } != null) {
      stopHeld(id)
      return
    }
    letGo(id)
    val opening = releases
    start.invokeOnCompletion { serial.submit { if (attempt == null && releases == opening) stopParts() } }
  }

  /**
   * C7 carry: another app holds our camera, found at the start (StreamPack 3.2.1, as 3.2.0, opens it lazily). It
   * reads as a busy build does (I4): the camera is taken and its release is waited for, never an end.
   * The attempt is UNHELD (C6 I-3), never counted towards the fallback and never an ask, even when its
   * endpoint's drop came first, while the start was in flight (review C7 M-3); the signals still end it,
   * so a late drop of it is no second report (R3).
   */
  private fun busyAtStart(id: Int, camera: String, failure: Exception) {
    cameras.busyAtStart(camera)
    request?.let(calls.cameraBusy)
    if (signals.connectFailed(id, failure) != null) calls.report(Input.ConnectFailed(id, ConnectFailure.UNHELD, "camera busy"))
  }

  /**
   * Device session 4, F-S4-1: the camera failed the start ([CaptureParts.cameraFailed]). The attempt is CAMERA,
   * never counted towards the fallback, which could not help, and never an ask, even when its endpoint's drop came
   * first, while the start was in flight (the cleanup's close, review C7 M-3); the signals still end it (R3). The
   * camera reads not ready, and is built afresh, so the next attempt has a camera that can stream.
   */
  private suspend fun cameraAtStart(id: Int, camera: String, failure: Exception) {
    if (signals.connectFailed(id, failure) != null) {
      calls.report(Input.ConnectFailed(id, ConnectFailure.CAMERA, "camera: ${failure.javaClass.simpleName}"))
    }
    cameras.lost(camera)
    calls.line(RecordEntry("camera-lost", listOf("from" to "start", "attempt" to id)))
    rebuild("camera")
  }

  /** N8: checked once per opening, at its first connect, when StreamPack's AudioRecord is recording. */
  private fun noteMicSession() {
    if (micNoted) return
    micNoted = true
    if (!parts.micSessionKnown()) calls.line(RecordEntry("watch-failed", listOf("action" to "mic-session")))
  }

  /** An endpoint that closes without our asking is a drop (R3: the sink's completion may say so first). */
  private fun watchClose(id: Int) {
    closeWatch?.cancel()
    closeWatch =
      scope.launch {
        parts.endpointClosed()
        if (id > stoppedThrough) signals.dropped(id, IOException("endpoint closed"))?.let(calls.report)
      }
  }

  /**
   * C6 CRITICAL: closes attempt [id]'s endpoint, and only while the streamer holds it. The machine answers
   * a late open of an attempt it gave up on with `Disconnect(n)` (AttemptSignals passes the open through,
   * Task 19 I1); by then that endpoint was replaced, and the one held is a newer attempt's, on air.
   */
  private suspend fun disconnect(id: Int, rebuildStuck: Boolean = true): StopGate {
    if (attempt != id) return StopGate.UNGATED
    return stopHeld(id, rebuildStuck)
  }

  /** The stop's encoder gate ([CaptureParts.stop]): unconfirmed when the GL thread is stuck. */
  private suspend fun stopHeld(id: Int, rebuildStuck: Boolean = true, drain: Boolean = false, end: (RecordEntry) -> Unit = calls.endWriter()): StopGate {
    letGo(id)
    return stopParts(rebuildStuck, drain, end)
  }

  /**
   * Review minor 4: a stop whose encoder gate the GL thread did not confirm leaves that thread stuck in the streamer
   * held, and every later attempt on it would wait behind it: so a stop outside a reconnect (a Stop, a Disconnect, a
   * connect that replaces an attempt, an abandoned start's late stop) rebuilds the streamer at once, as a reopen does,
   * with nothing on air, and the next broadcast (a court's next match) or attempt gets a new GL thread. A reconnect
   * passes [rebuildStuck] false and rebuilds by its own rule; an End too, since its release follows.
   */
  private suspend fun stopParts(rebuildStuck: Boolean = true, drain: Boolean = false, end: (RecordEntry) -> Unit = calls.endWriter()): StopGate {
    val gate = parts.stop(drain, end)
    if (rebuildStuck && !gate.confirmed) rebuild("gate-timeout")
    return gate
  }

  /** Attempt [id]'s endpoint is no longer the run's: its close is asked for, and no drop. */
  private fun letGo(id: Int) {
    asked(id)
    closeWatch?.cancel() // cleanup: the mark, not the cancel, decides the drop
    closeWatch = null
    attempt = null
  }

  private fun asked(id: Int) {
    stoppedThrough = maxOf(stoppedThrough, id)
  }

  /**
   * A Rebuild or a new session: the attempt held is stopped and the next connected. N64 (a): when the machine marks the
   * Rebuild [whole] (a stall after one for no first frame), or the stop could not confirm the encoder gate on the GL
   * thread (N64 (b)), the streamer is released and built afresh between the two, as an unpair and a pair do in a
   * pairing: one `capture-rebuilt` line, `no-first-frame` or `gate-timeout`, with `ms` when the stop's gate was
   * confirmed ([StopGate.ms], review minor 5). Its camera, encoders and GL thread are new;
   * the pairing, the broadcast and the score page (EngineHost's, which outlives every streamer) stay. A build that fails
   * answers the next attempt as nothing held ([nothingHeld]), as any command with nothing held is, and is told as the
   * pair's own build failure is ([failed]): a busy camera waits for its release; anything else fails the pairing, so on
   * air BridgeCore ends the broadcast and the pairing fatal-error, sticky for the pairing, and for the process when the
   * encoder's configuration failed (CD11). Review minor 7: kept so, the controller's ruling (2026-12-01).
   *
   * The cost: a GL thread stuck in `dequeueBuffer` stays stuck after its streamer's release, with its EGL context and
   * whatever it holds, the old encoder surface's graphic buffers among them (R-0ZXK's BQDUMP: 16 of about 1.4 MB each,
   * some 22 MB; review minor 8), for the life of the process. R-0ZXK's thread 14627 logged its wait once a second from 17:57:31
   * to the log's end at 18:31:54, through the unpair, the pair (new GL thread 21904) and all of R-S645: a release did
   * not free it. One thread a wedge: a whole rebuild leaks only a streamer whose GL thread is stuck, and the new one's
   * draws are gated before every stop. A whole rebuild of a streamer that is not stuck (no first frame for another
   * reason) leaks nothing. Review minor 6: the machine spaces them ([com.seazn.capture.engine.core.WholeRebuilds]: the
   * first at once, then 30, 60, 120 and 240 s from the last, cheap rebuilds between), since before the broadcast's first
   * frame no hold ends them; on air the hold does too.
   */
  private suspend fun reconnect(previous: Int, next: Command.Connect, whole: Boolean = false) {
    val gate = disconnect(previous, rebuildStuck = false)
    val why = if (whole) "no-first-frame" else if (!gate.confirmed) "gate-timeout" else null
    if (why != null) {
      rebuild(why, gate.ms)
      if (!parts.held) return nothingHeld(next)
    }
    connect(next)
  }

  /**
   * The broadcast ends; the pairing, the camera and the viewfinder stay (amendment, _States_). [ending]: an End, whose
   * release follows, so a stuck stop rebuilds nothing ([stopParts]).
   */
  private suspend fun stopBroadcast(ending: Boolean = false) {
    attempt?.let {
      val end = calls.endWriter() // N76 review M2: every line of this stop names the broadcast held as it began
      asked(it) // N76: its close during the keyframe's wait is asked for, no drop
      stopKeyFrame(end)
      stopHeld(it, rebuildStuck = !ending, drain = true, end = end) // N75: the broadcast's last packets leave
    }
    framing.grounded()
    cameras.offAir()
    parts.afterBroadcast()
  }

  /**
   * N76: before a broadcast's stop, a keyframe asked and waited for, at most [KeyFrames.STOP_WAIT_MS], so the broadcast's
   * last GOP is whole at Cloudflare. Only the capture's queue waits: the machine's Stop has already moved on. Its line comes
   * after the machine's `ended`, so it is a line about the broadcast ([CoreCalls.endLine]).
   */
  private suspend fun stopKeyFrame(end: (RecordEntry) -> Unit) {
    val fromMs = monoMs()
    val state = awaitKeyFrame(parts.askKeyFrame(), KeyFrames.STOP_WAIT_MS)
    end(KeyFrames.entry(KeyFrameCause.STOP, state, monoMs() - fromMs))
  }

  /**
   * N76: an edge's keyframe, on the queue, while an attempt is held and the last edge ask is [KeyFrames.MIN_GAP_MS] back.
   * The ask is made here; it is watched for its line off the queue, which never waits for it.
   */
  private fun edgeKeyFrame(cause: KeyFrameCause) {
    if (attempt == null) return
    val fromMs = monoMs()
    if (!edgeSpacing.admits(fromMs)) return
    val end = calls.endWriter() // review M2: the broadcast on air at the ask, whenever its line comes
    val mark = parts.askKeyFrame()
    scope.launch { end(KeyFrames.entry(cause, awaitKeyFrame(mark, KeyFrames.EDGE_WAIT_MS), monoMs() - fromMs)) }
  }

  /** N76: what came of an ask whose [mark] the parts answered, watched at most [boundMs]. */
  private suspend fun awaitKeyFrame(mark: Long?, boundMs: Long): KeyFrameState {
    if (mark == null) return KeyFrameState.REFUSED
    return if (withTimeoutOrNull(boundMs) { parts.keyFrameWritten(mark) } != null) KeyFrameState.WRITTEN else KeyFrameState.UNSEEN
  }

  companion object {
    /**
     * A second under the machine's own connect timeout ([SessionMachine.CONNECT_TIMEOUT_MS]): the capture
     * names the failure while the machine still waits for that attempt, and the queue is free before the
     * machine gives up on it. SRT's own connect gives up at `SrtOptions`' CONNTIMEO, well inside it.
     */
    const val START_BOUND_MS = SessionMachine.CONNECT_TIMEOUT_MS - 1_000

    /**
     * S9 (N50): how long a start cancelled at its bound is waited for before it is abandoned. A cancel ends a start
     * that suspends at once; this is for one that holds its thread. Inside the second between the bound and the
     * machine's connect timeout, so the queue is still free before the machine gives up.
     */
    const val ABANDON_MS = 500L

    /**
     * Re-review 4, controller ruling 2026-10-05 (progress.md): consecutive camera-loss rebuilds with no open seen
     * between them stop at this many. Unbounded, a camera that fails every open (disabled by policy, say) churned a
     * rebuild and two lines every RETRY_MS while Paired, draining battery and record space.
     */
    const val MAX_LOSS_REBUILDS = 5

    /** N45 I1 (controller's ruling, fix round 1): a take is probed every 5 s while the slate is up. */
    const val PROBE_EVERY_MS = 5_000L

    /** N45 I1: the least time between two probes, a word's included, so a burst of words is one probe a second. */
    const val PROBE_GAP_MS = 1_000L

    /** N45 I1: a refused probe's line, at the first and then at most one in this long (the ruling: first + every 30 s). */
    const val PROBE_LINE_MS = 30_000L

    /** Review M1: a take told this soon after a probe told the last one over is a retake: the camera failed as it opened. */
    const val RETAKE_MS = 10_000L

    /** Review M1: after this many retakes in a row, the probe waits [PROBE_SLOW_MS]; a word that the camera may be free still probes at once. */
    const val QUICK_RETAKES = 3
    const val PROBE_SLOW_MS = 30_000L

    /** The cause chain read for a start's failure, as `SrtOptions` and the adapter read it. */
    private const val MAX_CAUSES = 8

    /** The record's plain word is at most 64 characters (CD6): a longer site is cut, never masked whole. */
    private const val SITE_MAX = 64

    /** F-S7-1: the Java and Kotlin runtimes' packages, whose frames (a bounds check, a `first()`) name no caller. */
    private val RUNTIME = listOf("java.", "javax.", "jdk.", "sun.", "kotlin.")
  }
}
