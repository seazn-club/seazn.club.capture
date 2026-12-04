package com.seazn.capture.engine.adapter

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * N74 B (R-ZEE5's trace): `media-default` ran at nice 0 for the whole of build 1596's trace, though it is made as a
 * `HandlerThread` at video priority (-10), whose run sets it. Each streamer's build now reads the looper thread's
 * priority on it and sets video priority again when it is not, saying what it found.
 */
class KeptPriorityTest {
  private val video = -10

  @Test
  fun `a thread at the wanted priority is left, and nothing is said`() {
    val set = mutableListOf<Int>()
    val said = mutableListOf<Int?>()
    KeptPriority.keep(video, read = { -10 }, set = set::add, said = said::add)
    assertEquals(emptyList<Int>(), set)
    assertEquals(emptyList<Int?>(), said)
  }

  @Test
  fun `a thread found elsewhere is set to it again, and what was found is said`() {
    for (found in listOf(0, -16, 10)) {
      val set = mutableListOf<Int>()
      val said = mutableListOf<Int?>()
      KeptPriority.keep(video, read = { found }, set = set::add, said = said::add)
      assertEquals(listOf(video), set, "found $found")
      assertEquals(listOf<Int?>(found), said)
    }
  }

  @Test
  fun `a read or a set that throws is said as unknown, never thrown on the looper`() {
    val said = mutableListOf<Int?>()
    KeptPriority.keep(video, read = { throw SecurityException("made up") }, set = {}, said = said::add)
    KeptPriority.keep(video, read = { 0 }, set = { throw SecurityException("made up") }, said = said::add)
    assertEquals(listOf(null, 0), said)
  }
}
