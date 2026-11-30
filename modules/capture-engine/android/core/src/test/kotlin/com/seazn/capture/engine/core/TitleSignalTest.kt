package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Stage A, Task 6: the score page's one channel to the app, its title. The channel's words, their patterns and its cap
 * are the vendored contract's, held by [TitleContractTest]; what is here is what the contract cannot say: a title that
 * is no word at all, a near miss of one, and the page's own title.
 */
class TitleSignalTest {
  @Test
  fun `alive with no count, or a count that is no count, is ignored`() {
    assertNull(TitleSignal.parse("seazn-overlay:alive:x"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:"))
    assertNull(TitleSignal.parse("seazn-overlay:alive"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:-1"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:+1"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:01"))
    assertNull(TitleSignal.parse("seazn-overlay:alive:1 "))
    assertNull(TitleSignal.parse("seazn-overlay:alive:١"))
  }

  @Test
  fun `the words are exact, case and all`() {
    assertNull(TitleSignal.parse("seazn-overlay:READY"))
    assertNull(TitleSignal.parse("Seazn-overlay:ready"))
    assertNull(TitleSignal.parse(" seazn-overlay:ready"))
    assertNull(TitleSignal.parse("seazn-overlay:ready "))
    assertNull(TitleSignal.parse("seazn-overlay:"))
    assertNull(TitleSignal.parse("seazn-overlay:failed"))
    assertNull(TitleSignal.parse("seazn-overlay:ready:1"))
    assertNull(TitleSignal.parse("seazn-overlay:card-on"))
    assertNull(TitleSignal.parse("seazn-overlay:card-off"))
    assertNull(TitleSignal.parse("seazn-overlay:card:x"))
  }

  @Test
  fun `a card word keeps its id whole, colons and all`() {
    assertEquals(PageSignal.CardOn("a:b:c"), TitleSignal.parse("seazn-overlay:card-on:a:b:c"))
    assertEquals(PageSignal.CardOff("card-on:x"), TitleSignal.parse("seazn-overlay:card-off:card-on:x"))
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
    val long = prefix + "1".repeat(200 - prefix.length)
    assertEquals(200, long.length)
    assertNull(TitleSignal.parse(long))
    assertNull(TitleSignal.parse("x".repeat(200)))
  }
}
