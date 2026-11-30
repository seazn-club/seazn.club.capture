package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

/**
 * Stage A, Task 6: the score page host's rules, pure. Expected values are the controller's rulings for Task 6 (1: a
 * detach naming a texture the host no longer holds is ignored, an attach replaces; 3: no page loaded, no viewfinder
 * route) and spec §6.2.9 (no navigation away; a failure said once per load), never the code's.
 */
class OverlayHostRulesTest {
  private class Tex(val name: String) {
    override fun toString() = name
  }

  // ---- AttachedTexture: ruling 1 ----

  @Test
  fun `an old texture's detach after a new attach keeps the new one`() {
    val holder = AttachedTexture<Tex>()
    val old = Tex("old")
    val new = Tex("new")
    holder.attach(old)
    holder.attach(new)
    assertFalse(holder.detach(old), "the old processor's late release is ignored")
    assertSame(new, holder.held)
    assertTrue(holder.detach(new))
    assertNull(holder.held)
  }

  @Test
  fun `an attach replaces and names the texture it replaced`() {
    val holder = AttachedTexture<Tex>()
    val a = Tex("a")
    val b = Tex("b")
    assertNull(holder.attach(a))
    assertSame(a, holder.attach(b))
    assertSame(b, holder.held)
  }

  @Test
  fun `the same texture attached twice replaces nothing`() {
    val holder = AttachedTexture<Tex>()
    val a = Tex("a")
    holder.attach(a)
    assertNull(holder.attach(a))
    assertSame(a, holder.held)
  }

  @Test
  fun `a second detach, or one with nothing held, does nothing`() {
    val holder = AttachedTexture<Tex>()
    val a = Tex("a")
    assertFalse(holder.detach(a))
    holder.attach(a)
    assertTrue(holder.detach(a))
    assertFalse(holder.detach(a))
  }

  @Test
  fun `a texture detached and attached again is held again`() {
    val holder = AttachedTexture<Tex>()
    val a = Tex("a")
    holder.attach(a)
    holder.detach(a)
    holder.attach(a)
    assertSame(a, holder.held)
  }

  // ---- PairingPage: ruling 2 (the page is the pairing's, never the streamer's) ----

  private class FakeHost : PageHost<Tex> {
    val calls = mutableListOf<String>()
    var page = false

    override fun attach(texture: Tex) {
      calls += "attach $texture"
    }

    override fun detach(texture: Tex) {
      calls += "detach $texture"
    }

    override fun hasPage() = page

    override fun release() {
      calls += "release"
    }
  }

  private class Made {
    val hosts = mutableListOf<FakeHost>()

    fun make() = FakeHost().also { hosts += it }
  }

  @Test
  fun `no pairing, no host and no page`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.attach(Tex("t"))
    assertTrue(made.hosts.isEmpty(), "a processor's start makes no host")
    assertFalse(slot.hasPage())
  }

  @Test
  fun `a pairing's host is handed the texture a processor attached before it`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.attach(Tex("t"))
    slot.open()
    assertEquals(listOf("attach t"), made.hosts.single().calls)
  }

  @Test
  fun `a host with no page loaded shows none, so the viewfinder stays direct`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.open()
    assertFalse(slot.hasPage())
    made.hosts.single().page = true
    assertTrue(slot.hasPage())
  }

  @Test
  fun `a second open keeps the pairing's host`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.open()
    slot.open()
    assertEquals(1, made.hosts.size)
  }

  @Test
  fun `a streamer released and rebuilt only moves the texture, never the host`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.open()
    val first = Tex("first")
    val second = Tex("second")
    slot.attach(first)
    slot.attach(second)
    slot.detach(first) // the old processor's late release
    slot.detach(second)
    slot.attach(Tex("third"))
    val host = made.hosts.single()
    assertEquals(listOf("attach first", "attach second", "detach second", "attach third"), host.calls)
  }

  @Test
  fun `the unpair releases the host, and the next pairing gets a new one with the texture held`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.attach(Tex("t"))
    slot.open()
    made.hosts.single().page = true
    slot.close()
    assertEquals(listOf("attach t", "release"), made.hosts.single().calls)
    assertFalse(slot.hasPage())
    slot.attach(Tex("u"))
    slot.open()
    assertEquals(listOf("attach u"), made.hosts[1].calls)
  }

  @Test
  fun `a close with no pairing, or a second close, does nothing`() {
    val made = Made()
    val slot = PairingPage(made::make)
    slot.close()
    slot.open()
    slot.close()
    slot.close()
    assertEquals(listOf("release"), made.hosts.single().calls)
  }

  // ---- OverlayPageRules: ruling 3 and spec §6.2.9 ----

  // Made-up page addresses: the build's staging Seazn host, and others.
  private val page1 = "https://stg.seazn.club/overlay/fixtures/f1?k=ovl-made-up-1"
  private val page2 = "https://stg.seazn.club/overlay/fixtures/f2?k=ovl-made-up-2"
  private val moved = "https://stg.seazn.club/overlay/v2/fixtures/f1?k=ovl-made-up-1"
  private val foreign = "https://evil.example/overlay"
  private val plain = "http://stg.seazn.club/overlay/fixtures/f1"
  private val lookalike = "https://stg.seazn.club.evil.example/overlay"
  private val production = "https://seazn.club/overlay/fixtures/f1?k=ovl-made-up-3"

  private fun loading(url: String = page1, env: Environment = Environment.STAGING) = OverlayPageRules().also { assertEquals(PageLoad.GO, it.load(url, env)) }

  @Test
  fun `no page until one is loaded, so the viewfinder stays direct`() {
    val page = OverlayPageRules()
    assertFalse(page.shows)
    assertFalse(ViewfinderRoute.routes(page = page.shows, mayDrawOnPreview = true))
  }

  @Test
  fun `a loaded page shows, and the route may follow it`() {
    val page = loading()
    page.loaded()
    assertTrue(page.shows)
    assertTrue(ViewfinderRoute.routes(page = page.shows, mayDrawOnPreview = true))
  }

  @Test
  fun `a load the display refused shows nothing`() {
    val page = loading()
    page.refused()
    assertFalse(page.shows)
    assertFalse(page.failed(), "no page, so nothing to fail")
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved))
  }

  @Test
  fun `a load asked for shows nothing until it is on the display`() {
    val page = loading()
    assertFalse(page.shows)
  }

  @Test
  fun `a cleared page shows nothing, and a later load shows again`() {
    val page = loading()
    page.loaded()
    page.clear()
    assertFalse(page.shows)
    assertEquals(PageLoad.GO, page.load(page2, Environment.STAGING))
    page.loaded()
    assertTrue(page.shows)
  }

  @Test
  fun `after release nothing loads or shows`() {
    val page = loading()
    page.loaded()
    page.release()
    assertFalse(page.shows)
    assertEquals(PageLoad.RELEASED, page.load(page1, Environment.STAGING))
    page.loaded()
    assertFalse(page.shows)
  }

  @Test
  fun `a load off the seazn host is never made`() {
    for (url in listOf(foreign, plain, lookalike, "", "about:blank")) {
      val page = OverlayPageRules()
      assertEquals(PageLoad.OFF_SEAZN, page.load(url, Environment.STAGING), url)
      page.loaded()
      assertFalse(page.shows, url)
    }
  }

  /** Task 7, carry 4: the build's own Seazn host, beside the policy's pin: never another build's. */
  @Test
  fun `a load on another build's seazn host is never made`() {
    val page = OverlayPageRules()
    assertEquals(PageLoad.OFF_SEAZN, page.load(production, Environment.STAGING))
    assertEquals(PageLoad.OFF_SEAZN, page.load(page1, Environment.PRODUCTION))
    page.loaded()
    assertFalse(page.shows)
    assertEquals(PageLoad.GO, page.load(production, Environment.PRODUCTION))
  }

  @Test
  fun `a failure is said once per load`() {
    val page = loading()
    assertTrue(page.failed())
    assertFalse(page.failed(), "a second main-frame error of the same load says nothing more")
    page.load(page1, Environment.STAGING)
    assertTrue(page.failed(), "a new load can fail again")
  }

  @Test
  fun `a failure after release says nothing`() {
    val page = loading()
    page.release()
    assertFalse(page.failed())
  }

  @Test
  fun `only a main-frame server redirect of the load is followed, until the page first finishes`() {
    val page = loading()
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = moved))
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = false, url = moved), "a script's or a link's navigation")
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = false, redirect = true, url = moved), "a frame's")
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = false, redirect = false, url = moved))
    assertTrue(page.started(moved))
    page.finished()
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved), "after the first load, nothing")
  }

  @Test
  fun `a redirect within the seazn host is followed`() {
    val page = loading()
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = moved))
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = page2))
  }

  @Test
  fun `a redirect off the seazn host is refused`() {
    for (url in listOf(foreign, plain, lookalike, production)) {
      val page = loading()
      assertEquals(PageNavigation.FAIL, page.navigate(mainFrame = true, redirect = true, url = url), url)
    }
  }

  @Test
  fun `a production page's redirect to staging is refused`() {
    val page = loading(production, Environment.PRODUCTION)
    assertEquals(PageNavigation.FAIL, page.navigate(mainFrame = true, redirect = true, url = page1))
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = "https://seazn.club/overlay/v2"))
  }

  @Test
  fun `nothing is followed before any load or after release`() {
    val page = OverlayPageRules()
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved))
    page.load(page1, Environment.STAGING)
    page.release()
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved))
  }

  @Test
  fun `a new load allows its own redirect again`() {
    val page = loading()
    page.started(page1)
    page.finished()
    page.load(page2, Environment.STAGING)
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = moved))
  }

  @Test
  fun `a late finish from the previous load leaves the new load's redirect allowed`() {
    val page = loading()
    page.started(page1)
    page.load(page2, Environment.STAGING)
    page.finished() // the first load's, landing after the second was asked for
    assertEquals(PageNavigation.FOLLOW, page.navigate(mainFrame = true, redirect = true, url = moved))
    assertTrue(page.started(page2))
    page.finished()
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved), "the new load's own finish counts")
  }

  @Test
  fun `a clear allows no redirect`() {
    val page = loading()
    page.clear()
    assertEquals(PageNavigation.REFUSE, page.navigate(mainFrame = true, redirect = true, url = moved))
    assertEquals(false, page.shows)
  }

  @Test
  fun `a page that starts off the seazn host fails`() {
    for (url in listOf(foreign, plain, lookalike, production)) {
      val page = loading()
      assertFalse(page.started(url), url)
    }
  }

  @Test
  fun `a page that starts on the seazn host is kept, a reload or a form post included`() {
    val page = loading()
    assertTrue(page.started(page1))
    assertTrue(page.started(page2), "a same-host navigation shouldOverrideUrlLoading never saw stays on Seazn")
  }

  @Test
  fun `the blank page the host loads itself always starts`() {
    val page = loading()
    assertTrue(page.started("about:blank"))
    page.clear()
    assertTrue(page.started("about:blank"))
    assertTrue(OverlayPageRules().started("about:blank"))
  }

  @Test
  fun `with nothing asked, only the blank page starts`() {
    val page = OverlayPageRules()
    assertFalse(page.started(page1))
    val cleared = loading()
    cleared.clear()
    assertFalse(cleared.started(page1))
  }

  @Test
  fun `the page is heard only once this load has started`() {
    val page = loading()
    page.loaded()
    assertFalse(page.hears, "a title before the load starts is the old page's")
    page.started(page1)
    assertTrue(page.hears)
    page.load(page2, Environment.STAGING)
    page.loaded()
    assertFalse(page.hears, "the previous page's late title")
    page.clear()
    page.started("about:blank")
    assertFalse(page.hears, "a cleared page says nothing")
  }
}
