package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * N65's replay of R-SRRA (build 1549, 2026-12-01, the ledger's lines 322-330), by hand, in a closed loop: on air at
 * 21:15:11.5 (0 ms here), a reading a second. The encoder sends 1.5 times what it is asked (the brief's 1.4-1.6; the tap
 * read 1.35M as about 1.84 Mb/s and 1.8M as 2.6-3.0). The link carries cleanly up to 3_246_774 b/s, the egress the
 * ledger records at the 21:15:51.5 raise, and chokes past it with lock 2's drops and loss (the ledger's 21:17:48-58,
 * at the low end: 44 dropped, 17 lost, a 2 s send buffer). The model leaves out VBR's single seconds over its mean
 * (the tap's 681 and 809 kB/s at 21:16:14 and 21:16:22): whether they choke this link is the device check's.
 */
class BitrateRegulatorReplayTest {
  private val latency = 2_000

  private data class Second(val atMs: Long, val regulated: Regulated, val outputBps: Long)

  /** Readings from 1 s to [toMs]; with [measured] false the sink counts nothing, as before N65. */
  private fun replay(toMs: Long, measured: Boolean): List<Second> {
    var state = BitrateRegulator.sessionStarted()
    val seconds = mutableListOf<Second>()
    for (t in 1_000L..toMs step 1_000) {
      val output = state.askedBps.toLong() * 3 / 2
      val choke = output > CARRIED_BPS
      val link =
        if (choke) LinkSample(44, 17, 2_000, null, CARRIED_BPS, bytes = 0, mediaBps = output.takeIf { measured })
        else LinkSample(0, 0, 50, null, output, bytes = 0, mediaBps = output.takeIf { measured })
      val regulated = BitrateRegulator.regulate(state, link, t, Transport.SRT, latency)
      seconds += Second(t, regulated, output)
      state = regulated.state
    }
    return seconds
  }

  @Test
  fun `R-SRRA the encoder is never asked 3_0M, and the output stays under the link's carry through 21_17_36`() {
    val seconds = replay(AROUND_21_17_36_MS, measured = true)
    for (second in seconds) {
      assertTrue(second.outputBps <= CARRIED_BPS, "output ${second.outputBps} at ${second.atMs}")
      assertTrue(second.regulated.state.askedBps < Encode.CEILING_BPS, "asked ${second.regulated.state.askedBps} at ${second.atMs}")
      val move = second.regulated.move
      assertTrue(move != BitrateMove.DROPS && move != BitrateMove.BACKLOG, "a cut at ${second.atMs}")
    }
    val at = seconds.first { it.atMs == AT_21_15_51_MS }.regulated.state
    assertTrue(at.askedBps < Encode.CEILING_BPS, "21:15:51.5 asked ${at.askedBps}")
  }

  @Test
  fun `R-SRRA the regulator before N65, in the same model, raises the encoder into a choke and cuts`() {
    // With nothing measured the encoder is asked the desired output: 2_592_000 asked sends 3_888_000, over the carry.
    val seconds = replay(AROUND_21_17_36_MS, measured = false)
    assertTrue(seconds.any { it.outputBps > CARRIED_BPS }, "the old regulator sent more than the link carried")
    assertTrue(seconds.any { it.regulated.move == BitrateMove.DROPS || it.regulated.move == BitrateMove.BACKLOG }, "and cut")
  }

  private companion object {
    /** The ledger's egress at the 21:15:51.5 raise: the most the link is known to have carried cleanly. */
    const val CARRIED_BPS = 3_246_774L
    const val AT_21_15_51_MS = 40_000L

    /** 21:17:36 is 144.5 s on air: the reading after it. */
    const val AROUND_21_17_36_MS = 145_000L
  }
}
