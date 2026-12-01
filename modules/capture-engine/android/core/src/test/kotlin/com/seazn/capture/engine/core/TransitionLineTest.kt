package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Stall fix D (the on-air stall diagnosis §4 D): every lock, wake and focus change is a record line,
 * `transition {state}`, held broadcast or not, so the record alone shows a stall beside the change that caused it.
 */
class TransitionLineTest {
  @Test
  fun `each transition is one line, with its wire word, on air and off`() {
    val rig = MachineRig().paired()
    rig.send(Input.Transitioned(Transition.SCREEN_OFF))
    rig.live()
    rig.send(Input.Transitioned(Transition.SCREEN_ON))
    rig.send(Input.Transitioned(Transition.FOCUS_LOST))
    rig.send(Input.Transitioned(Transition.FOCUS_GAINED))
    assertEquals(
      listOf("screen-off", "screen-on", "focus-lost", "focus-gained"),
      rig.records("transition").map { it.field("state") },
    )
    assertEquals(listOf(listOf("state")), rig.records("transition").map { line -> line.fields.map { it.first } }.distinct())
  }

  @Test
  fun `the line's kind is in the allow-list and its key is plain`() {
    val list = Shared.read("scrub/allow-list.json")
    assertEquals(true, list.getJSONObject("kinds").has("transition"))
    val plain = list.getJSONArray("plain").let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    assertEquals(true, "state" in plain)
  }
}
