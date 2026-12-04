package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LinkTest {
  private fun counters(bytes: Long, dropped: Long = 0, lost: Long = 0, buffer: Int? = 50) =
    LinkCounters(bytes, 0, 0, dropped, lost, 20, buffer, null)

  @Test
  fun `the first reading has no interval, so no egress`() {
    val (_, sample) = LinkMeter().read(counters(1_000), nowMs = 1_000)
    assertNull(sample.egressBps)
    assertEquals(0, sample.bytes)
  }

  @Test
  fun `egress is bits per second over the real interval`() {
    val (meter, _) = LinkMeter().read(counters(0), nowMs = 1_000)
    val (_, sample) = meter.read(counters(250_000), nowMs = 3_000)
    assertEquals(1_000_000, sample.egressBps)
    assertEquals(250_000, sample.bytes)
  }

  @Test
  fun `drops and losses are deltas`() {
    val (meter, _) = LinkMeter().read(counters(0, dropped = 249, lost = 10), nowMs = 0)
    val (_, sample) = meter.read(counters(0, dropped = 528, lost = 14), nowMs = 1_000)
    assertEquals(279, sample.droppedPackets)
    assertEquals(4, sample.lostPackets)
  }

  @Test
  fun `a counter that went backwards is no reading, not a negative one`() {
    val (meter, _) = LinkMeter().read(counters(5_000, dropped = 10), nowMs = 0)
    val (_, sample) = meter.read(counters(1_000, dropped = 2), nowMs = 1_000)
    assertNull(sample.egressBps)
    assertEquals(0, sample.bytes)
    assertEquals(0, sample.droppedPackets)
  }

  @Test
  fun `the first reading has no interval, so no drops or losses either`() {
    val (_, sample) = LinkMeter().read(counters(0, dropped = 249, lost = 10), nowMs = 1_000)
    assertEquals(0, sample.droppedPackets)
    assertEquals(0, sample.lostPackets)
  }

  // A second read in the same millisecond (a double tick) has no interval to divide by. Its bytes still count.
  @Test
  fun `a second reading at the same instant has no egress, and its bytes still count`() {
    val (meter, _) = LinkMeter().read(counters(0), nowMs = 1_000)
    val (_, sample) = meter.read(counters(1_000), nowMs = 1_000)
    assertNull(sample.egressBps)
    assertEquals(1_000, sample.bytes)
  }

  @Test
  fun `a counter that did not move is zero egress, not no reading`() {
    val (meter, _) = LinkMeter().read(counters(1_000), nowMs = 1_000)
    val (_, sample) = meter.read(counters(1_000), nowMs = 2_000)
    assertEquals(0, sample.egressBps)
    assertEquals(0, sample.bytes)
  }

  // Counters restart at zero on a reconnect. The reset becomes the baseline: 1 000 → 3 000 bytes in 1 s is 16 000 bps.
  @Test
  fun `after a counter reset the next reading measures from the reset`() {
    val (first, _) = LinkMeter().read(counters(5_000), nowMs = 0)
    val (reset, _) = first.read(counters(1_000), nowMs = 1_000)
    val (_, sample) = reset.read(counters(3_000), nowMs = 2_000)
    assertEquals(2_000, sample.bytes)
    assertEquals(16_000, sample.egressBps)
  }

  // SRT's estimate sizes a cut (F-P5-5), so the meter hands it on untouched.
  @Test
  fun `SRT's bandwidth estimate passes through`() {
    val (_, sample) = LinkMeter().read(LinkCounters(0, 0, 0, 0, 0, 20, 50, 4_000_000), nowMs = 0)
    assertEquals(4_000_000, sample.bandwidthBps)
  }

  // Expected bytes/s worked by hand from the rule: (target + 128k) × 115% × 2 / 8.
  @Test
  fun `F-P5-11 SRTO_MAXBW follows the target`() {
    assertEquals(180_550, SrtBandwidth.maxBwBytesPerSecond(500_000))
    assertEquals(468_050, SrtBandwidth.maxBwBytesPerSecond(1_500_000))
    assertEquals(899_300, SrtBandwidth.maxBwBytesPerSecond(3_000_000))
  }

  @Test
  fun `F-P5-11 the cap at the floor sits under the throttled link and over the encoder's measured overshoot`() {
    val capBps = SrtBandwidth.maxBwBytesPerSecond(Encode.FLOOR_BPS) * 8
    assertTrue(capBps < 1_500_000, "P5's thin link was 1.5 Mbps; the burst was 13.9–17 Mbps")
    assertTrue(capBps > 1_000_000, "a 500k target measured 0.95–1.0 Mbps on a busy picture")
  }

  // (2 147 483 647 + 128 000) × 115 / 100 = 2 147 611 647 × 115 / 100 = 2 469 753 394, worked by hand.
  // Adding audio in Int would wrap past Int.MAX_VALUE and go negative.
  @Test
  fun `expected egress widens before adding audio, so the largest target stays positive`() {
    assertEquals(2_469_753_394, Encode.expectedEgressBps(Int.MAX_VALUE))
  }

  // The range's ends, worked by hand above: 3 000 000 gives 899 300, and 500 000 gives 180 550.
  @Test
  fun `a target outside the encode range is capped as the range`() {
    assertEquals(899_300, SrtBandwidth.maxBwBytesPerSecond(9_000_000))
    assertEquals(180_550, SrtBandwidth.maxBwBytesPerSecond(0))
  }

  // N65: the media the sink was handed, before SRT, is a rate of its own, measured as egress is. 230_000 bytes in 1 s is
  // 1_840_000 b/s (R-SRRA's tap at a 1.35M target); egress over the same second, retransmits and all, is its own number.
  private fun withMedia(bytes: Long, media: Long?) = LinkCounters(bytes, 0, 0, 0, 0, 20, 50, null, mediaBytes = media)

  @Test
  fun `N65 the media rate is the sink's bytes over the real interval, apart from egress`() {
    val (meter, _) = LinkMeter().read(withMedia(0, 0), nowMs = 1_000)
    val (_, sample) = meter.read(withMedia(400_000, 230_000), nowMs = 2_000)
    assertEquals(1_840_000, sample.mediaBps)
    assertEquals(3_200_000, sample.egressBps)
  }

  @Test
  fun `N65 no media count, a first reading, a same-instant reading or a count that went backwards is no media rate`() {
    assertNull(LinkMeter().read(withMedia(0, 5_000), nowMs = 1_000).second.mediaBps, "no interval")
    val (meter, _) = LinkMeter().read(withMedia(0, 5_000), nowMs = 1_000)
    assertNull(meter.read(withMedia(1_000, null), nowMs = 2_000).second.mediaBps, "RTMPS: no count")
    assertNull(meter.read(withMedia(1_000, 6_000), nowMs = 1_000).second.mediaBps, "same instant")
    assertNull(meter.read(withMedia(1_000, 4_000), nowMs = 2_000).second.mediaBps, "a new connection's count")
    val (unknown, _) = LinkMeter().read(withMedia(0, null), nowMs = 1_000)
    assertNull(unknown.read(withMedia(1_000, 6_000), nowMs = 2_000).second.mediaBps, "nothing to count from")
  }

  @Test
  fun `N65 a media count that did not move is zero, not no reading`() {
    val (meter, _) = LinkMeter().read(withMedia(0, 7_000), nowMs = 1_000)
    assertEquals(0, meter.read(withMedia(0, 7_000), nowMs = 2_000).second.mediaBps)
  }
}
