package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertSame

/**
 * Sponsor airtime Task 4: when a proof is posted, retried or dropped. Times are the test's own clock; every expected
 * value is the brief's or the Global Constraints' (16 held, one in flight, 2, 4, 8, 16 then 30 s, 30 min late).
 */
class ProofQueueTest {
  private var q = ProofQueue.initial()
  private val lines = mutableListOf<RecordEntry>()

  private fun proof(n: Int, sid: String = "sid-1") = SponsorProof(sid, "m$n", 1_796_000_000_000L + n, true, 8_000, 8_000, null)

  private fun keep(step: Pair<QueueState, QueueOut>): QueueOut {
    q = step.first
    lines += step.second.lines
    return step.second
  }

  private fun add(proof: SponsorProof, now: Long = 0) = keep(ProofQueue.add(q, proof, now))

  private fun tick(now: Long, uplink: Uplink = Uplink.CLEAR, heldSid: String? = "sid-1") = keep(ProofQueue.tick(q, uplink, heldSid, now))

  private fun answered(answer: ProofAnswer, now: Long) = keep(ProofQueue.answered(q, answer, now))

  private fun line(result: String, vararg more: Pair<String, Any?>) = RecordEntry("sponsor-proof", listOf("result" to result) + more)

  private val retry = ProofAnswer.Retry(503, null)

  // Uplinks.of: the brief's cases (Review Focus 1: fell back alone is clear).

  @Test
  fun `no pairing is gone`() {
    assertEquals(Uplink.GONE, Uplinks.of(paired = false, holdsBroadcast = false, state = SnapshotState.Idle))
    assertEquals(Uplink.GONE, Uplinks.of(paired = false, holdsBroadcast = true, state = publishing))
  }

  @Test
  fun `publishing is clear`() {
    assertEquals(Uplink.CLEAR, Uplinks.of(true, true, publishing))
  }

  @Test
  fun `fell back alone is clear`() {
    val fellBack = SnapshotState.Degraded(Transport.RTMPS, listOf(DegradeReason.FELL_BACK_TO_RTMPS), 0)
    assertEquals(Uplink.CLEAR, Uplinks.of(true, true, fellBack))
  }

  @Test
  fun `fell back and poor uplink is busy`() {
    val both = SnapshotState.Degraded(Transport.RTMPS, listOf(DegradeReason.POOR_UPLINK, DegradeReason.FELL_BACK_TO_RTMPS), 0)
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, both))
    val poor = SnapshotState.Degraded(Transport.SRT, listOf(DegradeReason.POOR_UPLINK), 0)
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, poor))
  }

  @Test
  fun `reconnecting is busy`() {
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, SnapshotState.Reconnecting(ReconnectCause.entries.first(), 38, 60, 0)))
  }

  @Test
  fun `arming is busy`() {
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, SnapshotState.Arming(Cause.entries.first(), retrying = false)))
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, SnapshotState.Armed(Cause.entries.first(), null)))
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, SnapshotState.Connecting(Transport.SRT)))
    assertEquals(Uplink.BUSY, Uplinks.of(true, true, null), "a held broadcast with no state yet")
  }

  @Test
  fun `paired after the broadcast is clear`() {
    assertEquals(Uplink.CLEAR, Uplinks.of(paired = true, holdsBroadcast = false, state = SnapshotState.Paired))
  }

  // The queue's rules, one test each.

  @Test
  fun `a post only on clear`() {
    assertNull(add(proof(1)).post, "adding posts nothing")
    assertNull(tick(1_000, Uplink.BUSY).post)
    assertEquals(proof(1), tick(2_000).post)
  }

  @Test
  fun `one in flight - a second clear tick posts nothing until answered`() {
    add(proof(1))
    add(proof(2))
    assertEquals(proof(1), tick(1_000).post)
    assertNull(tick(2_000).post)
    assertNull(tick(3_000).post)
    answered(ProofAnswer.Stored, 3_500)
    assertEquals(proof(2), tick(4_000).post)
  }

  @Test
  fun `gone drops all, the one in flight too`() {
    add(proof(1))
    add(proof(2))
    tick(1_000)
    val out = tick(2_000, Uplink.GONE, heldSid = null)
    assertNull(out.post)
    assertEquals(List(2) { line("dropped", "reason" to "unpaired") }, out.lines)
    assertEquals(QueueOut(null, emptyList()), answered(ProofAnswer.Stored, 2_500), "its answer finds nothing in flight")
    assertNull(tick(3_000).post)
  }

  @Test
  fun `a 17th proof drops the oldest`() {
    for (n in 1..16) assertEquals(emptyList(), add(proof(n)).lines)
    assertEquals(listOf(line("dropped", "reason" to "full")), add(proof(17)).lines)
    assertEquals(proof(2), tick(1_000).post)
  }

  @Test
  fun `a 17th proof drops the oldest not in flight`() {
    add(proof(1))
    assertEquals(proof(1), tick(1_000).post)
    for (n in 2..16) add(proof(n))
    assertEquals(listOf(line("dropped", "reason" to "full")), add(proof(17)).lines)
    answered(ProofAnswer.Stored, 1_500)
    assertEquals(proof(3), tick(2_000).post, "proof 2 went")
  }

  @Test
  fun `a proof whose sid is no longer held is dropped 30 min after the first tick that found it not held`() {
    add(proof(1))
    tick(1_000, Uplink.BUSY, heldSid = "sid-1")
    tick(5_000, Uplink.BUSY, heldSid = "sid-2")
    assertEquals(emptyList(), tick(5_000 + ProofQueue.LATE_MS - 1, Uplink.BUSY, heldSid = "sid-2").lines)
    assertEquals(listOf(line("dropped", "reason" to "late")), tick(5_000 + ProofQueue.LATE_MS, Uplink.BUSY, heldSid = "sid-2").lines)
    assertNull(tick(5_000 + ProofQueue.LATE_MS + 1).post)
  }

  @Test
  fun `a proof whose sid is held again starts its 30 min afresh`() {
    add(proof(1))
    tick(0, Uplink.BUSY, heldSid = null)
    tick(1_000, Uplink.BUSY, heldSid = "sid-1")
    tick(2_000, Uplink.BUSY, heldSid = null)
    assertEquals(emptyList(), tick(ProofQueue.LATE_MS + 1_999, Uplink.BUSY, heldSid = null).lines)
    assertEquals(listOf(line("dropped", "reason" to "late")), tick(ProofQueue.LATE_MS + 2_000, Uplink.BUSY, heldSid = null).lines)
  }

  @Test
  fun `a proof in flight is never dropped late - its answer decides`() {
    add(proof(1))
    tick(0, Uplink.BUSY, heldSid = null)
    assertEquals(proof(1), tick(1_000, Uplink.CLEAR, heldSid = null).post)
    assertEquals(emptyList(), tick(ProofQueue.LATE_MS + 1_000, Uplink.CLEAR, heldSid = null).lines)
    assertEquals(listOf(line("sent")), answered(ProofAnswer.Stored, ProofQueue.LATE_MS + 1_500).lines)
  }

  @Test
  fun `a proof after its broadcast is posted on a clear tick within its 30 min`() {
    add(proof(1))
    tick(0, Uplink.BUSY, heldSid = null)
    assertEquals(proof(1), tick(60_000, Uplink.CLEAR, heldSid = null).post)
  }

  @Test
  fun `stored is sent`() {
    add(proof(1))
    tick(1_000)
    assertEquals(QueueOut(null, listOf(line("sent"))), answered(ProofAnswer.Stored, 1_100))
    assertNull(tick(2_000).post, "done")
  }

  @Test
  fun `resent is resent`() {
    add(proof(1))
    tick(1_000)
    assertEquals(QueueOut(null, listOf(line("resent"))), answered(ProofAnswer.Resent, 1_100))
    assertNull(tick(2_000).post, "done")
  }

  @Test
  fun `refused is refused with its status, and never retried`() {
    add(proof(1))
    add(proof(2))
    tick(1_000)
    assertEquals(QueueOut(null, listOf(line("refused", "status" to 410))), answered(ProofAnswer.Refused(410), 1_100))
    assertEquals(proof(2), tick(1_200).post, "no wait after a refusal")
  }

  @Test
  fun `retry waits the backoff by attempt, the last for every later one`() {
    add(proof(1))
    var now = 0L
    assertEquals(proof(1), tick(now).post)
    for (wait in listOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L, 30_000L)) {
      assertEquals(QueueOut(null, emptyList()), answered(retry, now), "a retry writes no line")
      assertNull(tick(now + wait - 1).post, "before $wait")
      now += wait
      assertEquals(proof(1), tick(now).post, "at $wait")
    }
  }

  @Test
  fun `an answer that is not a retry starts the backoff again`() {
    add(proof(1))
    add(proof(2))
    tick(0)
    answered(retry, 0)
    tick(2_000)
    answered(retry, 2_000)
    tick(6_000)
    answered(ProofAnswer.Stored, 6_000)
    tick(6_000)
    answered(retry, 6_000)
    assertNull(tick(7_999).post)
    assertEquals(proof(2), tick(8_000).post, "2 s again")
  }

  @Test
  fun `a 429 waits the larger of its Retry-After and the backoff`() {
    add(proof(1))
    tick(0)
    answered(retry, 0)
    tick(2_000)
    answered(retry, 2_000)
    tick(6_000)
    answered(ProofAnswer.Retry(429, 1), 6_000)
    assertNull(tick(13_999).post, "the backoff's 8 s beat Retry-After 1")
    assertEquals(proof(1), tick(14_000).post)
  }

  @Test
  fun `an answer with nothing in flight is ignored`() {
    add(proof(1))
    val before = q
    assertEquals(QueueOut(null, emptyList()), answered(ProofAnswer.Stored, 100))
    assertEquals(QueueOut(null, emptyList()), answered(retry, 200))
    assertSame(before, q)
    assertEquals(proof(1), tick(300).post, "no wait was started")
  }

  // The brief's scenarios.

  @Test
  fun `held while busy, posted at the first clear tick`() {
    add(proof(1))
    for (t in 1L..10L) assertNull(tick(t * 1_000, Uplink.BUSY).post)
    assertEquals(proof(1), tick(11_000).post)
  }

  @Test
  fun `airplane mode - two proofs wait through ten retries and both go when the network returns`() {
    add(proof(1))
    add(proof(2))
    var now = 0L
    repeat(10) {
      val posted = generateSequence(now) { it + 1_000 }.take(31).first { tick(it).post != null }
      now = posted
      answered(ProofAnswer.Retry(null, null), now)
    }
    now += 30_000
    assertEquals(proof(1), tick(now).post)
    answered(ProofAnswer.Stored, now)
    assertEquals(proof(2), tick(now).post)
    answered(ProofAnswer.Stored, now)
    assertEquals(listOf(line("sent"), line("sent")), lines)
  }

  @Test
  fun `a retry never posts before its wait`() {
    add(proof(1))
    tick(0)
    answered(retry, 0)
    for (t in 0L until 2_000L step 100L) assertNull(tick(t).post, "at $t")
    assertEquals(proof(1), tick(2_000).post)
  }

  @Test
  fun `a 429 with Retry-After 45 waits 45 s, not 2 s`() {
    add(proof(1))
    tick(0)
    answered(ProofAnswer.Retry(429, 45), 0)
    assertNull(tick(2_000).post)
    assertNull(tick(44_999).post)
    assertEquals(proof(1), tick(45_000).post)
  }

  private companion object {
    val publishing = SnapshotState.Publishing(Transport.SRT, 0)
  }
}
