package com.seazn.capture.engine.core

/**
 * One sponsor card's proof (capture-sponsor-proof.v1, spec §7.2), as `ProofQueue` posts it: the broadcast held when the
 * card went on air ([sid]), the card's [momentId], the wall clock at its card-on ([capturedAtEpochMs]), whether that
 * frame's score went into the encoder ([inVideoAtCapture]), its time on air ([onAirMs], at most
 * [ProofPolicy.CARD_MAX_MS]) and how much of it the score was in the video ([inVideoMs], at most [onAirMs]), and the
 * score layer's picture, or null when the capture failed. In memory only; [toString] prints [image] masked, as
 * [ScoreLayerPicture] prints itself.
 */
data class SponsorProof(
  val sid: String,
  val momentId: String,
  val capturedAtEpochMs: Long,
  val inVideoAtCapture: Boolean,
  val onAirMs: Long,
  val inVideoMs: Long,
  val image: ScoreLayerPicture?,
)

/** What [ProofPolicy] hears. Health words never reach it (spec §6.3, cross-check I4): a stale page closes no card. */
sealed interface ProofEvent {
  /** The broadcast held now and who draws its score, from its descriptor; a null sid when none is held. */
  data class Held(val sid: String?, val source: ScoreSource?) : ProofEvent

  /** The page's `card-on:<momentId>` (`PageSignal.CardOn`). */
  data class CardOn(val momentId: String) : ProofEvent

  /** The page's `card-off:<momentId>` (`PageSignal.CardOff`). */
  data class CardOff(val momentId: String) : ProofEvent

  /**
   * The reader's answer to a capture [ticket]: the [picture], or null when it failed; whether that frame's score went
   * into a streaming encoder output ([inVideoAtCapture]); and the GL thread's time for it ([glMs], whole ms).
   */
  data class Picture(val ticket: Long, val picture: ScoreLayerPicture?, val inVideoAtCapture: Boolean, val glMs: Long?) : ProofEvent

  /** At least once a second while a card is open or a capture is waiting. */
  data object Tick : ProofEvent
}

/** monoMs: the core's monotonic clock; wallMs: its wall clock; inVideoTotalMs: ScoreFrames' running total (Task 5). */
data class ProofClock(val monoMs: Long, val wallMs: Long, val inVideoTotalMs: Long)

/**
 * One decision: a capture to ask for on the next frame, by its ticket ([capture], else null); the proofs now complete,
 * for the queue ([ready]); and the record lines, `sponsor-proof {result: captured|no-picture}` alone.
 */
data class ProofOut(val capture: Long?, val ready: List<SponsorProof>, val lines: List<RecordEntry>)

/** Part of [ProofState], opaque to callers: a card on air ([times] null) or closed and waiting for its picture ([shot] null). */
data class ProofCard(
  val ticket: Long,
  val sid: String,
  val momentId: String,
  /** Its card-on on the monotonic clock: on-air counts from here, and so does its capture's [ProofPolicy.CAPTURE_WITHIN_MS]. */
  val onMs: Long,
  /** ScoreFrames' total at its card-on: in-video is the total's growth from here. */
  val inVideoBase: Long,
  val capturedAtEpochMs: Long,
  val times: Times? = null,
  val shot: Shot? = null,
) {
  data class Times(val onAirMs: Long, val inVideoMs: Long)

  data class Shot(val image: ScoreLayerPicture?, val inVideoAtCapture: Boolean)
}

/** The policy's memory, opaque to callers: hand back what the last call returned. */
data class ProofState(
  internal val heldSid: String? = null,
  internal val source: ScoreSource? = null,
  /** Oldest first; at most one open. */
  internal val cards: List<ProofCard> = emptyList(),
  /** The last ticket asked for: tickets count up from 1 for the state's life, never reused. */
  internal val lastTicket: Long = 0,
)

/**
 * Sponsor airtime (spec §6.4.1, §6.3, §6.6, §8): a sponsor card's times and its one capture. Pure: the clocks are the
 * caller's ([ProofClock]); the caller asks the reader for each [ProofOut.capture], hands its answer back as
 * [ProofEvent.Picture], queues each [ProofOut.ready] and ticks at least once a second.
 *
 * - **Who.** A card opens only while a broadcast is held and its score is the phone's ([ScoreSource.PHONE]).
 * - **One card** (§6.6). A card-on for the open card is nothing: no second capture, no time restarted, so a correction
 *   or the page's resync is one card. A card-on for another closes the open card now, then opens the new one.
 * - **Close.** Its card-off, another card-on, [CARD_MAX_MS] on air, or another sid held (or none). A card-off for any
 *   other id is nothing. On air is the monotonic span, at most [CARD_MAX_MS]; in video is ScoreFrames' growth over it,
 *   0 to on air. Nothing about the page's health closes a card (I4): a stale page stops ScoreFrames once the score is
 *   removed, and that is all.
 * - **Capture.** Each opened card asks for one capture, by a ticket; no answer in [CAPTURE_WITHIN_MS] is no picture,
 *   and a late or unknown answer is ignored. A card is ready once closed and its picture resolved.
 *
 * Every event first applies the clock's bounds (the 60 s cap, the 500 ms), so a late tick or an answer past its bound
 * reads exactly as a timely tick would have. A transition table, exempt from the function-length rule (AGENTS §12).
 */
object ProofPolicy {
  /** A card with no card-off closes this long after its card-on (spec §6.4.1; the server's cap on `onAirMs`). */
  const val CARD_MAX_MS = 60_000L

  /** A capture unanswered this long is no picture, never retried (spec §6.4, heat). */
  const val CAPTURE_WITHIN_MS = 500L

  fun initial(): ProofState = ProofState()

  fun on(s: ProofState, event: ProofEvent, clock: ProofClock): Pair<ProofState, ProofOut> {
    val (bounded, said) = bounds(s, clock)
    val (next, capture, lines) =
      when (event) {
        is ProofEvent.Held -> Step(held(bounded, event, clock))
        is ProofEvent.CardOn -> cardOn(bounded, event.momentId, clock)
        is ProofEvent.CardOff ->
          Step(if (bounded.open()?.momentId == event.momentId) bounded.closeOpen(clock) else bounded)
        is ProofEvent.Picture -> picture(bounded, event)
        ProofEvent.Tick -> Step(bounded)
      }
    val (ready, waiting) = next.cards.partition { it.times != null && it.shot != null }
    return next.copy(cards = waiting) to ProofOut(capture, ready.map { it.proof() }, said + lines)
  }

  private data class Step(val state: ProofState, val capture: Long? = null, val lines: List<RecordEntry> = emptyList())

  /** The 500 ms bound on each waiting capture, then the 60 s cap on the open card. */
  private fun bounds(s: ProofState, clock: ProofClock): Pair<ProofState, List<RecordEntry>> {
    val lines = mutableListOf<RecordEntry>()
    val cards =
      s.cards.map { card ->
        if (card.shot == null && clock.monoMs - card.onMs >= CAPTURE_WITHIN_MS) {
          lines += line(NO_PICTURE)
          card.copy(shot = ProofCard.Shot(null, inVideoAtCapture = false))
        } else {
          card
        }
      }
    val bounded = s.copy(cards = cards)
    val open = bounded.open()
    val capped = if (open != null && clock.monoMs - open.onMs >= CARD_MAX_MS) bounded.closeOpen(clock) else bounded
    return capped to lines
  }

  /** Another sid held, or none, closes the open card under its own sid; the same sid again is nothing. */
  private fun held(s: ProofState, event: ProofEvent.Held, clock: ProofClock): ProofState {
    val open = s.open()
    val closed = if (open != null && open.sid != event.sid) s.closeOpen(clock) else s
    return closed.copy(heldSid = event.sid, source = event.source)
  }

  private fun cardOn(s: ProofState, momentId: String, clock: ProofClock): Step {
    val sid = s.heldSid
    if (sid == null || s.source != ScoreSource.PHONE) return Step(s)
    if (s.open()?.momentId == momentId) return Step(s)
    val closed = s.closeOpen(clock)
    val ticket = closed.lastTicket + 1
    val card = ProofCard(ticket, sid, momentId, clock.monoMs, clock.inVideoTotalMs, clock.wallMs)
    return Step(closed.copy(cards = closed.cards + card, lastTicket = ticket), capture = ticket)
  }

  private fun picture(s: ProofState, event: ProofEvent.Picture): Step {
    if (s.cards.none { it.ticket == event.ticket && it.shot == null }) return Step(s)
    val shot = ProofCard.Shot(event.picture, event.inVideoAtCapture)
    val cards = s.cards.map { if (it.ticket == event.ticket) it.copy(shot = shot) else it }
    val said =
      if (event.picture == null) line(NO_PICTURE)
      else line(CAPTURED, listOfNotNull(event.glMs?.let { "ms" to it }))
    return Step(s.copy(cards = cards), lines = listOf(said))
  }

  private fun ProofState.open(): ProofCard? = cards.firstOrNull { it.times == null }

  /** The open card, if any, closed now: on air at most [CARD_MAX_MS], in video 0 to on air. */
  private fun ProofState.closeOpen(clock: ProofClock): ProofState {
    val open = open() ?: return this
    val onAir = minOf(clock.monoMs - open.onMs, CARD_MAX_MS).coerceAtLeast(0)
    val inVideo = (clock.inVideoTotalMs - open.inVideoBase).coerceIn(0, onAir)
    val closed = open.copy(times = ProofCard.Times(onAir, inVideo))
    return copy(cards = cards.map { if (it === open) closed else it })
  }

  private fun ProofCard.proof(): SponsorProof {
    val times = checkNotNull(times)
    val shot = checkNotNull(shot)
    return SponsorProof(sid, momentId, capturedAtEpochMs, shot.inVideoAtCapture, times.onAirMs, times.inVideoMs, shot.image)
  }

  private fun line(result: String, more: List<Pair<String, Any?>> = emptyList()) = RecordEntry(KIND, listOf("result" to result) + more)

  private const val KIND = "sponsor-proof"
  private const val CAPTURED = "captured"
  private const val NO_PICTURE = "no-picture"
}
