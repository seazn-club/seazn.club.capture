package com.seazn.capture.engine.adapter

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N71: what the mic's own reader does with each `AudioRecord.read` answer. A stop says so first, whatever the read
 * returned: the stop's `AudioRecord.stop` wakes a blocked read with 0 or a part, which is no error (R-489H: "Unknown audio
 * record error: 0" around a reconnect). Otherwise bytes are data, 0 is nothing yet, and below 0 is AudioRecord's error.
 */
class MicReadTest {
  @Test
  fun `bytes while reading are data`() = assertEquals(MicRead.Data, MicRead.of(4_096, reading = true))

  @Test
  fun `nothing while reading is no error`() = assertEquals(MicRead.Idle, MicRead.of(0, reading = true))

  @Test
  fun `below zero while reading is AudioRecord's error`() = assertEquals(MicRead.Failed(-6), MicRead.of(-6, reading = true))

  @Test
  fun `a stop ends the reading whatever the read returned`() {
    for (length in listOf(4_096, 12, 0, -3, -6)) assertEquals(MicRead.Stop, MicRead.of(length, reading = false), "read $length")
  }
}
