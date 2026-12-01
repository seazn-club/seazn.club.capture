package com.seazn.capture.engine.core

/** Whether a proof may be posted now: [CLEAR] yes, [BUSY] not yet (held), [GONE] never (no pairing: all dropped). */
enum class Uplink {
  CLEAR,
  BUSY,
  GONE,
}

object Uplinks {
  /**
   * GONE with no pairing; BUSY while a broadcast is held and its state is anything but Publishing, or Degraded with
   * FELL_BACK_TO_RTMPS alone (the plan's call, Review Focus 1: the backup link publishing cleanly is not trouble, AGENTS
   * §5); CLEAR otherwise, so a proof goes after the broadcast while paired.
   */
  fun of(paired: Boolean, holdsBroadcast: Boolean, state: SnapshotState?): Uplink =
    when {
      !paired -> Uplink.GONE
      !holdsBroadcast -> Uplink.CLEAR
      state is SnapshotState.Publishing -> Uplink.CLEAR
      state is SnapshotState.Degraded && state.reasons == listOf(DegradeReason.FELL_BACK_TO_RTMPS) -> Uplink.CLEAR
      else -> Uplink.BUSY
    }
}

/** One decision: a proof to post now ([post], else null) and the record lines, `sponsor-proof` alone. */
data class QueueOut(val post: SponsorProof?, val lines: List<RecordEntry>)

/** Part of [QueueState], opaque to callers: one proof held, and since when its sid has not been held. */
data class QueuedProof(val proof: SponsorProof, val notHeldSinceMs: Long? = null, val inFlight: Boolean = false)

/** The queue's memory, opaque to callers: hand back what the last call returned. In memory only, never on disk. */
data class QueueState(
  /** Oldest first, at most [ProofQueue.MAX_HELD]; at most one in flight. */
  internal val held: List<QueuedProof> = emptyList(),
  /** Retries since the last answer that was not one: the backoff's attempt. */
  internal val retries: Int = 0,
  /** No post before this, after a retry. */
  internal val retryAtMs: Long? = null,
)

/**
 * Sponsor airtime (spec §6.4 item 4, §8): when a proof is posted, retried or dropped. Pure: the clock is the caller's;
 * the caller posts each [QueueOut.post] and hands its answer back ([answered]), and ticks at least once a second while
 * anything is held.
 *
 * - **When.** One post in flight, and a post only on [Uplink.CLEAR]; oldest first.
 * - **Answers.** Stored is `sent`, resent is `resent`, refused is `refused` with its status and dropped for good. A
 *   retry keeps the proof first and waits [OverlayPolicy.BACKOFF_MS] by attempt, the last for every later one; a 429
 *   the larger of its Retry-After and that. Any answer but a retry starts the backoff again. An answer with nothing in
 *   flight is ignored.
 * - **Drops.** [Uplink.GONE] drops every proof (`unpaired`), the one in flight too; a 17th proof drops the oldest not
 *   in flight (`full`); a proof whose sid has not been held for [LATE_MS] since the first tick that found it so is
 *   dropped (`late`), unless in flight (its answer decides).
 */
object ProofQueue {
  /** About 1 MiB of pictures at the contract's 64 KiB each (spec §6.4). */
  const val MAX_HELD = 16

  /** The server's `PROOF_LATE_MS`: a proof is accepted until 30 min after its broadcast's end (spec §8). */
  const val LATE_MS = 1_800_000L

  fun initial(): QueueState = QueueState()

  fun add(q: QueueState, proof: SponsorProof, nowMs: Long): Pair<QueueState, QueueOut> {
    val held = q.held + QueuedProof(proof)
    if (held.size <= MAX_HELD) return q.copy(held = held) to QueueOut(null, emptyList())
    val oldest = held.first { !it.inFlight }
    return q.copy(held = held - oldest) to QueueOut(null, listOf(dropped(FULL)))
  }

  fun tick(q: QueueState, uplink: Uplink, heldSid: String?, nowMs: Long): Pair<QueueState, QueueOut> {
    if (uplink == Uplink.GONE) {
      return QueueState() to QueueOut(null, q.held.map { dropped(UNPAIRED) })
    }
    val (late, kept) = q.held.map { it.seen(heldSid, nowMs) }.partition { it.late(nowMs) }
    val lines = late.map { dropped(LATE) }
    val due = q.retryAtMs?.let { nowMs >= it } ?: true
    if (uplink != Uplink.CLEAR || !due || kept.any { it.inFlight } || kept.isEmpty()) {
      return q.copy(held = kept) to QueueOut(null, lines)
    }
    val posting = kept.first().copy(inFlight = true)
    return q.copy(held = listOf(posting) + kept.drop(1)) to QueueOut(posting.proof, lines)
  }

  fun answered(q: QueueState, answer: ProofAnswer, nowMs: Long): Pair<QueueState, QueueOut> {
    val flying = q.held.firstOrNull { it.inFlight } ?: return q to QueueOut(null, emptyList())
    val line =
      when (answer) {
        ProofAnswer.Stored -> RecordEntry(KIND, listOf("result" to SENT))
        ProofAnswer.Resent -> RecordEntry(KIND, listOf("result" to RESENT))
        is ProofAnswer.Refused -> RecordEntry(KIND, listOf("result" to REFUSED, "status" to answer.status))
        is ProofAnswer.Retry -> return retried(q, flying, answer, nowMs)
      }
    return QueueState(held = q.held - flying) to QueueOut(null, listOf(line))
  }

  private fun retried(q: QueueState, flying: QueuedProof, answer: ProofAnswer.Retry, nowMs: Long): Pair<QueueState, QueueOut> {
    val attempt = q.retries + 1
    val backoff = OverlayPolicy.BACKOFF_MS[minOf(attempt, OverlayPolicy.BACKOFF_MS.size) - 1]
    val asked = answer.retryAfterS?.let { it * 1_000L } ?: 0L
    val held = q.held.map { if (it === flying) it.copy(inFlight = false) else it }
    return QueueState(held, attempt, nowMs + maxOf(backoff, asked)) to QueueOut(null, emptyList())
  }

  /** Its sid held again forgets when it was last seen not held; not held starts the 30 min at the first such tick. */
  private fun QueuedProof.seen(heldSid: String?, nowMs: Long): QueuedProof =
    when {
      proof.sid == heldSid -> copy(notHeldSinceMs = null)
      notHeldSinceMs == null -> copy(notHeldSinceMs = nowMs)
      else -> this
    }

  private fun QueuedProof.late(nowMs: Long): Boolean = !inFlight && notHeldSinceMs != null && nowMs - notHeldSinceMs >= LATE_MS

  private fun dropped(reason: String) = RecordEntry(KIND, listOf("result" to DROPPED, "reason" to reason))

  private const val KIND = "sponsor-proof"
  private const val SENT = "sent"
  private const val RESENT = "resent"
  private const val REFUSED = "refused"
  private const val DROPPED = "dropped"
  private const val FULL = "full"
  private const val UNPAIRED = "unpaired"
  private const val LATE = "late"
}
