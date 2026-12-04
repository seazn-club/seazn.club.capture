package com.seazn.capture.engine.core

/** Why this phone claims the slot (A9): a scan or Continue, or the cold-start re-pair. */
enum class Claim(override val wire: String) : Wire {
  NEW("new"),
  RESUME("resume"),
}

/** Who started the broadcast held (the beat's `cause`). A rejoin is the phone's own word (A10). */
enum class Cause(override val wire: String) : Wire {
  ORGANISER("organiser"),
  AUTOMATIC("automatic"),
  OPERATOR("operator"),
  REJOIN("rejoin");

  companion object {
    /** A `go-live`'s `startedBy`. Absent or unknown reads as the organiser's: the console is the default starter. */
    fun startedBy(word: String?): Cause = entries.firstOrNull { it != REJOIN && it.wire == word } ?: ORGANISER
  }
}

/** Why a start waits (A11), in the status line's order. */
enum class NotReady(override val wire: String) : Wire {
  CAMERA("camera"),
  SOUND("sound"),
  NETWORK("network"),
  HELD("held"),
}

/** Why the last start failed (the beat's `startFailed`, amendment _Start failures_). */
enum class StartFailure(override val wire: String) : Wire {
  NOT_FOUND("not-found"),
  CRED_HOST("cred-host"),
  CONFIG("config"),
  START_ERROR("start-error"),
}

/**
 * The snapshot's `refusal`: the server's refusal to `POST start` (its body's `code`), or any failed
 * start. A refusal `code` the phone does not know is [UNKNOWN], with its own generic line; the body's
 * `message` goes to the record only, never to the screen (it is not translated).
 */
enum class Refusal(override val wire: String) : Wire {
  NO_DESTINATION("no_destination"),
  NO_CREDIT("no_credit"),
  NOT_ENTITLED("not_entitled"),
  /** Court stream (capture-start.v1's 409): a court code with no streamed match in play (a court's start only). */
  NO_MATCH("no_match"),
  UNKNOWN("unknown"),
  START_FAILED("start-failed"),

  /**
   * Not a refusal for good: the server's 503 `unavailable` while this phone's own session still ends ([StartAnswer.Draining]),
   * shown while the one retry waits ("Getting ready — going live shortly"). The phone's word, never a server `code`.
   */
  DRAINING("start-draining");

  companion object {
    /** The phone's own words, which no server `code` maps to. */
    private val OWN = setOf(UNKNOWN, START_FAILED, DRAINING)

    /** A refusal body's `code`; any code not listed is [UNKNOWN]. */
    fun of(code: String?): Refusal = entries.firstOrNull { it !in OWN && it.wire == code } ?: UNKNOWN
  }
}

/** Why the last broadcast ended without the operator (the snapshot's `lastEnd`). */
enum class LastEnd(override val wire: String) : Wire {
  STOPPED_BY_ORGANISER("stopped-by-organiser"),
  STOPPED_AUTOMATICALLY("stopped-automatically"),
  NO_SIGNAL("no-signal"),
  DESTINATION_REFUSED("destination-refused"),
  MAX_DURATION("max-duration"),
  PHONE_LOST("phone-lost"),
  ENDED_BY_SEAZN("ended-by-seazn"),
  HOLD_WINDOW_EXPIRED("hold-window-expired"),
  STOPPED("stopped");

  companion object {
    private val SERVER =
      mapOf(
        "stopped" to STOPPED_BY_ORGANISER,
        "auto_stopped" to STOPPED_AUTOMATICALLY,
        "no_inbound_timeout" to NO_SIGNAL,
        "target_rejected" to DESTINATION_REFUSED,
        "max_duration" to MAX_DURATION,
        "phone_lost" to PHONE_LOST,
        "failed" to ENDED_BY_SEAZN,
      )

    /** The server's snake_case `endReason`; anything else, or none, is [STOPPED]. */
    fun of(serverEndReason: String?): LastEnd = SERVER[serverEndReason] ?: STOPPED
  }
}

/** Why the engine left a pairing the operator did not end (the snapshot's `unpaired.reason`). */
enum class UnpairReason(override val wire: String) : Wire {
  CODE_ENDED("code-ended"),
  REPLACED("replaced"),
  TAKEN("taken"),
  PERMISSIONS("permissions"),

  /** R6 of the D3 findings design: the operator's Forget on the notification. */
  FORGOTTEN("forgotten"),

  /**
   * A court claim answered 426 `app_outdated` (court device check, 2026-11-19, web #1265): this build is below the server's
   * court minimum, so it can never pair the code. The code itself has not ended: an updated app pairs it again.
   */
  APP_OUTDATED("app-outdated"),

  /**
   * A match's own code's claim answered 409 `court_streamed` (web f06a224b52, owner 2026-12-04): the match's court phone
   * streams it. The code has not ended: it pairs again once the court's switch is off.
   */
  COURT_STREAMED("court-streamed"),
}

/** What names a pairing to JS (plan A's `sameCode`, moved to the pairing): never the token. */
data class PairingName(val code: String, val slot: Int, val tokenTag: String)

data class Unpaired(val reason: UnpairReason, val name: PairingName)

/** What the phone says about itself, read by the glue: the install's id (A9), the app's version, `Build.MODEL`. */
data class PhoneFacts(val phoneId: String, val appVersion: String, val model: String) {
  /**
   * `capture-beat.v1` requires `phone` (16 to 64 characters) and `appVersion` (1 to 40) on every beat,
   * with no null, so a beat cannot repair them: a bad one refuses the pair, before any beat goes.
   */
  fun problems(): List<String> = buildList {
    if (phoneId.characters !in 16..64) add("phone id is not 16 to 64 characters")
    if (appVersion.characters !in 1..40) add("app version is not 1 to 40 characters")
  }
}

/** A court's next streamed match, from a beat's `next` (capture-beat.v1, court stream §5.3): shown, never acted on. */
data class NextMatch(val label: String, val scheduledStartEpochS: Long?)

/**
 * Why the server's automatic start of a court's match was refused: a waiting answer's `autoRefusal` (capture-beat.v1 and
 * capture-descriptor.v1, E2, 2026-11-17), the word the Match Day court card shows. Shown, never acted on, and apart from
 * [Refusal], which is the phone's own `POST start`'s and which the phone's next start clears. The wire is the server's
 * word, carried to JS as written.
 */
enum class AutoRefusal(override val wire: String) : Wire {
  NO_DESTINATION("no_destination"),
  NO_CREDIT("no_credit"),
  NOT_ENTITLED("not_entitled"),
  DESTINATION_IN_USE("destination_in_use"),
  UNAVAILABLE("unavailable"),
  COMPETITION_FROZEN("competition_frozen"),

  /**
   * Court device check (2026-11-19, web #1265): the court's only match in play was stopped by hand (the desk's Stop, this
   * court phone's Stop hold or a handover), so nothing starts it by itself; the desk's Go live or this phone's hold does.
   */
  MATCH_STOPPED("match_stopped");

  companion object {
    /** The answer's `autoRefusal`; anything but one of the contract's words, absent and null included, is no refusal. */
    fun of(value: Any?): AutoRefusal? = entries.firstOrNull { it.wire == value }
  }
}

/**
 * The fields the server sends on every 2xx answer, beat or code (amendment, _Contract shapes_).
 * [pollSeconds] is the server's, unclamped: [BeatCadence] clamps it where it is used.
 */
data class WaitingFields(
  val label: String,
  val venueTimezone: String,
  val scheduledStartEpochS: Long?,
  val autoAllowed: Boolean,
  val destinationName: String?,
  val pollSeconds: Int,
  /** The descriptor's `stage.label` (W28), shown verbatim as the round line; null when none, unreadable or of a kind the contract does not name. Display only. */
  val stageLabel: String? = null,
  /** The match [label] the stage was read with: a stage is only true of that match (the code is stable, so a beat can move the label). */
  val stageFor: String? = null,
  /**
   * The descriptor's `court.name` (court stream spec 2026-11-14 §6.1), on a court code only; null on a fixture's code. A
   * pairing is a court pairing exactly when this is not null, and a malformed court never reads as null: it makes the
   * waiting fields unreadable.
   */
  val courtName: String? = null,
  /** The beat's `next` (court stream §5.3): the court's next streamed match. Display only; null when none or malformed. */
  val next: NextMatch? = null,
  /** The answer's `autoRefusal` (E2): why the server's automatic start of the court's match was refused. Display only; null when none or unknown. */
  val autoRefusal: AutoRefusal? = null,
  /** The answer's `scoreSource` with its `overlayUrl` (Stage A), read by the waiting phase only: once a broadcast opens, [BroadcastDescriptor.scoreOverlay] is the one read; null when either is absent or unreadable. The newest answer's, so a beat replaces the held one and silence clears it. A credential: [ScoreOverlay] prints no URL. */
  val scoreOverlay: ScoreOverlay? = null,
) {
  /**
   * These fields over the ones [held], as a descriptor lands: the venue's zone is the engine's to keep. A beat's answer
   * carries none (D4, read as ""), so an empty zone keeps the one held; any other replaces it. A court the answer
   * names replaces the held one, and silence keeps it, so a court pairing never becomes a fixture's by an answer that
   * omits the court (court stream spec 2026-11-14 §3). A descriptor never carries `next`, so the held one stands. Its
   * [autoRefusal] is the newest word, so it replaces the held one and silence clears it: the server omits it once a start
   * succeeds or is in flight, and on the session shape at Arming.
   */
  fun over(held: WaitingFields): WaitingFields =
    copy(venueTimezone = venueTimezone.ifEmpty { held.venueTimezone }, courtName = courtName ?: held.courtName, next = held.next)

  /**
   * A beat's answer over what is held. The beat carries no `stage` (capture-beat.v1), so the held stage
   * stays while this answer's [label] is the match it was read with, and goes when the label moved: the
   * stable code may now point at the next match, and the old round line would be a wrong fact on the tripod.
   * The beat carries no `court` either, so the held court stays, even when an off-contract beat names one (P1 review
   * M1: the schema bars it on every answer branch); its `next` is the court's next streamed match now, so it replaces
   * the held one, and a beat with none clears it (court stream §5.3). Its [autoRefusal] replaces the held one too, and
   * a beat with none clears it, as [over] has it (E2).
   */
  fun overBeat(held: WaitingFields): WaitingFields {
    val merged = over(held)
    val still = held.stageLabel != null && held.stageFor == label
    return merged.copy(stageLabel = held.stageLabel.takeIf { still }, stageFor = held.stageFor.takeIf { still }, courtName = held.courtName, next = next)
  }

  companion object {
    /** Before the first 2xx: nothing known, and the default cadence (CD38). */
    val UNKNOWN = WaitingFields("", "", null, false, null, BeatCadence.DEFAULT_POLL_S)
  }
}

/**
 * The `pair` intent's payload (amendment, _The engine port_). [token] is the code's `tok`: the
 * Bearer for every call, and a secret. A plain class, so no generated `toString` can print it.
 */
class PairRequest(
  val code: String,
  val slot: Int,
  val token: String,
  val codeUrl: String,
  val heartbeatUrl: String,
  val startUrl: String,
  val language: String,
  val automatic: Boolean,
  val claim: Claim,
  val environment: Environment,
  /** The venue's zone from the code's GET at the scan, which seeds the pairing's; "" when JS sent none. Not a secret. */
  val venueTimezone: String = "",
  /** The round line the scan's GET gave, and the match label it was read with; both or neither. Not a secret. */
  val stageLabel: String? = null,
  val stageMatch: String? = null,
  /**
   * The court's name from the code's GET at the scan, saved with the code (court stream spec 2026-11-14 §6.1); null on a
   * fixture's code. It seeds the pairing's [WaitingFields.courtName], so a cold-start re-pair is a court pairing before
   * any GET. Not a secret. Held to 1 to 80 characters by [problems]: a malformed court refuses the pair, never no court.
   */
  val court: String? = null,
  /** Spec 2026-11-24-capture-tuning §2: the operator's match sound, on unless they turned it off. */
  val matchSound: Boolean = true,
  /** Spec §2: the operator's constant bitrate, off unless they turned it on. */
  val constantBitrate: Boolean = false,
) {
  val name: PairingName
    get() = PairingName(code, slot, TokenTag.of(token))

  /**
   * Every reason this request cannot pair; empty when it can. JS checked the code, the token and the
   * hosts already; native checks again, on the rows JS is held to (`wire/code-vectors.json`, carry G1).
   * The code's URL is exactly its own on the build's host (T16 m1): the adapter's `HttpRequests.code` appends `?slot=` to it as
   * given and sends the Bearer there, so a `#`, a query or another code's path is refused, not read.
   */
  fun problems(): List<String> = buildList {
    if (code.isBlank()) add("code is blank") else if (!CODE.matches(code)) add("code is not 12 characters of the code alphabet")
    if (token.isBlank()) add("token is blank") else if (!TOKEN.matches(token)) add("token is not 22 characters of base64url")
    if (slot < 0) add("slot is below 0")
    if (codeUrl != "https://${environment.seaznHost}$CODE_PATH$code") add("codeUrl is not the code's URL on ${environment.seaznHost}")
    for ((key, url) in listOf("heartbeatUrl" to heartbeatUrl, "startUrl" to startUrl)) {
      if (!Hosts.onSeazn(url, environment)) add("$key is not on ${environment.seaznHost}")
    }
    if (court != null && court.characters !in 1..80) add("court is not 1 to 80 characters")
  }

  /** The token: masked in every line, as plan B's `tok` was. */
  fun secrets(): List<String> = listOf(token).filter { it.isNotBlank() }

  /**
   * The code: masked by value in free text only (M3). No line the machine writes names it, so it is
   * kept out at field level; a short code must never mangle a closed word that happens to contain it.
   */
  fun textSecrets(): List<String> = listOf(code).filter { it.isNotBlank() }

  override fun toString(): String =
    "PairRequest(slot=$slot, token=<${token.length} chars>, claim=${claim.wire}, environment=${environment.wire})"

  private companion object {
    /** `capture-beat.v1`'s `code`: 12 characters of the code alphabet, which has no i, l, o or u. */
    val CODE = Regex("[0-9a-hjkmnp-tv-z]{12}")

    /** `capture-qr.v2`'s `tok`: 16 bytes as base64url, 22 characters. ASCII classes, matched whole. */
    val TOKEN = Regex("[A-Za-z0-9_-]{22}")

    /** The phone API's code path (D3), between the build's Seazn host and the code. */
    const val CODE_PATH = "/api/v1/capture/codes/"
  }
}

/**
 * The pairing's `POST start` asks: only the answer to the ask in flight is acted on. Ids carry across pairings ([Ids.start]).
 * [askedAtMs] is when the last ask was sent (`start-asked`, monotonic). [pending]: that ask got no answer and waits for a
 * beat to confirm it ([START_CONFIRM_MS], N48).
 */
data class StartAsks(
  val nextId: Int = 1,
  val inFlightId: Int? = null,
  val askedAtMs: Long? = null,
  val pending: Boolean = false,
  /** When the one drain retry asks again (owner, 2026-11-25, "Retry once by itself"), on the monotonic clock; null for none. */
  val retryAtMs: Long? = null,
  /** This start is the drain retry, so another Draining is the start failure: once, never a loop. */
  val retried: Boolean = false,
) {
  /** The hold's start is not yet decided: in flight, or pending a beat (N48). Go live says starting and holds once. */
  val awaited: Boolean
    get() = inFlightId != null || pending

  /** A pending start that no beat armed within [START_CONFIRM_MS] of its ask. */
  fun unconfirmed(nowMs: Long): Boolean = pending && askedAtMs != null && nowMs - askedAtMs >= START_CONFIRM_MS

  companion object {
    /**
     * N48 (`_FINDINGS.device.md`): the Seazn-hosted start answered ~10.6 s after the phone sent it, past the client's 8 s
     * (`Http.TIMEOUT_MS`), and had started the broadcast. The owner's ruling (2026-11-23, "Pending until beat"): a start
     * with no answer is not a failure; it stays pending and the beats confirm it. It is the start failure only when no
     * beat has armed the phone this long after `start-asked`.
     */
    const val START_CONFIRM_MS = 20_000L

    /** Past the Retry-After before the drain retry asks, so the server's drain has surely ended (spec 2026-11-25). */
    const val RETRY_MARGIN_MS = 500L
  }
}
