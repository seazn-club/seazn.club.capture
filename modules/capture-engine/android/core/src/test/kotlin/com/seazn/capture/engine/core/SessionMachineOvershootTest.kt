package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * N65 on air: the encoder is asked the regulator's desired output over the measured ratio ([Regulation.askedBps]), and
 * SRT's cap follows what it is asked, at a connect as at a move. A `bitrate` line names the encoder's target (`target`)
 * when it is not the desired output (`to`), and the ratio (`headroom`) when it is not 1.0; a move of the ratio alone is
 * reason `overshoot`. Every number is worked by hand.
 */
class SessionMachineOvershootTest {
  private var bytes = 0L
  private var media = 0L

  /** One second's reading: 500k of egress (under F-P5-7's gate, so nothing raises) and [mediaBps] handed the sink. */
  private fun second(mediaBps: Long): LinkCounters {
    bytes += 62_500
    media += mediaBps / 8
    return LinkCounters(bytes, 0, 0, 0, 0, 20, 50, null, mediaBytes = media)
  }

  /** A second of frames, then the reading, as the Link poller sends it. */
  private fun MachineRig.reading(mediaBps: Long, feeding: Boolean = true): List<Command> {
    advance(1_000, feeding = feeding)
    return send(Input.Link(1, second(mediaBps)))
  }

  private fun List<Command>.moves() = filter { it is Command.SetBitrate || it is Command.SetMaxBw }

  private fun List<Command>.bitrateLines() = filterIsInstance<Command.Record>().map { it.entry }.filter { it.kind == "bitrate" }

  /**
   * Connected, a second of frames (live()), then readings a second apart, each 2_250_000 b/s of media at 1_500_000
   * asked: a sample of 1_500. The first reading starts the settle, counted from the connect's own zero; the second is
   * 1 s in; the third moves the ratio to 1_000 + 500 × 10 / 100 = 1_050, which would ask 1_500_000_000 / 1_050 =
   * 1_428_571, 71_429 off, under 5% of 1_500_000 (75_000); the fourth to 1_050 + 450 × 10 / 100 = 1_095, which asks
   * 1_500_000_000 / 1_095 = 1_369_863, 130_137 off.
   */
  private fun overshot(rig: MachineRig): List<Command> {
    repeat(3) { assertEquals(emptyList(), rig.reading(2_250_000).moves(), "reading ${it + 1}") }
    return rig.reading(2_250_000)
  }

  @Test
  fun `N65 the ratio re-asks the encoder on air, and the line says overshoot with the target asked and the ratio`() {
    val rig = MachineRig().live()
    val commands = overshot(rig)
    // SRTO_MAXBW at 1_369_863: (1_369_863 + 128_000) × 115 / 100 = 1_722_542, × 2 / 8 = 430_635.
    assertEquals(listOf(Command.SetBitrate(1, 1_369_863), Command.SetMaxBw(1, 430_635)), commands.moves())
    val reading = listOf("egressBps" to 500_000L, "dropped" to 0L, "lost" to 0L, "sendBufferMs" to 50, "bandwidthBps" to null)
    val said = listOf("target" to 1_369_863, "headroom" to 1.095)
    assertEquals(listOf("from" to 1_500_000, "to" to 1_500_000, "reason" to BitrateMove.OVERSHOOT) + reading + said, commands.bitrateLines().single().fields)
  }

  @Test
  fun `N65 a reconnect asks the encoder the corrected target, and caps SRT at it`() {
    val rig = MachineRig().live()
    overshot(rig)
    // A clean link's drop restores the healthy output, 1_500_000, where it was: the encoder keeps 1_369_863.
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    rig.advance(2_000)
    val connect = rig.connects().last()
    assertEquals(1_369_863, connect.startBitrateBps)
    assertEquals(430_635L, connect.maxBwBytesPerSecond)
  }

  @Test
  fun `N65 a raise asks the encoder the raised output over the ratio, and every line names the target it set`() {
    // A clean 4 Mbps link and an encoder that sends 1.5 times what it is asked. The desired output climbs; the encoder
    // is asked less than it, and each SetBitrate is the target its line names, or the desired output when they agree.
    val rig = MachineRig()
    var asked = Encode.START_BPS
    var sent = 0L
    var bits = 0L
    rig.link = { _ ->
      rig.commands.filterIsInstance<Command.SetBitrate>().lastOrNull()?.let { asked = it.bps }
      sent += 500_000
      bits += asked.toLong() * 3 / 2
      LinkCounters(sent, 0, 0, 0, 0, 20, 50, null, mediaBytes = bits / 8)
    }
    rig.live()
    rig.advance(25_000)
    val lines = rig.records("bitrate")
    val raise = lines.first { it.field("reason") == BitrateMove.RAISE }
    assertEquals(1_800_000, raise.field("to"))
    assertTrue((raise.field("target") as Int) < 1_800_000, "asked under the raised output: ${raise.fields}")
    assertEquals(lines.map { it.field("target") ?: it.field("to") }, rig.sent<Command.SetBitrate>().map { it.bps })
  }

  @Test
  fun `N65 our camera taken, the slate on air, measures no ratio`() {
    val rig = MachineRig().live()
    rig.send(Input.CameraContended)
    repeat(6) { rig.reading(2_250_000) }
    val regulation = rig.session.regulation
    assertEquals(1_000, regulation.ratioPermille)
    assertNull(regulation.settleFromMs)
    assertTrue(rig.sent<Command.SetBitrate>().isEmpty())
  }

  @Test
  fun `N65 a second with no frame starts the settle again, and frames back start it from there`() {
    val rig = MachineRig().live()
    rig.reading(2_250_000)
    assertEquals(rig.mono, rig.session.regulation.settleFromMs, "the first reading starts it")
    // The rig's frames come every 500 ms; a reading 1_000 ms after the last one is a gap.
    rig.reading(2_250_000, feeding = false)
    assertNull(rig.session.regulation.settleFromMs)
    rig.reading(2_250_000)
    assertEquals(rig.mono, rig.session.regulation.settleFromMs)
    assertEquals(1_000, rig.session.regulation.ratioPermille)
  }

  @Test
  fun `N65 a new network on air asks the encoder the restarted output over the ratio`() {
    val rig = MachineRig().live()
    val floored = Regulation(500_000, askedBps = 500_000, ratioPermille = 1_500, lastCutAtMs = rig.mono)
    rig.phase = (rig.phase as Phase.OnAir).let { it.copy(session = it.session.copy(regulation = floored)) }
    // The start rate, 1_500_000, over 1.5 is 1_000_000: SRTO_MAXBW (1_000_000 + 128_000) × 115 / 100 × 2 / 8 = 324_300.
    val step = Transports.newNetwork(rig.phase)
    assertEquals(listOf(Command.SetBitrate(1, 1_000_000), Command.SetMaxBw(1, 324_300)), step.commands.moves())
    val line = step.commands.bitrateLines().single()
    assertEquals(listOf("from" to 500_000, "to" to 1_500_000, "reason" to BitrateMove.NEW_NETWORK, "target" to 1_000_000, "headroom" to 1.5), line.fields)
  }

  @Test
  fun `N65 a drop's line names the encoder's target and the ratio when they differ`() {
    val rig = MachineRig().live()
    val held = Regulation(750_000, healthyTargetBps = 1_500_000, askedBps = 500_000, ratioPermille = 1_500)
    rig.phase = (rig.phase as Phase.OnAir).let { it.copy(session = it.session.copy(regulation = held)) }
    rig.send(Input.Dropped(1, DropReason.ENDPOINT_CLOSED, null))
    val line = rig.records("bitrate").single()
    assertEquals(listOf("from" to 750_000, "to" to 1_500_000, "reason" to BitrateMove.DROP_RESTORED, "target" to 1_000_000, "headroom" to 1.5), line.fields)
  }

  @Test
  fun `N65 with no media count the lines and commands are as before`() {
    // The same readings with nothing counted: the encoder is asked the desired output and no line names either field.
    val rig = MachineRig().live()
    repeat(4) {
      rig.advance(1_000)
      bytes += 62_500
      assertTrue(rig.send(Input.Link(1, LinkCounters(bytes, 0, 0, 0, 0, 20, 50, null))).moves().isEmpty())
    }
    assertEquals(1_000, rig.session.regulation.ratioPermille)
    assertEquals(1_500_000, rig.session.regulation.askedBps)
  }
}
