package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * Sponsor airtime Task 3: a card's times and its one capture. Times are the test's own clocks (monotonic ms, the
 * wall clock [WALL] ahead of it, and ScoreFrames' in-video total); every expected value is the brief's or the spec's
 * (§6.3, §6.4.1, §6.6, §8), never the policy's.
 */
class ProofPolicyTest {
  private val picture = ScoreLayerPicture.ofScoreLayer(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 7), 320, 180)!!

  private var s = ProofPolicy.initial()
  private val lines = mutableListOf<RecordEntry>()
  private val proofs = mutableListOf<SponsorProof>()

  private fun on(event: ProofEvent, mono: Long, total: Long = 0): ProofOut {
    val (next, out) = ProofPolicy.on(s, event, ProofClock(mono, WALL + mono, total))
    s = next
    lines += out.lines
    proofs += out.ready
    return out
  }

  private fun held(sid: String? = "sid-1", source: ScoreSource? = ScoreSource.PHONE, mono: Long = 0) = on(ProofEvent.Held(sid, source), mono)

  private fun cardOn(id: String, mono: Long, total: Long = 0) = on(ProofEvent.CardOn(id), mono, total)

  private fun cardOff(id: String, mono: Long, total: Long = 0) = on(ProofEvent.CardOff(id), mono, total)

  private fun pictureFor(ticket: Long, mono: Long, image: ScoreLayerPicture? = picture, inVideo: Boolean = true, glMs: Long? = 1) =
    on(ProofEvent.Picture(ticket, image, inVideo, glMs), mono)

  private fun tick(mono: Long, total: Long = 0) = on(ProofEvent.Tick, mono, total)

  private fun ProofOut.results(): List<Any?> = lines.map { it.fields.toMap()["result"] }

  private fun proof(
    momentId: String,
    capturedAt: Long,
    onAirMs: Long,
    inVideoMs: Long,
    sid: String = "sid-1",
    image: ScoreLayerPicture? = picture,
    inVideoAtCapture: Boolean = true,
  ) = SponsorProof(sid, momentId, WALL + capturedAt, inVideoAtCapture, onAirMs, inVideoMs, image)

  // The rules, one test each.

  @Test
  fun `a card-on is ignored unless a sid is held and the source is phone`() {
    assertNull(cardOn("m1", 100).capture, "nothing held yet")
    held(source = null)
    assertNull(cardOn("m1", 200).capture, "no source")
    held(source = ScoreSource.SERVER)
    assertNull(cardOn("m1", 300).capture, "the server draws")
    held(sid = null)
    assertNull(cardOn("m1", 400).capture, "no sid")
    held()
    assertEquals(1L, cardOn("m1", 500).capture)
  }

  @Test
  fun `card-on with nothing open opens it and asks for the next ticket`() {
    held()
    val out = cardOn("m1", 1_000)
    assertEquals(1L, out.capture)
    assertEquals(emptyList(), out.ready)
    assertEquals(emptyList(), out.lines)
  }

  @Test
  fun `card-on for the open card does nothing`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val before = s
    val out = cardOn("m1", 5_000, total = 4_000)
    assertEquals(ProofOut(null, emptyList(), emptyList()), out)
    assertEquals(before, s)
  }

  @Test
  fun `card-on for another id closes the open card now, then opens it`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val out = cardOn("m2", 5_000, total = 4_000)
    assertEquals(2L, out.capture)
    assertEquals(listOf(proof("m1", 1_000, 4_000, 4_000)), out.ready)
  }

  @Test
  fun `card-off for the open card closes it`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(listOf(proof("m1", 1_000, 2_000, 2_000)), cardOff("m1", 3_000, total = 2_000).ready)
    assertEquals(1, proofs.size)
  }

  @Test
  fun `card-off of an id not open does nothing`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val before = s
    assertEquals(ProofOut(null, emptyList(), emptyList()), cardOff("m2", 2_000))
    assertEquals(before, s)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), cardOff("m1", 9_000, total = 8_000).ready)
  }

  @Test
  fun `closing caps on-air at CARD_MAX_MS and in-video at on-air`() {
    held()
    cardOn("m1", 0)
    pictureFor(1, 100)
    val out = cardOff("m1", 70_000, total = 70_000)
    assertEquals(listOf(proof("m1", 0, 60_000, 60_000)), out.ready)
  }

  @Test
  fun `in-video is never negative`() {
    held()
    cardOn("m1", 1_000, total = 5_000)
    pictureFor(1, 1_100)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 0)), cardOff("m1", 9_000, total = 4_000).ready)
  }

  @Test
  fun `tick - an open card at CARD_MAX_MS closes with on-air 60,000`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(emptyList(), tick(60_999, total = 50_000).ready)
    assertEquals(listOf(proof("m1", 1_000, 60_000, 50_000)), tick(61_000, total = 50_000).ready)
    assertEquals(emptyList(), tick(70_000, total = 50_000).ready, "closed once")
  }

  @Test
  fun `tick - a ticket unanswered for CAPTURE_WITHIN_MS resolves with no image and line no-picture`() {
    held()
    cardOn("m1", 1_000)
    assertEquals(emptyList(), tick(1_499).lines)
    assertEquals(listOf<Any?>("no-picture"), tick(1_500).results())
    val out = cardOff("m1", 9_000, total = 8_000)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000, image = null, inVideoAtCapture = false)), out.ready)
  }

  @Test
  fun `a picture for a waiting ticket says captured with its GL time`() {
    held()
    cardOn("m1", 1_000)
    val out = pictureFor(1, 1_050, glMs = 3)
    assertEquals(listOf(RecordEntry("sponsor-proof", listOf("result" to "captured", "ms" to 3L))), out.lines)
  }

  @Test
  fun `a null picture says no-picture and the proof has no image`() {
    held()
    cardOn("m1", 1_000)
    val out = pictureFor(1, 1_050, image = null, inVideo = false, glMs = null)
    assertEquals(listOf(RecordEntry("sponsor-proof", listOf("result" to "no-picture"))), out.lines)
    assertEquals(listOf(proof("m1", 1_000, 1_000, 1_000, image = null, inVideoAtCapture = false)), cardOff("m1", 2_000, total = 1_000).ready)
  }

  @Test
  fun `the picture's in-video word is the proof's`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_050, inVideo = false)
    assertEquals(listOf(proof("m1", 1_000, 1_000, 0, inVideoAtCapture = false)), cardOff("m1", 2_000).ready)
  }

  @Test
  fun `a late or unknown ticket is ignored`() {
    held()
    cardOn("m1", 1_000)
    assertEquals(ProofOut(null, emptyList(), emptyList()), pictureFor(99, 1_100), "unknown")
    tick(1_500)
    assertEquals(ProofOut(null, emptyList(), emptyList()), pictureFor(1, 1_600), "late, after its no-picture")
    assertEquals(listOf(proof("m1", 1_000, 2_000, 2_000, image = null, inVideoAtCapture = false)), cardOff("m1", 3_000, total = 2_000).ready)
  }

  @Test
  fun `a picture past the bound with no tick between is late too`() {
    held()
    cardOn("m1", 1_000)
    val out = pictureFor(1, 1_500)
    assertEquals(listOf<Any?>("no-picture"), out.results())
    assertEquals(listOf(proof("m1", 1_000, 2_000, 2_000, image = null, inVideoAtCapture = false)), cardOff("m1", 3_000, total = 2_000).ready)
  }

  @Test
  fun `a second picture for the same ticket is ignored`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(ProofOut(null, emptyList(), emptyList()), pictureFor(1, 1_200, image = null))
    assertEquals(listOf(proof("m1", 1_000, 1_000, 1_000)), cardOff("m1", 2_000, total = 1_000).ready)
  }

  @Test
  fun `held with a different sid or none closes the open card under its own sid`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(listOf(proof("m1", 1_000, 2_000, 0)), held(sid = "sid-2", mono = 3_000).ready)
    cardOn("m2", 4_000)
    pictureFor(2, 4_100)
    held(sid = null, mono = 6_000)
    assertEquals(proof("m2", 4_000, 2_000, 0, sid = "sid-2"), proofs.last())
  }

  @Test
  fun `the same sid held again closes nothing`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    held(mono = 2_000)
    held(mono = 3_000)
    assertEquals(emptyList(), proofs)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), cardOff("m1", 9_000, total = 8_000).ready)
  }

  // The brief's named cases.

  @Test
  fun `on, off - one proof with its times`() {
    held()
    assertEquals(1L, cardOn("m1", 1_000, total = 0).capture)
    pictureFor(1, 1_100)
    assertEquals(emptyList(), proofs)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), cardOff("m1", 9_000, total = 8_000).ready)
    tick(80_000, total = 8_000)
    assertEquals(1, proofs.size, "ready once")
  }

  @Test
  fun `score removed mid-card - in-video stops`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 3_000)), cardOff("m1", 9_000, total = 3_000).ready)
  }

  @Test
  fun `wholly removed - in-video 0`() {
    held()
    cardOn("m1", 1_000, total = 5_000)
    pictureFor(1, 1_100, inVideo = false)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 0, inVideoAtCapture = false)), cardOff("m1", 9_000, total = 5_000).ready)
  }

  @Test
  fun `in-video never exceeds on-air`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), cardOff("m1", 9_000, total = 70_000).ready)
  }

  @Test
  fun `off before the picture - ready only once the picture comes`() {
    held()
    cardOn("m1", 1_000)
    assertEquals(emptyList(), cardOff("m1", 1_200, total = 200).ready)
    assertEquals(listOf(proof("m1", 1_000, 200, 200)), pictureFor(1, 1_400).ready)
  }

  @Test
  fun `the 500 ms bound gives a proof with no image and its times`() {
    held()
    cardOn("m1", 1_000)
    assertEquals(emptyList(), cardOff("m1", 1_200, total = 200).ready)
    val out = tick(1_500, total = 200)
    assertEquals(listOf<Any?>("no-picture"), out.results())
    assertEquals(listOf(proof("m1", 1_000, 200, 200, image = null, inVideoAtCapture = false)), out.ready)
  }

  @Test
  fun `server source - a card makes nothing`() {
    held(source = ScoreSource.SERVER)
    assertNull(cardOn("m1", 1_000).capture)
    cardOff("m1", 9_000, total = 8_000)
    tick(70_000)
    assertEquals(emptyList(), proofs)
    assertEquals(emptyList(), lines)
  }

  @Test
  fun `no sid - a card makes nothing`() {
    held(sid = null)
    assertNull(cardOn("m1", 1_000).capture)
    cardOff("m1", 9_000, total = 8_000)
    tick(70_000)
    assertEquals(emptyList(), proofs)
    assertEquals(emptyList(), lines)
  }

  @Test
  fun `court next match - the old card closes under the old sid, the new card opens under the new`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val next = on(ProofEvent.Held("sid-2", ScoreSource.PHONE), 5_000, total = 4_000)
    assertEquals(listOf(proof("m1", 1_000, 4_000, 4_000)), next.ready)
    assertEquals(2L, cardOn("m2", 6_000).capture)
    pictureFor(2, 6_100)
    assertEquals(listOf(proof("m2", 6_000, 2_000, 2_000, sid = "sid-2")), cardOff("m2", 8_000, total = 2_000).ready)
  }

  @Test
  fun `broadcast end closes the card`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val out = on(ProofEvent.Held(null, null), 5_000, total = 4_000)
    assertEquals(listOf(proof("m1", 1_000, 4_000, 4_000)), out.ready)
    assertNull(cardOn("m2", 6_000).capture, "nothing held")
  }

  @Test
  fun `a correction keeps the id - a repeated card-on is one card`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    cardOn("m1", 3_000, total = 2_000)
    cardOn("m1", 4_000, total = 3_000)
    cardOff("m1", 9_000, total = 8_000)
    tick(80_000, total = 8_000)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), proofs)
  }

  @Test
  fun `a repeat card-on makes no second capture and restarts no times`() {
    held()
    val captures = mutableListOf<Long?>()
    captures += cardOn("m1", 1_000).capture
    pictureFor(1, 1_100)
    captures += cardOn("m1", 5_000, total = 4_000).capture
    val out = cardOff("m1", 9_000, total = 8_000)
    assertEquals(listOf<Long?>(1L, null), captures)
    assertEquals(listOf(proof("m1", 1_000, 8_000, 8_000)), out.ready)
    assertEquals(WALL + 1_000, out.ready.single().capturedAtEpochMs)
  }

  @Test
  fun `a card that ended while stale closes at the card-off sent on fresh`() {
    held()
    cardOn("m1", 0)
    pictureFor(1, 100)
    for (t in 1_000L..44_000L step 1_000L) tick(t, total = minOf(t, 20_000))
    assertEquals(emptyList(), proofs)
    val out = cardOff("m1", 45_000, total = 20_000)
    assertEquals(listOf(proof("m1", 0, 45_000, 20_000)), out.ready)
  }

  @Test
  fun `tickets count up and are never reused`() {
    held()
    val asked = mutableListOf<Long?>()
    asked += cardOn("m1", 1_000).capture
    cardOff("m1", 2_000)
    asked += cardOn("m2", 3_000).capture
    held(sid = "sid-2", mono = 4_000)
    asked += cardOn("m3", 5_000).capture
    held(sid = null, mono = 6_000)
    held(sid = "sid-3", mono = 7_000)
    asked += cardOn("m1", 8_000).capture
    assertEquals(listOf<Long?>(1L, 2L, 3L, 4L), asked)
  }

  // Stale (cross-check I4): ProofPolicy hears no health word, so silence closes nothing.

  @Test
  fun `a stale period closes nothing`() {
    held()
    cardOn("m1", 0)
    pictureFor(1, 100)
    for (t in 1_000L..40_000L step 1_000L) assertEquals(emptyList(), tick(t, total = t).ready, "at $t")
    assertEquals(emptyList(), proofs)
    assertEquals(listOf(proof("m1", 0, 41_000, 41_000)), cardOff("m1", 41_000, total = 41_000).ready, "the card was still open")
  }

  @Test
  fun `card-off lost while stale - the card closes at 60 s`() {
    held()
    cardOn("m1", 0)
    pictureFor(1, 100)
    // The score is drawn for 20 s of stale-free time, then removed: ScoreFrames' total stops growing.
    for (t in 1_000L..59_000L step 1_000L) tick(t, total = minOf(t, 20_000))
    assertEquals(emptyList(), proofs)
    assertEquals(listOf(proof("m1", 0, 60_000, 20_000)), tick(60_000, total = 20_000).ready)
  }

  @Test
  fun `the resync card-on for the open id is one card`() {
    held()
    cardOn("m1", 0)
    pictureFor(1, 100)
    for (t in 1_000L..40_000L step 1_000L) tick(t, total = minOf(t, 20_000))
    assertNull(cardOn("m1", 41_000, total = 20_000).capture)
    assertEquals(listOf(proof("m1", 0, 50_000, 29_000)), cardOff("m1", 50_000, total = 29_000).ready)
    assertEquals(1, proofs.size)
  }

  @Test
  fun `the resync card-on for a new id closes the old under its own times and opens the new with its own capture`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    for (t in 2_000L..40_000L step 1_000L) tick(t, total = minOf(t, 30_000))
    val out = cardOn("m2", 41_000, total = 30_000)
    assertEquals(2L, out.capture)
    assertEquals(listOf(proof("m1", 1_000, 40_000, 30_000)), out.ready)
    pictureFor(2, 41_100)
    assertEquals(listOf(proof("m2", 41_000, 4_000, 4_000)), cardOff("m2", 45_000, total = 34_000).ready)
  }

  // Order (cross-check I3): any order the contract allows.

  @Test
  fun `a card-off for a card never opened changes nothing`() {
    held()
    val before = s
    assertEquals(ProofOut(null, emptyList(), emptyList()), cardOff("m1", 1_000))
    assertEquals(before, s)
    assertEquals(1L, cardOn("m1", 2_000).capture, "a later card-on opens as usual")
  }

  @Test
  fun `a card-on with no card-off before it closes the open card first`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_100)
    val out = cardOn("m2", 5_000, total = 4_000)
    assertEquals(listOf(proof("m1", 1_000, 4_000, 4_000)), out.ready)
    assertEquals(2L, out.capture)
  }

  // Privacy (Global Constraints): a line holds a result and a GL time, never the moment, the sid or the picture.

  @Test
  fun `no line names the moment, the sid or the picture`() {
    held()
    cardOn("m1", 1_000)
    pictureFor(1, 1_050, glMs = 2)
    cardOn("m2", 2_000)
    tick(2_500)
    cardOff("m2", 3_000)
    assertEquals(listOf("captured", "no-picture"), lines.map { it.fields.toMap()["result"] })
    for (line in lines) {
      assertEquals("sponsor-proof", line.kind)
      assertTrue(setOf("result", "ms").containsAll(line.fields.map { it.first }), line.toString())
      for (text in listOf("m1", "m2", "sid-1")) assertFalse(text in line.toString(), line.toString())
    }
    assertSame(picture, proofs.first().image)
  }

  private companion object {
    const val WALL = 1_796_000_000_000L
  }
}
