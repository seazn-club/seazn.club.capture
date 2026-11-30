package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Stage A, Task 6: the score page's one channel to the app, its title. Expected values are the plan's Global
 * Constraints (health channel): `seazn-overlay:ready`, `seazn-overlay:alive:<n>`, `seazn-overlay:stale`,
 * `seazn-overlay:fresh`; anything else is ignored.
 */
class TitleSignalTest {
  @Test
  fun `ready parses`() {
    assertEquals(PageSignal.Ready, TitleSignal.parse("seazn-overlay:ready"))
  }

  @Test
  fun `alive with count parses`() {
    assertEquals(PageSignal.Alive(0), TitleSignal.parse("seazn-overlay:alive:0"))
    assertEquals(PageSignal.Alive(42), TitleSignal.parse("seazn-overlay:alive:42"))
  }

  @Test
  fun `stale parses`() {
    assertEquals(PageSignal.Stale, TitleSignal.parse("seazn-overlay:stale"))
  }

  @Test
  fun `fresh parses`() {
    assertEquals(PageSignal.Fresh, TitleSignal.parse("seazn-overlay:fresh"))
  }

  @Test
  fun `alive with no number is ignored`() {
    assertNull(TitleSignal.parse("seazn-overlay:alive:x"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:"))
    assertNull(TitleSignal.parse("seazn-overlay:alive"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:-1"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:+1"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:99999999999"))
  }

  @Test
  fun `the words are exact, case and all`() {
    assertNull(TitleSignal.parse("seazn-overlay:READY"))
    assertNull(TitleSignal.parse("Seazn-overlay:ready"))
    assertNull(TitleSignal.parse(" seazn-overlay:ready"))
    assertNull(TitleSignal.parse("seazn-overlay:ready "))
    assertNull(TitleSignal.parse("seazn-overlay:"))
    assertNull(TitleSignal.parse("seazn-overlay:failed"))
  }

  @Test
  fun `any other title is ignored`() {
    assertNull(TitleSignal.parse("Seazn"))
    assertNull(TitleSignal.parse("about:blank"))
    assertNull(TitleSignal.parse(null))
    assertNull(TitleSignal.parse(""))
  }

  @Test
  fun `a 200 character title is ignored, even one that would read as alive`() {
    val prefix = "seazn-overlay:alive:"
    val long = prefix + "1".padStart(200 - prefix.length, '0')
    assertEquals(200, long.length)
    assertNull(TitleSignal.parse(long))
    assertNull(TitleSignal.parse("x".repeat(200)))
  }
}
