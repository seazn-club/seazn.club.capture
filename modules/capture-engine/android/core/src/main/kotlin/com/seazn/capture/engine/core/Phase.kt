package com.seazn.capture.engine.core

/**
 * Our camera, as the machine knows it. [slateOnAir]: the slate is on air in its place, so the stall
 * watchdog holds instead of rebuilding (F-P5-10). [shownTaken]: the snapshot says `camera-taken`.
 * A state other than [OWN] with no outage holds the session's LIVE state while frames pause: the
 * pause is another app's, or our own reopen or switch waiting for its camera's first frame. The
 * snapshot carries it as `camera` (B6 fix 2), so JavaScript can tell our own reopen or switch from a
 * camera another app has taken.
 */
enum class CameraState(override val wire: String, val slateOnAir: Boolean, val shownTaken: Boolean) : Wire {
  OWN("own", slateOnAir = false, shownTaken = false),

  /** Another app holds a camera (F-P5-9). */
  TAKEN("taken", slateOnAir = true, shownTaken = true),

  /** Released, and [Command.ReopenCamera] asked for; the slate stays up until the answer. */
  REOPENING("reopening", slateOnAir = true, shownTaken = true),

  /**
   * Reopened and the slate off, with no frame from the camera yet. Still shown as taken: the reopen
   * is not a frame (carry 6), and a camera that never delivers is rebuilt 3 s after the reopen.
   */
  RESUMING("resuming", slateOnAir = false, shownTaken = true),

  /**
   * The operator switched cameras, and the new one has not delivered a frame yet (ruling 14). LIVE
   * holds until 3 s after the switch when a frame came within one sample of it (B7 N3), otherwise 3 s
   * after the last frame before it (B6 fix 2), plus at most one tick; then the pipeline is rebuilt.
   * Past the last real frame that is at most 3.5 s with Frames readings every tick, and under 4 s
   * without (B7 ruling m1, amended).
   */
  SWITCHING("switching", slateOnAir = false, shownTaken = false);

  /**
   * The camera the pairing keeps when the broadcast ends and the phone stays Paired (N39, [Verdicts.over]). [TAKEN]
   * and [REOPENING] still describe it: another app holds it until its release, and the reopen's answer is still to
   * come and lands on the pairing ([Devices.reopened]). [RESUMING] and [SWITCHING] wait only for the session's next
   * frame, which no phase without a session hears, so kept they would hold `ready.camera` false for good: the camera
   * is ours, [OWN], and A11's frames check still has its say.
   */
  val afterSession: CameraState
    get() =
      when (this) {
        OWN, TAKEN, REOPENING -> this
        RESUMING, SWITCHING -> OWN
      }
}

/**
 * The next id of each kind of platform request. Carried from one session to the next — through
 * [Phase.Ended] and [Phase.Idle] — so an answer the last session asked for never matches one the
 * next session asks for (B6 review m3).
 */
data class Ids(val attempt: Int = 1, val descriptor: Int = 1, val beat: Int = 1, val playlist: Int = 1, val start: Int = 1)

/**
 * One pairing (A5): what `pair` brought, and what the server has said since. Held from Pairing until
 * Idle or Ended, with each broadcast's [Session] inside it. The token is the request's: never printed.
 */
data class PairingState(
  val request: PairRequest,
  val phone: PhoneFacts,
  /** The claim the next beat carries: the request's kind until the first 2xx (A9); `resume` again while not current (G0-d). */
  val claim: Claim?,
  val automatic: Boolean,
  val language: String,
  /** Spec 2026-11-24-capture-tuning §2: the operator's capture choices, seeded by the pair and changed by intents. */
  val tuning: Tuning = Tuning.DEFAULT,
  val heartbeat: HeartbeatState,
  val waiting: WaitingFields = WaitingFields.UNKNOWN,
  /** The platform's last readiness facts (A11); the network is the phase's own fact. */
  val readiness: Readiness = Readiness.UNKNOWN,
  /**
   * I3: the camera while no broadcast is held (CD37 opens it on the viewfinder). A broadcast starts from it, and hands
   * back its [CameraState.afterSession] when it ends.
   */
  val camera: CameraState = CameraState.OWN,
  /** A17: this code and slot's stopped record, until delivered. */
  val stopped: StoppedRecord? = null,
  /** The stopped sid the beat in flight carried, so its answer can deliver it. */
  val stoppedInFlight: String? = null,
  /** Sids this pairing never starts or rejoins: refused starts (_Start failures_) and stopped ones (A17). */
  val refused: Set<String> = emptySet(),
  val starts: StartAsks = StartAsks(),
  val refusal: Refusal? = null,
  val startFailed: StartFailure? = null,
  val lastEnd: LastEnd? = null,
  /** A 401 heard while a broadcast is held: the pairing ends with the broadcast (the 401 deferral). */
  val codeEndedPending: Boolean = false,
  /** The last `heartbeat` line's fields, message aside: a paired line is written only when they change. */
  val lastBeatLine: List<Pair<String, Any?>>? = null,
  /** Plan D §3.4: every beat sent this pairing, summarised for the record ([BeatLog]). */
  val beatLog: BeatLog = BeatLog(),
  /** Final review I-2b: this pairing has had its `waiting-unreadable` line, whichever answer brought it. */
  val waitingUnreadableSaid: Boolean = false,
  /** Design 2026-11-24 §2.2: the nudge channel's grant the socket holds ([Nudges.taken]); never projected, never printed. */
  val realtime: RealtimeGrant? = null,
  /** The socket failed or was refused since the grant was taken: the next beat's grant is taken whatever it has left. */
  val realtimeSwapDue: Boolean = false,
  /** When the last nudge brought a beat forward, on the monotonic clock ([Nudges.NUDGE_GAP_MS]). */
  val nudgedAtMs: Long? = null,
  /** Nudges folded since the last `nudge` line (no beat went for them): the next line carries the count (review, 2026-11-24). */
  val nudgesFolded: Int = 0,
  /** The `nudges` lines written and held back ([NudgeLines]). */
  val nudgeLines: NudgeLines = NudgeLines(),
  /** T46 (design §3): the last delivery facts heard while a broadcast is held; null otherwise. */
  val server: ServerFacts? = null,
) {
  val name: PairingName
    get() = request.name

  val token: String
    get() = request.token

  /**
   * A court code's pairing (court stream spec 2026-11-14 §6.1), exactly when the waiting fields hold a court: seeded by
   * the pair from the saved code, or named by a descriptor. Its Stop ends the match, not the pairing (O5).
   */
  val isCourt: Boolean
    get() = waiting.courtName != null
}

/** What one broadcast carries from Armed to its end, inside its pairing. */
data class Session(
  val pairing: PairingState,
  val sid: String,
  val cause: Cause,
  val broadcast: BroadcastDescriptor,
  /** The publish plan, built from [broadcast] at Arming; plan B's transports read it unchanged. */
  val config: SessionConfig,
  /** The side the broadcast encodes, read once when Armed turns to Connecting (A11). */
  val side: Side = Side.LEFT,
  val fallback: FallbackPolicy,
  val regulation: Regulation,
  val delivery: DeliveryWatch,
  val nextAttemptId: Int = 1,
  val descriptor: DescriptorAsks = DescriptorAsks(),
  /** Seeded at arm from the last network fact, which outlives the session before it (final review I-1). */
  val networkValidated: Boolean = false,
  /** N49: the validated default network's handle, seeded at arm as [networkValidated] is ([Phase.defaultNetwork]). */
  val defaultNetwork: Long? = null,
  /**
   * N49: the default network when the attempt in hand was asked for ([Transports.connect], [Transports.replace]), never
   * forgotten on a loss: its socket was opened there. Null when none was validated then; the next one validated is adopted.
   */
  val attemptNetwork: Long? = null,
  /**
   * Review of 98c12ffa (b): [attemptNetwork] of the last attempt that connected, the publisher Cloudflare may still hold
   * as the input's source; null before the first ([Transports.connected]).
   */
  val publisherNetwork: Long? = null,
  /** Set by the first encoded frame, and kept across drops: the HUD's elapsed time never resets. */
  val liveSinceEpochMs: Long? = null,
  val notDelivered: Boolean = false,
  /** S6: failed attempts before live, and how their lines are held to one a minute. */
  val retries: NeverLiveRetries = NeverLiveRetries(),
  /** N52: the flap bound on a provisional connection's immediate retries, across attempts. */
  val provisional: ProvisionalRetries = ProvisionalRetries(),
  /** R-1PG4: this broadcast's `viewers-confirmed` line was written ([ViewersConfirmed]). */
  val viewersConfirmed: Boolean = false,
  /** Review of batch 2, item 1: stuck replaces in a row, across attempts. */
  val stuckReplaces: StuckReplaces = StuckReplaces(),
  /** S1: below-floor rebuilds in a row, across attempts, and when the last went. */
  val belowFloor: BelowFloorRebuilds = BelowFloorRebuilds(),
  /**
   * N64 (a): the last stall rebuild was for no first frame, and no encoded frame has come since, across attempts and
   * drops; the next stall rebuild is then a whole one ([Command.Rebuild.whole]) once [wholeRebuilds] gives it its turn.
   * A frame clears it, and so does a stall rebuild for another cause (a camera reopen's), since that one was whole
   * already or had frames before it.
   */
  val firstFrameMissed: Boolean = false,
  /** N64 (a), review minor 6: whole rebuilds in a row with no frame between, spaced ([WholeRebuilds]); a frame clears it. */
  val wholeRebuilds: WholeRebuilds = WholeRebuilds(),
  /** S2: not-delivered verdicts since the playlist last showed delivery (`delivered`), the backoff's step. */
  val deliveryRestarts: Int = 0,
  val camera: CameraState = CameraState.OWN,
  /** Seeded at arm from the last mic fact, which outlives the session before it, as the network's does (review 18 I1). */
  val micSilenced: Boolean = false,
  val device: DeviceSample? = null,
  val dataUsedBytes: Long = 0,
  /** Stall fix C: when the last [Transition] came (monotonic), for [Transitions.quiet]; null before the first. */
  val transitionAtMs: Long? = null,
  /**
   * Review M3: since when restarts have been held in a row (monotonic), for [Transitions.holding]; null with no row. The
   * row ends when a window passes or the playlist is seen delivering.
   */
  val holdingSinceMs: Long? = null,
  /** Review M3: the row ran out and its `restart-released` line was written; nothing more is held until it ends. */
  val holdReleased: Boolean = false,
  /** Review I1: since when the delayed word ([DeliveryWatch.lagging]) has held outside every window; null with none. */
  val laggingSinceMs: Long? = null,
  /** N62: the `srt-stats` window, kept across attempts, so a transition's lines run on through a reconnect. */
  val srtStats: SrtStats = SrtStats(),
)

/** A live session that is not publishing now. It lasts until encoded frames advance again. */
data class Outage(val hold: Hold, val cause: ReconnectCause)

sealed interface ConnectStep {
  /** Between attempts: the next connect goes at [connectAtMs]. */
  data class Waiting(val connectAtMs: Long) : ConnectStep

  /** Attempt [attemptId] was asked for at [atMs] and has not answered. */
  data class Requested(val attemptId: Int, val atMs: Long) : ConnectStep
}

/**
 * The aggregate's phases (amendment, _The phases_): idle → pairing → paired → arming → armed →
 * connecting ⇄ on air, and ended. Each carries only what is true in it, so an attempt without a
 * watchdog, or an ended session with a transport, cannot be written down.
 */
sealed interface Phase {
  val name: String

  /**
   * Unpaired: before the first pairing, and after a reset or an unpair. [networkValidated] and
   * [micSilenced] are the last network and mic facts (final review I-1, review 18 I1). [unpaired] says
   * why the engine left a pairing the operator did not end.
   */
  data class Idle(
    val ids: Ids = Ids(),
    val networkValidated: Boolean = false,
    val micSilenced: Boolean = false,
    val unpaired: Unpaired? = null,
    val defaultNetwork: Long? = null,
  ) : Phase {
    override val name = "idle"
  }

  /** `pair` heard; the camera and microphone permissions are being asked. No beat, no service yet. */
  data class Pairing(val pairing: PairingState, val ids: Ids, val networkValidated: Boolean, val micSilenced: Boolean, val defaultNetwork: Long? = null) : Phase {
    override val name = "pairing"
  }

  /** Paired and waiting for a Go live (A5): beating, the service and the wake lock held. */
  data class Paired(val pairing: PairingState, val ids: Ids, val networkValidated: Boolean, val micSilenced: Boolean, val defaultNetwork: Long? = null) : Phase {
    override val name = "paired"
  }

  /**
   * A broadcast [sid] to start or rejoin, the code being fetched for its credentials (A5). [asks]
   * spaces the fetches as plan B's descriptor asks; [notBeforeMs] holds a 429's Retry-After;
   * [notCurrent] waits for a `resume` claim's answer before fetching again (G0-d); [retrying] is set
   * by an answer that was no answer, for the status line.
   */
  data class Arming(
    val pairing: PairingState,
    val sid: String,
    val cause: Cause,
    val ids: Ids,
    val networkValidated: Boolean,
    val micSilenced: Boolean,
    val asks: DescriptorAsks,
    val notBeforeMs: Long = 0,
    val notCurrent: Boolean = false,
    val retrying: Boolean = false,
    val defaultNetwork: Long? = null,
  ) : Phase {
    override val name = "arming"
  }

  data class Armed(val session: Session) : Phase {
    override val name = "armed"
  }

  data class Connecting(val session: Session, val transport: Transport, val step: ConnectStep, val outage: Outage?) : Phase {
    override val name = "connecting"
  }

  /**
   * Connected. LIVE only while [watchdog] says frames advance. [meter] has no default: it starts at
   * the connect's zero counters (carry 13), so the first reading counts from the connect.
   */
  data class OnAir(
    val session: Session,
    val attemptId: Int,
    val transport: Transport,
    val connectedAtMs: Long,
    val watchdog: StallWatchdog,
    val meter: LinkMeter,
    val srt: SrtTelemetry? = null,
    val egressBps: Long? = null,
    val outage: Outage?,
    /** The cause split: this attempt's run of stuck link readings ([StuckWatch]). */
    val stuck: StuckWatch = StuckWatch(),
    /**
     * S2: a not-delivered restart waiting out its backoff ([Deliveries]), due at this monotonic time; null when none
     * waits. A new attempt, which is itself a reconnect, never carries one.
     */
    val restartAtMs: Long? = null,
    /**
     * Re-review of 28f46d54: for a restart waiting out the stuck ladder (a poor link at the verdict), when the delivery
     * ladder would have gone; once the link is no longer poor, the restart goes at the sooner of the two.
     */
    val recoveredAtMs: Long? = null,
    /** This attempt's first advancing frame (review of batch 2, item 6): what proves a path, not the connect. */
    val framesAtMs: Long? = null,
    /**
     * N52 (owner ruling, 2026-11-26, option B): connected while the default network was not validated. Its break retries
     * at once and counts toward nothing ([ProvisionalRetries]); validation of the network it was opened on confirms it.
     */
    val provisional: Boolean = false,
  ) : Phase {
    override val name = "on-air"
  }

  /**
   * The pairing is over. [durationMs] is how long the broadcast was live, from its first encoded frame
   * to its end (final review M-3); null if it never was. [networkValidated] and [micSilenced] are the
   * last network and mic facts, kept for the next pairing (final review I-1, review 18 I1). [pairing]
   * and [sid] are kept for the snapshot and the final beat.
   */
  data class Ended(
    val reason: EndReason,
    val ids: Ids,
    val durationMs: Long?,
    val networkValidated: Boolean,
    val micSilenced: Boolean,
    val pairing: PairingState? = null,
    val sid: String? = null,
    /** A8: the final beat in flight, whose answer (or [Heartbeat.TIMEOUT_MS]) releases the service. */
    val finalBeatId: Int? = null,
    val finalBeatAtMs: Long = 0,
    val defaultNetwork: Long? = null,
  ) : Phase {
    override val name = "ended"
  }
}

val Phase.session: Session?
  get() =
    when (this) {
      is Phase.Armed -> session
      is Phase.Connecting -> session
      is Phase.OnAir -> session
      is Phase.Idle, is Phase.Pairing, is Phase.Paired, is Phase.Arming, is Phase.Ended -> null
    }

/** The pairing in any phase that has one; Ended keeps it for the snapshot and the final beat. */
val Phase.pairing: PairingState?
  get() =
    when (this) {
      is Phase.Pairing -> pairing
      is Phase.Paired -> pairing
      is Phase.Arming -> pairing
      is Phase.Armed -> session.pairing
      is Phase.Connecting -> session.pairing
      is Phase.OnAir -> session.pairing
      is Phase.Ended -> pairing
      is Phase.Idle -> null
    }

/** The pairing that beats: Paired to On air. Not while permissions are asked, not once Ended. */
val Phase.beating: PairingState?
  get() = if (this is Phase.Pairing || this is Phase.Ended) null else pairing

/** The sid the engine holds, from Arming to On air. */
val Phase.heldSid: String?
  get() =
    when (this) {
      is Phase.Arming -> sid
      else -> session?.sid
    }

val Phase.holdsBroadcast: Boolean
  get() = heldSid != null

/**
 * When the held broadcast first went live: its first encoded frame. Null for a broadcast that never went live, or none
 * held. (N29's rejoin also read a lapsed broadcast's time here; N37's ruling, 2026-10-13, ended the rejoin.)
 */
val Phase.firstLiveEpochMs: Long?
  get() = session?.liveSinceEpochMs

/**
 * The foreground service is held: Hold went at the permission grant, so from Paired until the pairing
 * ends. Release goes only where this is true (review C0b M4); Ended's final beat keeps its own.
 */
val Phase.holdsService: Boolean
  get() = this is Phase.Paired || holdsBroadcast

/**
 * I3: the camera as the engine knows it: the session's while a broadcast is held, the pairing's
 * otherwise. Ended holds none: the end stopped capture.
 */
val Phase.camera: CameraState?
  get() = if (this is Phase.Ended) null else session?.camera ?: pairing?.camera

fun Phase.withPairing(pairing: PairingState): Phase =
  when (this) {
    is Phase.Pairing -> copy(pairing = pairing)
    is Phase.Paired -> copy(pairing = pairing)
    is Phase.Arming -> copy(pairing = pairing)
    is Phase.Ended -> copy(pairing = pairing)
    is Phase.Idle -> this
    is Phase.Armed -> copy(session = session.copy(pairing = pairing))
    is Phase.Connecting -> copy(session = session.copy(pairing = pairing))
    is Phase.OnAir -> copy(session = session.copy(pairing = pairing))
  }

/** The ids the next request of each kind takes, in any phase. */
val Phase.ids: Ids
  get() =
    when (this) {
      is Phase.Idle -> ids
      is Phase.Ended -> ids
      is Phase.Pairing -> ids.copy(beat = pairing.heartbeat.nextId, start = pairing.starts.nextId)
      is Phase.Paired -> ids.copy(beat = pairing.heartbeat.nextId, start = pairing.starts.nextId)
      is Phase.Arming -> ids.copy(beat = pairing.heartbeat.nextId, start = pairing.starts.nextId, descriptor = asks.nextId)
      is Phase.Armed -> session.ids
      is Phase.Connecting -> session.ids
      is Phase.OnAir -> session.ids
    }

/** The attempt a platform failure can come from: the one in flight or, with none in flight, the next. */
val Phase.attemptInHand: Int
  get() =
    when (this) {
      is Phase.OnAir -> attemptId
      is Phase.Connecting -> (step as? ConnectStep.Requested)?.attemptId ?: ids.attempt
      is Phase.Idle, is Phase.Pairing, is Phase.Paired, is Phase.Arming, is Phase.Armed, is Phase.Ended -> ids.attempt
    }

/**
 * The last network fact (`NET_CAPABILITY_VALIDATED`), in any phase. The platform pushes it when it
 * changes, which can be before an arm or once for two sessions, so it is kept between sessions the
 * way [Ids] are, and each session is seeded with it at arm (final review I-1).
 */
val Phase.networkValidated: Boolean
  get() =
    when (this) {
      is Phase.Idle -> networkValidated
      is Phase.Ended -> networkValidated
      is Phase.Pairing -> networkValidated
      is Phase.Paired -> networkValidated
      is Phase.Arming -> networkValidated
      is Phase.Armed -> session.networkValidated
      is Phase.Connecting -> session.networkValidated
      is Phase.OnAir -> session.networkValidated
    }

/** This phase with [validated] as the network fact, in the session or, with none, kept for the next. */
fun Phase.withNetwork(validated: Boolean): Phase =
  when (this) {
    is Phase.Idle -> copy(networkValidated = validated)
    is Phase.Ended -> copy(networkValidated = validated)
    is Phase.Pairing -> copy(networkValidated = validated)
    is Phase.Paired -> copy(networkValidated = validated)
    is Phase.Arming -> copy(networkValidated = validated)
    is Phase.Armed -> copy(session = session.copy(networkValidated = validated))
    is Phase.Connecting -> copy(session = session.copy(networkValidated = validated))
    is Phase.OnAir -> copy(session = session.copy(networkValidated = validated))
  }

/**
 * N49: the validated default network's handle (`Network.getNetworkHandle()`), in any phase, kept between sessions as
 * [networkValidated] is and null while none is validated. Each attempt is asked on it ([Session.attemptNetwork]).
 */
val Phase.defaultNetwork: Long?
  get() =
    when (this) {
      is Phase.Idle -> defaultNetwork
      is Phase.Ended -> defaultNetwork
      is Phase.Pairing -> defaultNetwork
      is Phase.Paired -> defaultNetwork
      is Phase.Arming -> defaultNetwork
      is Phase.Armed -> session.defaultNetwork
      is Phase.Connecting -> session.defaultNetwork
      is Phase.OnAir -> session.defaultNetwork
    }

/** This phase with [handle] as the default network, in the session or, with none, kept for the next. */
fun Phase.withDefaultNetwork(handle: Long?): Phase =
  when (this) {
    is Phase.Idle -> copy(defaultNetwork = handle)
    is Phase.Ended -> copy(defaultNetwork = handle)
    is Phase.Pairing -> copy(defaultNetwork = handle)
    is Phase.Paired -> copy(defaultNetwork = handle)
    is Phase.Arming -> copy(defaultNetwork = handle)
    is Phase.Armed -> copy(session = session.copy(defaultNetwork = handle))
    is Phase.Connecting -> copy(session = session.copy(defaultNetwork = handle))
    is Phase.OnAir -> copy(session = session.copy(defaultNetwork = handle))
  }

/**
 * The last mic fact (`isClientSilenced` for our recording, F-P5-8), in any phase. The watch reports a
 * change only, and keeps its last word for the process, so the engine keeps the fact between sessions
 * the way it keeps the network's, and each session is seeded with it at arm (review 18 I1).
 */
val Phase.micSilenced: Boolean
  get() =
    when (this) {
      is Phase.Idle -> micSilenced
      is Phase.Ended -> micSilenced
      is Phase.Pairing -> micSilenced
      is Phase.Paired -> micSilenced
      is Phase.Arming -> micSilenced
      is Phase.Armed -> session.micSilenced
      is Phase.Connecting -> session.micSilenced
      is Phase.OnAir -> session.micSilenced
    }

/** This phase with [silenced] as the mic fact, in the session or, with none, kept for the next. */
fun Phase.withMic(silenced: Boolean): Phase =
  when (this) {
    is Phase.Idle -> copy(micSilenced = silenced)
    is Phase.Ended -> copy(micSilenced = silenced)
    is Phase.Pairing -> copy(micSilenced = silenced)
    is Phase.Paired -> copy(micSilenced = silenced)
    is Phase.Arming -> copy(micSilenced = silenced)
    is Phase.Armed -> copy(session = session.copy(micSilenced = silenced))
    is Phase.Connecting -> copy(session = session.copy(micSilenced = silenced))
    is Phase.OnAir -> copy(session = session.copy(micSilenced = silenced))
  }

/**
 * The phase a session ends in, from any phase: the ids and the network and mic facts carry on to the next
 * session. The duration counts from the first encoded frame on the wall clock ([firstLiveEpochMs]),
 * outages included, as the HUD's elapsed clock does (final review M-3); a wall clock set back past
 * that frame reads 0. An
 * ended session ended again stays as it ended: its reason and duration stand (final review N-2).
 */
fun Phase.ended(reason: EndReason, now: Now): Phase.Ended {
  if (this is Phase.Ended) return this
  val durationMs = firstLiveEpochMs?.let { (now.wallMs - it).coerceAtLeast(0) }
  return Phase.Ended(reason, ids, durationMs, networkValidated, micSilenced, pairing, heldSid, defaultNetwork = defaultNetwork)
}

val Session.ids: Ids
  get() =
    Ids(
      attempt = nextAttemptId,
      descriptor = descriptor.nextId,
      beat = pairing.heartbeat.nextId,
      playlist = delivery.nextRequestId,
      start = pairing.starts.nextId,
    )

fun Phase.withSession(session: Session): Phase =
  when (this) {
    is Phase.Armed -> copy(session = session)
    is Phase.Connecting -> copy(session = session)
    is Phase.OnAir -> copy(session = session)
    is Phase.Idle, is Phase.Pairing, is Phase.Paired, is Phase.Arming, is Phase.Ended -> this
  }
