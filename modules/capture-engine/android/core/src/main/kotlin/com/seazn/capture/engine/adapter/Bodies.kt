package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.AutoRefusal
import com.seazn.capture.engine.core.BeatReply
import com.seazn.capture.engine.core.BroadcastDescriptor
import com.seazn.capture.engine.core.CodeAnswer
import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.HeartbeatResponse
import com.seazn.capture.engine.core.Hosts
import com.seazn.capture.engine.core.IngestTarget
import com.seazn.capture.engine.core.IsoTime
import com.seazn.capture.engine.core.Json
import com.seazn.capture.engine.core.NextMatch
import com.seazn.capture.engine.core.ProofAnswer
import com.seazn.capture.engine.core.RealtimeGrant
import com.seazn.capture.engine.core.Refusal
import com.seazn.capture.engine.core.RtmpsTarget
import com.seazn.capture.engine.core.ScoreOverlay
import com.seazn.capture.engine.core.ScoreSource
import com.seazn.capture.engine.core.ScoreUpdates
import com.seazn.capture.engine.core.ServerDelivery
import com.seazn.capture.engine.core.ServerWord
import com.seazn.capture.engine.core.SponsorProof
import com.seazn.capture.engine.core.SrtTarget
import com.seazn.capture.engine.core.StartAnswer
import com.seazn.capture.engine.core.Transport
import com.seazn.capture.engine.core.WaitingFields
import com.seazn.capture.engine.core.characters
import java.util.Base64

/**
 * The server's bodies, read where they are acted on (amendment, _Who reads what_): GET code's session
 * shape, a beat's answer and `POST start`'s answer, as the web published them (capture-descriptor.v1,
 * capture-beat.v1 and capture-start.v1, web 7e75fd4a7). `cred` is read here and nowhere else, and only
 * onto the ingest host ([Hosts.onIngest]). Never throws.
 *
 * What the engine echoes or branches on is held to the schema: every sid matches the schema's uuid
 * pattern (the core echoes it on every beat, and the server refuses any other with a 422), and every
 * word is one of the schema's closed set, or null. Every bound the schema states is held too, lengths
 * in characters (code points, as JSON Schema counts them); what it cannot state, the engine judges
 * (`SessionConfig.problems`). A problem names a field, never a value: the record may carry it.
 *
 * A 2xx whose body is no JSON object is not the server's (I1): a captive portal's sign-in page at the
 * ground, or a body cut short. It is no answer at all — transient on the code, the beat and the start —
 * never a bad config and never the server's word. A JSON object that breaks a rule is the server's.
 *
 * The same holds for a status that ends something (X1): a 401 forgets the code, a 404 refuses S and a
 * 410 ends the held broadcast, so each is read only from the server's refusal (`$defs.refusal`, which
 * the server always sends), and a 401 or 404 only from the one naming it. An edge's page, an empty body,
 * no `code` or another word under any of them is no answer, and ends nothing.
 */
object Bodies {
  private val OPEN = setOf("warming", "live")

  /** capture-beat.v1 `$defs.answer`'s states. */
  private val BEAT_STATES = setOf("waiting", "go-live", "live", "over", "replaced", "taken")

  /** `startedBy` on a beat's `go-live` and a start's `already_live`. */
  private val STARTED_BY = setOf("organiser", "automatic", "operator")

  /** The server's `endReason`, one vocabulary for the beat and the descriptor. */
  private val END_REASONS = setOf("stopped", "auto_stopped", "no_inbound_timeout", "target_rejected", "max_duration", "phone_lost", "failed")

  /**
   * `POST start` statuses that fail the start whatever their `code` (amendment, the answer table; D7,
   * D18): 404 `not_a_stream_code`, 422 `invalid` and 429 `rate_limited`. A 5xx fails it too. A start is
   * the operator's to try again: no Retry-After, but for a 503 `unavailable`'s ([start], [DRAINING]). A 401 is not here: the server's `code_ended` ends the
   * code (D5), and any other 401 fails the start (X1).
   */
  private val START_FAILS = setOf(404, 422, 429)

  /** capture-start.v1 (web #1301): the 503 whose `code` and Retry-After say the phone's own session is still ending. */
  private const val DRAINING = 503

  /** Why a 2xx is no answer: its body is no JSON object. A literal, never the body: the record carries it. */
  private const val NOT_JSON = "not-json"

  /**
   * X1: the statuses that end something, each with the one word that says so (amendment, the answer
   * table): a 401 forgets the code, a 404 refuses S, a 426 leaves a court pairing this build cannot hold (court
   * device check, 2026-11-19, web #1265: a claim from a build below the server's court minimum), and a 409
   * `court_streamed` refuses a match's own code while its court's phone streams it (web f06a224b52, owner 2026-12-04). A 410 ends the held
   * broadcast and delivers a stopped record (N1); neither route sends one (ask 8), so it names no word (null): any
   * refusal's will do, and an `endReason` alone is none. A start's 404 and 410 end nothing, so a start holds only its
   * 401 to this.
   */
  private val ENDING: Map<Int, String?> = mapOf(401 to "code_ended", 404 to "not_a_stream_code", 410 to null, 426 to "app_outdated")

  /**
   * A beat's [ENDING], plus the one status only a claim beat gets: a 409 `court_streamed` (web f06a224b52, owner
   * 2026-12-04). The descriptor's GET never answers it, so a code's 409 stays the plain status it was.
   */
  private val BEAT_ENDING: Map<Int, String?> = ENDING + (409 to "court_streamed")

  /** Why a 401, 404, 409, 410 or 426 is no answer: its body is not the server's refusal. A literal, never the body. */
  private const val NOT_REFUSAL = "not-refusal"

  /** capture-descriptor.v1's bounds. Lengths are in characters (code points). */
  private val LABEL = 1..200
  private val ZONE = 1..64
  private val DESTINATION = 1..80

  /** capture-descriptor.v1 `court.name` (court stream §6.1): 1 to 80 characters, in code points. */
  private val COURT = 1..80

  /** capture-beat.v1 `next.label` (court stream §5.3): 1 to 200 characters, in code points. */
  private val NEXT_LABEL = 1..200

  /** capture-descriptor.v1 `stage.label`: 1 to 40 characters, in code points. */
  private val STAGE_LABEL = 1..40
  private val POLL = 5..300
  private val HOLD = 1..999

  /**
   * `stage.role.kind`'s values (R-F20): the contract's description lists them and calls the string OPEN, and says
   * consumers show nothing for any other. `wire/stage-kinds.json` is the authority; BodiesTest holds this set to it
   * and `stageKinds.test.ts` holds the file to the contract. Internal for that test.
   */
  internal val STAGE_KINDS =
    setOf(
      "round_of", "quarter_final", "semi_final", "final", "winners_final", "losers_round", "losers_final", "grand_final",
      "grand_final_reset", "third_place", "qualifier1", "eliminator", "qualifier2", "rung", "plain_round",
    )

  /** The schemas' integer ceiling, JS's largest safe integer (2^53 - 1). */
  private const val MAX_SAFE = 9_007_199_254_740_991L

  /**
   * The one SRT shape the platform connects: `srt://host:port` and nothing after (it reads the URL with
   * `java.net.URI` and composes the query itself). The host is [Hosts.onIngest]'s to judge; the scheme's
   * letters are ASCII, both cases listed, as [Hosts] lists them.
   */
  private val SRT_URL = Regex("[Ss][Rr][Tt]://[^/?#@:]+:([0-9]{1,5})")

  /** The sid's `pattern` in all three schemas, ASCII classes spelled out, matched whole. */
  private val UUID =
    Regex(
      "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}" +
        "|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff"
    )

  /** HTTP's delay-seconds: ASCII digits. Kotlin's `toIntOrNull` alone also reads a sign and fullwidth digits. */
  private val DIGITS = Regex("[0-9]+")

  /**
   * capture-beat.v1 `$defs.answer`: the states the waiting fields are required on. On `replaced` and `taken`
   * they are optional, so a body that sends none of [WAITING_KEYS] owes none.
   */
  private val WAITING_OWED = setOf("waiting", "go-live", "live", "over")

  /** A beat's states that are no longer this pairing's: no grant is read from them (design §2.1). */
  private val NOT_OURS = setOf("replaced", "taken")

  /** A beat's states that tell the phone to publish: T46's facts ride only these. */
  private val PUBLISH = setOf("go-live", "live")

  /** The waiting fields' keys, in the order [read] judges them: the first refused is the one named. */
  private val WAITING_KEYS = listOf("label", "autoAllowed", "pollSeconds", "venueTimezone", "scheduledStart", "destinationName")

  /** Final review I-2b: the waiting fields, or the first one refused: a field name, never its value. */
  private data class WaitingRead(val fields: WaitingFields?, val unreadable: String?)

  /** A field the schema lets be absent or null: [Absent], its [Value], or [Bad] (the wrong type, or out of bounds). */
  private sealed interface Field<out T> {
    data object Absent : Field<Nothing>

    data object Bad : Field<Nothing>

    data class Value<T>(val value: T) : Field<T>
  }

  /**
   * The waiting fields of a 2xx, beat or code. A field absent or null where the schema allows it is
   * null; a field of the wrong type, or outside the schema's bounds, makes the whole null. `scoreSource` and
   * `overlayUrl` are read together by [scoreOverlay] (Stage A) and are never a reason to refuse an
   * answer. D4: a beat's answer has no `venueTimezone`, so it is
   * not required, and absent is "" (the engine keeps the zone it holds). `scheduledStart` is omitted by
   * the descriptor and null on a beat: both are null.
   */
  fun waiting(fields: Map<String, Any?>, env: Environment): WaitingFields? = read(fields, env).fields

  /**
   * [waiting], naming the first field refused (final review I-2b). Each field is judged in [WAITING_KEYS]' order, then
   * `court`, which only a court code's descriptor sends and so is no waiting key a beat owes. A malformed `court` is
   * refused, never read as no court (court stream spec 2026-11-14 §3: a fixture-style Stop would unlink the court).
   * `next` is display only, so it is read last and never refuses the answer, and so is `autoRefusal` (E2): an unknown
   * word, a null or a non-string is no refusal (the contract: "The phone reads an unknown word as no refusal").
   */
  private fun read(fields: Map<String, Any?>, env: Environment): WaitingRead {
    fun unreadable(field: String) = WaitingRead(null, field)
    val label = text(fields["label"], LABEL) ?: return unreadable("label")
    val auto = fields["autoAllowed"] as? Boolean ?: return unreadable("autoAllowed")
    val poll = WireValues.int(fields["pollSeconds"])?.takeIf { it in POLL } ?: return unreadable("pollSeconds")
    val zone = optional(fields["venueTimezone"]) { text(it, ZONE) }
    val start = optional(fields["scheduledStart"]) { epoch -> whole(epoch)?.takeIf { it in 1..MAX_SAFE } }
    val destination = optional(fields["destinationName"]) { text(it, DESTINATION) }
    val court = optional(fields["court"]) { text((it as? Map<*, *>)?.get("name"), COURT) }
    val optionals = listOf("venueTimezone" to zone, "scheduledStart" to start, "destinationName" to destination, "court" to court)
    optionals.firstOrNull { it.second is Field.Bad }?.let { return unreadable(it.first) }
    val stage = stageLabel(fields["stage"])
    val waiting = WaitingFields(label, zone.orNull() ?: "", start.orNull(), auto, destination.orNull(), poll, stage, stage?.let { label })
    val shown = waiting.copy(courtName = court.orNull(), next = nextMatch(fields["next"]), autoRefusal = AutoRefusal.of(fields["autoRefusal"]), scoreOverlay = scoreOverlay(fields))
    return WaitingRead(shown, null)
  }

  /**
   * Stage A: `scoreSource` with `overlayUrl`, on every waiting, session and beat answer that carries them. Present only
   * when both are: an unknown or missing source, or a URL that is no string, is no overlay and never makes an answer
   * unreadable. An empty URL is still read: the overlay policy refuses it, so the operator is told. The one reader for the
   * descriptor and the beat alike (AGENTS §4); the URL is a credential and is never named in a refusal.
   */
  private fun scoreOverlay(fields: Map<String, Any?>): ScoreOverlay? {
    val source = ScoreSource.of(fields["scoreSource"] as? String) ?: return null
    val url = fields["overlayUrl"] as? String ?: return null
    return ScoreOverlay(source, url)
  }

  /**
   * capture-beat.v1 `next` (court stream §5.3): `label` of 1 to 200 characters (code points) and `scheduledStart`, epoch
   * seconds from 1 or null, both required. Display only, so any defect is no next, and never makes the answer
   * unreadable. A key the phone does not use is ignored, as every reader here ignores one.
   */
  private fun nextMatch(value: Any?): NextMatch? {
    val next = value as? Map<*, *> ?: return null
    val label = text(next["label"], NEXT_LABEL) ?: return null
    if (!next.containsKey("scheduledStart")) return null
    val start = next["scheduledStart"] ?: return NextMatch(label, null)
    return whole(start)?.takeIf { it in 1..MAX_SAFE }?.let { NextMatch(label, it) }
  }

  /**
   * capture-descriptor.v1 `stage` (W28): its `label`, shown verbatim, 1 to 40 characters in code points, but only
   * when `role.kind` is one the contract names ([STAGE_KINDS]); an unknown kind, no `role` or a kind that is not a
   * string shows no line, even with a good label (R-F20). Display only, so anything else, a null, a non-object, a
   * label of 0 or over 40, is no stage and never makes the waiting fields unreadable; that is why `stage` is not in
   * [WAITING_KEYS]. `code`, `role.n`, `role.entrants` and `pool` are not read: the server renders the whole line.
   */
  private fun stageLabel(value: Any?): String? {
    val stage = value as? Map<*, *> ?: return null
    val kind = (stage["role"] as? Map<*, *>)?.get("kind") as? String ?: return null
    if (kind !in STAGE_KINDS) return null
    return (stage["label"] as? String)?.takeIf { it.characters in STAGE_LABEL }
  }

  /** A beat's waiting fields, and the field refused when the body owed them ([WAITING_OWED], or any sent). */
  private fun beatWaiting(fields: Map<String, Any?>, state: String?, env: Environment): WaitingRead {
    val read = read(fields, env)
    val owed = state in WAITING_OWED || WAITING_KEYS.any(fields::containsKey)
    return if (owed) read else read.copy(unreadable = null)
  }

  fun code(status: Int, body: String, retryAfterS: Int?, env: Environment): CodeAnswer {
    if (status !in 200..299) {
      val fields = obj(body)
      if (unconfirmed(status, fields)) return CodeAnswer.Unreachable(notRefusal(status))
      val endReason = if (status == 410) word(fields?.get("endReason"), END_REASONS) else null
      return CodeAnswer.Status(status, retryAfterS.takeIf { status == 429 }, endReason)
    }
    val fields = obj(body) ?: return CodeAnswer.Unreachable(NOT_JSON)
    val state = fields["state"] as? String ?: return CodeAnswer.Unreadable("state")
    if (state == "waiting") return waiting(fields, env)?.let { CodeAnswer.Waiting(it) } ?: CodeAnswer.Unreadable("waiting")
    val sid = uuid(fields["sid"]) ?: return CodeAnswer.Unreadable("sid")
    return when {
      state in ServerWord.OVER_STATES -> CodeAnswer.Over(sid, word(fields["endReason"], END_REASONS))
      state !in OPEN -> CodeAnswer.Unreadable("state")
      fields["cred"] == null -> CodeAnswer.NotCurrent(sid)
      else -> open(sid, state, fields, env)
    }
  }

  private fun open(sid: String, state: String, fields: Map<String, Any?>, env: Environment): CodeAnswer {
    val cred = fields["cred"] as? Map<*, *> ?: return CodeAnswer.Unreadable("cred")
    val srt = cred["srt"]?.let { srt(it) ?: return CodeAnswer.Unreadable("cred.srt") }
    val rtmps = rtmps(cred["rtmps"]) ?: return CodeAnswer.Unreadable("cred.rtmps")
    // A18: SRT may be absent only with RTMPS preferred.
    val (primary, fallback) =
      when {
        fields["preferred"] == "rtmps" -> rtmps to srt
        fields["preferred"] == "srt" && srt != null -> srt to rtmps
        else -> return CodeAnswer.Unreadable("preferred")
      }
    if (!Hosts.onIngest(rtmps.url, "rtmps") || (srt != null && !Hosts.onIngest(srt.url, "srt"))) return CodeAnswer.ForeignIngest(sid)
    if (srt != null && !srtShaped(srt.url)) return CodeAnswer.Unreadable("cred.srt")
    val holds = holds(fields["holdWindowSeconds"])
    if (listOfNotNull(primary, fallback).any { it.transport !in holds }) return CodeAnswer.Unreadable("holdWindowSeconds")
    return broadcast(sid, state, Pair(primary, fallback), holds, fields, env)
  }

  /** The rest of an open session shape, once its targets are judged. */
  private fun broadcast(
    sid: String,
    state: String,
    targets: Pair<IngestTarget, IngestTarget?>,
    holds: Map<Transport, Int>,
    fields: Map<String, Any?>,
    env: Environment,
  ): CodeAnswer {
    val descriptor =
      BroadcastDescriptor(
        primary = targets.first,
        fallback = targets.second,
        holdWindowSeconds = holds,
        playbackUrl = filled(fields["playbackUrl"]) ?: return CodeAnswer.Unreadable("playbackUrl"),
        // Shown, never acted on: outside the schema's 1 to 200 characters it is "", and the broadcast still opens.
        label = text(fields["label"], LABEL) ?: "",
        maxDurationMinutes = WireValues.int(fields["maxDurationMinutes"])?.takeIf { it >= 1 } ?: return CodeAnswer.Unreadable("maxDurationMinutes"),
        // A closed set: any other word is "", which the snapshot crosses as null, for this field alone.
        scoreUpdates = ScoreUpdates.of(fields["scoreUpdates"] as? String)?.wire ?: "",
        scoreOverlay = scoreOverlay(fields),
        // `warmingDeadline` is not read (S6): the server ends a warming session itself and says so on a beat.
      )
    val waiting = read(fields, env)
    return CodeAnswer.Open(sid, state, descriptor, waiting.fields, waiting.unreadable)
  }

  /**
   * Any status. A 2xx's body is the answer, unless it is no JSON object: then it is no answer (I1),
   * counted failed, so the claim and the stopped record ride the next beat. So is a 401 or 404 that is
   * not the server's refusal naming it, or a 410 that is not the server's refusal (X1, N1). A 410's
   * refusal carries its `endReason`, and only a 429 keeps Retry-After.
   */
  fun beat(status: Int, body: String, retryAfterS: Int?, env: Environment): HeartbeatResponse {
    val fields = obj(body)
    if (fields == null && status in 200..299) return HeartbeatResponse.Failed(NOT_JSON)
    if (unconfirmed(status, fields, BEAT_ENDING)) return HeartbeatResponse.Failed(notRefusal(status))
    val state = word(fields?.get("state"), BEAT_STATES)
    val waiting = fields?.let { beatWaiting(it, state, env) }
    val reply =
      BeatReply(
        state = state,
        sid = uuid(fields?.get("sid")),
        startedBy = word(fields?.get("startedBy"), STARTED_BY),
        endReason = word(fields?.get("endReason"), END_REASONS),
        waiting = waiting?.fields,
        // Only a 2xx's waiting fields land (the machine's rule), so only a 2xx's refused one is named.
        waitingUnreadable = waiting?.unreadable?.takeIf { status in 200..299 },
        // Design §2.1: never on replaced or taken, which are no longer this pairing's (the web omits it there anyway).
        realtime = if (status in 200..299 && state !in NOT_OURS) realtime(fields?.get("realtime")) else null,
        // T46: on go-live and live only, the two answers that tell the phone to publish.
        delivery = if (status in 200..299 && state in PUBLISH) delivery(fields?.get("delivery")) else null,
      )
    return HeartbeatResponse.Answered(status, reply, retryAfterS.takeIf { status == 429 })
  }

  /**
   * By status and `code`. A refusal's line is its `code`'s, never its status's (amendment §2): any
   * other 4xx with a `code` is [Refusal.of]'s, so an unknown one is [Refusal.UNKNOWN], "Can't go live —
   * ask the organiser", its `message` for the record. A 503 `unavailable` with a [retryAfterS] inside
   * [StartAnswer.Draining.RETRY_AFTER_S] is the phone's own session still ending (web #1301); any other 503 fails.
   */
  fun start(status: Int, body: String, retryAfterS: Int? = null): StartAnswer {
    val fields = obj(body)
    val code = fields?.get("code") as? String
    val sid = uuid(fields?.get("sid"))
    val failed = StartAnswer.Failed("$status")
    val drainS = retryAfterS?.takeIf { status == DRAINING && code == "unavailable" && it in StartAnswer.Draining.RETRY_AFTER_S }
    return when {
      status in 200..299 -> if (fields == null) StartAnswer.Failed(NOT_JSON) else sid?.let { StartAnswer.Started(it) } ?: failed
      status == 401 -> if (unconfirmed(status, fields)) StartAnswer.Failed(notRefusal(status)) else StartAnswer.CodeEnded
      status == 409 && code == "already_live" -> sid?.let { StartAnswer.AlreadyLive(it, word(fields?.get("startedBy"), STARTED_BY)) } ?: failed
      status == 409 && code == "replaced" -> StartAnswer.Replaced
      drainS != null -> StartAnswer.Draining(drainS)
      status in START_FAILS -> failed
      status in 400..499 && code != null -> StartAnswer.Refused(Refusal.of(code), fields?.get("message") as? String)
      else -> failed
    }
  }

  /** capture-scoring-link.v1 `$defs.ok.url`: the server's https origin, `/score/`, and `dl_` with 43 base64url characters. */
  private val SCORING_URL = Regex("https://[^/]+/score/dl_[A-Za-z0-9_-]{43}")

  /** capture-scoring-link.v1 `$defs.ok.label`, in code points. */
  private val SCORING_LABEL = 1..200

  /**
   * A tap's answer (spec §10, web ask W27). By status and `code`, like [start]: a 401 or 404 only from the
   * server's refusal naming it (X1), so a captive portal's page is unavailable, never "code ended". A 2xx is
   * a link only when its `url` is exactly the contract's shape on the build's own Seazn host: anything else
   * is no link and is never shown as a QR. The URL is a credential, so nothing here prints it.
   */
  fun scoringLink(status: Int, body: String, retryAfterS: Int?, env: Environment): ScoringLinkAnswer {
    val fields = obj(body)
    val code = fields?.get("code") as? String
    val none = ScoringLinkAnswer.Refused("unavailable", null)
    return when {
      status in 200..299 -> {
        val url = (fields?.get("url") as? String)?.takeIf { SCORING_URL.matches(it) && Hosts.onSeazn(it, env) }
        // The match's label is display only: a bad one is no label, never a refused link.
        url?.let { ScoringLinkAnswer.Link(it, text(fields?.get("label"), SCORING_LABEL)) } ?: none
      }
      // Court stream §5.6: keyed on the code for any 4xx, before 401 and 404 read as the code's end.
      status in 400..499 && code == "no_match" -> ScoringLinkAnswer.Refused("no_match", null)
      status == 401 || status == 404 -> if (unconfirmed(status, fields)) none else ScoringLinkAnswer.Refused("code_ended", null)
      status == 409 && code == "replaced" -> ScoringLinkAnswer.Refused("replaced", null)
      status == 409 && code == "match_finished" -> ScoringLinkAnswer.Refused("match_finished", null)
      status == 402 && code == "not_entitled" -> ScoringLinkAnswer.Refused("not_entitled", null)
      status == 429 && code == "rate_limited" -> ScoringLinkAnswer.Refused("rate_limited", retryAfterS)
      else -> none
    }
  }

  /**
   * A sponsor proof's answer (capture-sponsor-proof.v1, web e85a504bca): by status, then `result`. 201 `stored` and 200
   * `resent` are done; any other 2xx (a captive portal's page, another `result`, the right word on the wrong status) is
   * not this route's answer and is retried. Every 4xx but 429 is final whatever its word, as the contract says (a word
   * the phone does not know is read by its status alone). A 429 is retried after its [retryAfterS]; a 5xx and anything
   * else is retried on the backoff alone. Reads no `message` and never throws.
   */
  fun sponsorProof(status: Int, body: String, retryAfterS: Int?): ProofAnswer {
    val result = obj(body)?.get("result")
    return when {
      status == PROOF_STORED && result == "stored" -> ProofAnswer.Stored
      status == PROOF_RESENT && result == "resent" -> ProofAnswer.Resent
      status == RATE_LIMITED -> ProofAnswer.Retry(status, retryAfterS)
      status in 400..499 -> ProofAnswer.Refused(status)
      else -> ProofAnswer.Retry(status, null)
    }
  }

  private const val PROOF_STORED = 201
  private const val PROOF_RESENT = 200
  private const val RATE_LIMITED = 429

  /**
   * A sponsor proof's request body (capture-sponsor-proof.v1, web e85a504bca): the contract's seven keys exactly, in its
   * order. [SponsorProof.capturedAtEpochMs] as ISO-8601 UTC with milliseconds; the picture as standard base64 with no
   * line break (the route refuses one: Android's `NO_WRAP`; `java.util.Base64`'s basic encoder never wraps), or null.
   * The tok is never in it: it rides `Authorization: Bearer` alone ([HttpRequests.sponsorProof]).
   */
  fun sponsorProofBody(proof: SponsorProof): String =
    Json.obj(
      listOf(
        "sid" to proof.sid,
        "momentId" to proof.momentId,
        "capturedAt" to IsoTime.utc(proof.capturedAtEpochMs),
        "inVideoAtCapture" to proof.inVideoAtCapture,
        "onAirMs" to proof.onAirMs,
        "inVideoMs" to proof.inVideoMs,
        "image" to proof.image?.let { Base64.getEncoder().encodeToString(it.jpeg) },
      ),
    )

  /**
   * The nudge channel's origin (design §2.1): `https://host[:port]`, one trailing slash allowed, nothing else. The
   * socket's URL is built from it (`wss://`), so a path, a query or userinfo is no grant, never a URL taken as given.
   * ASCII spelled out, scheme in both cases, as [Hosts] spells them.
   */
  private val REALTIME_ORIGIN = Regex("([Hh][Tt][Tt][Pp][Ss]://[A-Za-z0-9.-]+(:[0-9]{1,5})?)/?")

  /** The anon key rides the socket's query, so it is held to characters that need no encoding (a JWT's, or a key's). */
  private val REALTIME_KEY = Regex("[A-Za-z0-9._-]{1,4096}")

  /** `capture:{pairing}`: the family the phone joins, and an id of the characters a uuid is written in. */
  private val CAPTURE_TOPIC = Regex("capture:[A-Za-z0-9_-]{1,128}")

  /** A token past this is no token: a JWT is a few hundred characters. */
  private const val TOKEN_MAX = 8_192

  /**
   * A beat answer's `realtime` (design 2026-11-24 §2.1; vendored at web 55d5bcc87d), or null: absent, null or any
   * member out of shape is no grant, and never refuses the answer. Whether it has expired is the core's to judge, on
   * its own clock. Never throws.
   */
  fun realtime(value: Any?): RealtimeGrant? {
    val map = value as? Map<*, *> ?: return null
    val url = (map["url"] as? String)?.let { REALTIME_ORIGIN.matchEntire(it) }?.groupValues?.get(1) ?: return null
    val apikey = (map["apikey"] as? String)?.takeIf { REALTIME_KEY.matches(it) } ?: return null
    val topic = (map["topic"] as? String)?.takeIf { CAPTURE_TOPIC.matches(it) } ?: return null
    val token = (map["token"] as? String)?.takeIf { it.isNotEmpty() && it.length <= TOKEN_MAX } ?: return null
    val expires = whole(map["expiresAt"])?.takeIf { it in 1..MAX_SAFE } ?: return null
    return RealtimeGrant(url, apikey, topic, token, expires)
  }

  /**
   * T46's `delivery` (capture-beat.v1, vendored at web 55d5bcc87d), or null when nothing in it is
   * known. Each member alone: an unknown word or an integer outside 0 to 2^53 - 1 is not known, and never refuses the
   * answer. Never throws.
   */
  fun delivery(value: Any?): ServerDelivery? {
    val map = value as? Map<*, *> ?: return null
    fun count(key: String) = whole(map[key])?.takeIf { it in 0..MAX_SAFE }
    val read =
      ServerDelivery(
        relayOutput = word(map["relayOutput"], ServerDelivery.RELAY_OUTPUT),
        programmePhase = word(map["programmePhase"], ServerDelivery.PROGRAMME_PHASE),
        fps = count("fps"),
        kbps = count("kbps"),
        cameraIngest = word(map["cameraIngest"], ServerDelivery.INGEST),
        programmeIngest = word(map["programmeIngest"], ServerDelivery.INGEST),
      )
    return read.takeUnless { it.empty }
  }

  /** Whole seconds, 0 or more; an HTTP-date or anything else is no value (the engine uses its own cadence). */
  fun retryAfter(header: String?): Int? = header?.trim()?.takeIf { DIGITS.matches(it) }?.toIntOrNull()

  @Suppress("UNCHECKED_CAST")
  private fun obj(body: String): Map<String, Any?>? =
    try {
      JsonReader.parse(body) as? Map<String, Any?>
    } catch (_: JsonReader.Malformed) {
      null
    }

  /** X1: [status] ends something, and [fields] is not the server's refusal: no `code`, or not the word [ENDING] names. */
  private fun unconfirmed(status: Int, fields: Map<String, Any?>?, ending: Map<Int, String?> = ENDING): Boolean {
    if (status !in ending) return false
    val code = fields?.get("code") as? String ?: return true
    return ending[status]?.let { it != code } ?: false
  }

  private fun notRefusal(status: Int): String = "$status-$NOT_REFUSAL"

  private fun uuid(value: Any?): String? = (value as? String)?.takeIf { UUID.matches(it) }

  private fun word(value: Any?, words: Set<String>): String? = (value as? String)?.takeIf { it in words }

  /** A JSON number a Long holds exactly; a fraction, a number past Long's edges or anything else is null. */
  private fun whole(value: Any?): Long? = (value as? Double)?.let { d -> d.toLong().takeIf { it.toDouble() == d } }

  /** [Field.Absent] when [value] is absent or null; [read]'s value; or [Field.Bad] when [read] refuses it. */
  private inline fun <T : Any> optional(value: Any?, read: (Any) -> T?): Field<T> =
    if (value == null) Field.Absent else read(value)?.let { Field.Value(it) } ?: Field.Bad

  private fun <T> Field<T>.orNull(): T? = (this as? Field.Value<T>)?.value

  /** A string of [length] characters (code points, as JSON Schema counts them), or null. */
  private fun text(value: Any?, length: IntRange): String? = (value as? String)?.takeIf { it.characters in length }

  /** A string the schema requires to be non-empty (`minLength: 1`); empty is none. */
  private fun filled(value: Any?): String? = (value as? String)?.takeIf { it.isNotEmpty() }

  private fun srtShaped(url: String): Boolean = SRT_URL.matchEntire(url)?.groupValues?.get(1)?.toInt() in 1..65_535

  private fun srt(value: Any?): SrtTarget? {
    val map = value as? Map<*, *> ?: return null
    return SrtTarget(
      filled(map["url"]) ?: return null,
      filled(map["streamId"]) ?: return null,
      filled(map["passphrase"]) ?: return null,
      WireValues.int(map["latencyMs"])?.takeIf { it >= 1 } ?: return null,
    )
  }

  private fun rtmps(value: Any?): RtmpsTarget? {
    val map = value as? Map<*, *> ?: return null
    return RtmpsTarget(filled(map["url"]) ?: return null, filled(map["streamKey"]) ?: return null)
  }

  /** The windows within the schema's 1 to 999 s. Any other is no window, so a transport offered without one is refused. */
  private fun holds(value: Any?): Map<Transport, Int> {
    val map = value as? Map<*, *> ?: return emptyMap()
    return Transport.entries.mapNotNull { t -> WireValues.int(map[t.wire])?.takeIf { it in HOLD }?.let { t to it } }.toMap()
  }
}
