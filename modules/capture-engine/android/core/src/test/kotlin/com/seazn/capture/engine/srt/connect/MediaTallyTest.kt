package com.seazn.capture.engine.srt.connect

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N65: the bytes the muxer handed the SRT sink on one connection, every write counted before the start gate and the
 * send, so neither SRT's retransmits nor a full send buffer change it. The Link poller reads it beside libsrt's counters,
 * and the core's [com.seazn.capture.engine.core.LinkMeter] turns it into a rate, as it does egress.
 */
class MediaTallyTest {
  private val tally = MediaTally()

  @Test
  fun `each write adds its bytes, from the connection's own connect`() {
    tally.connected()
    tally.wrote(1_316)
    tally.wrote(1_316)
    tally.wrote(188)
    assertEquals(2_820L, tally.bytes)
  }

  @Test
  fun `a new connection counts from none, as libsrt's counters do`() {
    tally.connected()
    tally.wrote(1_316)
    tally.connected()
    assertEquals(0L, tally.bytes)
    tally.wrote(188)
    assertEquals(188L, tally.bytes)
  }

  @Test
  fun `nothing written reads none`() {
    assertEquals(0L, tally.bytes)
    tally.connected()
    assertEquals(0L, tally.bytes)
  }

  @Test
  fun `a long broadcast's count does not wrap`() {
    // Three hours at 3 Mb/s is 4_050_000_000 bytes, past Int's 2_147_483_647.
    tally.connected()
    repeat(3) { tally.wrote(Int.MAX_VALUE) }
    assertEquals(3L * Int.MAX_VALUE, tally.bytes)
  }
}
