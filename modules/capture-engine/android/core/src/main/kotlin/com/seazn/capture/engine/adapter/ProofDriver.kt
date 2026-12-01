package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.Phase
import com.seazn.capture.engine.core.ProofAnswer
import com.seazn.capture.engine.core.ProofClock
import com.seazn.capture.engine.core.ProofEvent
import com.seazn.capture.engine.core.ProofOut
import com.seazn.capture.engine.core.ProofPolicy
import com.seazn.capture.engine.core.ProofQueue
import com.seazn.capture.engine.core.ProofState
import com.seazn.capture.engine.core.QueueOut
import com.seazn.capture.engine.core.QueueState
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.ScoreLayerPicture
import com.seazn.capture.engine.core.ScoreLayerReader
import com.seazn.capture.engine.core.SnapshotState
import com.seazn.capture.engine.core.SponsorProof
import com.seazn.capture.engine.core.Uplink
import com.seazn.capture.engine.core.Uplinks
import com.seazn.capture.engine.core.heldSid
import com.seazn.capture.engine.core.holdsBroadcast
import com.seazn.capture.engine.core.pairing
import com.seazn.capture.engine.core.session
import java.util.concurrent.atomic.AtomicLong

/**
 * Sponsor airtime (spec §6.4): the proof policy ([ProofPolicy]) and the upload queue ([ProofQueue]) run against the live
 * session. One seam for [BridgeCore], as [OverlayDriver] is the overlay's: the page's card words ([card]), the reader's
 * answers ([picture]), every publish ([publish]: each input that changes the snapshot, and every tick, 2 a second, in
 * every phase), and the pairing's end ([release]). It decides nothing itself; it feeds the two reducers and carries out
 * each decision: a capture asked of [reader], a proof handed to [post], and every record line to [log].
 *
 * - **Clocks.** The policy and the queue take the monotonic clock; the wall clock is the card-on's `capturedAt` alone.
 * - **Tickets.** One proof state for the process's life: a pairing's end forgets its cards but never its last ticket,
 *   and a driver built again in the same process starts past every ticket any driver asked for ([issued]), so a reader
 *   still answering an old ticket can never answer a new card.
 * - **One post in flight**, the queue's; its answer comes back through the callback [post] is handed, read on the
 *   scheduler thread at [monoMs]. [BridgeCore] drops an answer from an earlier pairing before it gets here.
 * - **Nothing printed.** No proof, card or state is ever put in a line or an exception message: their `toString` would
 *   carry the sid and the moment id. The lines are the reducers' own `sponsor-proof` words.
 *
 * Scheduler thread only.
 */
internal class ProofDriver(
  private val reader: ScoreLayerReader,
  private val log: (RecordEntry) -> Unit,
  private val post: (SponsorProof, (ProofAnswer) -> Unit) -> Unit,
  private val monoMs: () -> Long,
) {
  private var proofs: ProofState = ProofState(lastTicket = issued.get())
  private var queue: QueueState = ProofQueue.initial()

  /** The page's `card-on` or `card-off`, from the page now served; any other word is none of the proof's. */
  fun card(signal: PageSignal, nowMs: Long, wallMs: Long) {
    val event =
      when (signal) {
        is PageSignal.CardOn -> ProofEvent.CardOn(signal.momentId)
        is PageSignal.CardOff -> ProofEvent.CardOff(signal.momentId)
        else -> return
      }
    step(event, nowMs, wallMs)
  }

  /** The reader's answer to a capture: an unknown or late ticket is the policy's to ignore. */
  fun picture(ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?, nowMs: Long, wallMs: Long) =
    step(ProofEvent.Picture(ticket, picture, inVideo, glMs), nowMs, wallMs)

  /**
   * At every publish: the broadcast held and who draws its score, the policy's tick, then the queue's tick for the
   * uplink this phase allows ([Uplinks.of]: none with no pairing or an ended one, held while a broadcast is in trouble).
   */
  fun publish(phase: Phase, state: SnapshotState?, nowMs: Long, wallMs: Long) {
    val sid = phase.heldSid
    step(ProofEvent.Held(sid, phase.session?.config?.scoreOverlay?.source), nowMs, wallMs)
    step(ProofEvent.Tick, nowMs, wallMs)
    // An ended pairing is no pairing: a stop or an unpair drops what is held at once, not at the Release after the final beat.
    val paired = phase.pairing != null && phase !is Phase.Ended
    queued(ProofQueue.tick(queue, Uplinks.of(paired, phase.holdsBroadcast, state), sid, nowMs))
  }

  /** The pairing's end: every proof held is dropped (`unpaired`), the one in flight too, and every card forgotten. */
  fun release() {
    queued(ProofQueue.tick(queue, Uplink.GONE, null, monoMs()))
    proofs = ProofState(lastTicket = proofs.lastTicket)
  }

  private fun step(event: ProofEvent, nowMs: Long, wallMs: Long) {
    val (next, out) = ProofPolicy.on(proofs, event, ProofClock(nowMs, wallMs, reader.inVideoTotalMs()))
    proofs = next
    issued.accumulateAndGet(next.lastTicket) { a, b -> maxOf(a, b) }
    decided(out, nowMs)
  }

  private fun decided(out: ProofOut, nowMs: Long) {
    out.lines.forEach(log)
    for (proof in out.ready) queued(ProofQueue.add(queue, proof, nowMs))
    out.capture?.let(reader::read)
  }

  private fun queued(decision: Pair<QueueState, QueueOut>) {
    val (next, out) = decision
    queue = next
    out.lines.forEach(log)
    // [post] answers once, whatever happens (BridgeCore.ask: a throw or no answer by its backstop is a retry).
    out.post?.let { proof -> post(proof) { answer -> queued(ProofQueue.answered(queue, answer, monoMs())) } }
  }

  private companion object {
    /** The last ticket any driver in this process asked for: a rebuilt core never asks for one again. */
    val issued = AtomicLong(0)
  }
}
