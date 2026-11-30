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

  @Test
  fun `no page until one is loaded, so the viewfinder stays direct`() {
    val page = OverlayPageRules()
    assertFalse(page.shows)
    assertFalse(ViewfinderRoute.routes(page = page.shows, mayDrawOnPreview = true))
  }

  @Test
  fun `a loaded page shows, and the route may follow it`() {
    val page = OverlayPageRules()
    assertTrue(page.load())
    page.loaded()
    assertTrue(page.shows)
    assertTrue(ViewfinderRoute.routes(page = page.shows, mayDrawOnPreview = true))
  }

  @Test
  fun `a load the display refused shows nothing`() {
    val page = OverlayPageRules()
    assertTrue(page.load())
    page.refused()
    assertFalse(page.shows)
    assertFalse(page.failed(), "no page, so nothing to fail")
    assertFalse(page.follows(mainFrame = true, redirect = true))
  }

  @Test
  fun `a load asked for shows nothing until it is on the display`() {
    val page = OverlayPageRules()
    page.load()
    assertFalse(page.shows)
  }

  @Test
  fun `a cleared page shows nothing, and a later load shows again`() {
    val page = OverlayPageRules()
    page.load()
    page.loaded()
    page.clear()
    assertFalse(page.shows)
    assertTrue(page.load())
    page.loaded()
    assertTrue(page.shows)
  }

  @Test
  fun `after release nothing loads or shows`() {
    val page = OverlayPageRules()
    page.load()
    page.loaded()
    page.release()
    assertFalse(page.shows)
    assertFalse(page.load())
    page.loaded()
    assertFalse(page.shows)
  }

  @Test
  fun `a failure is said once per load`() {
    val page = OverlayPageRules()
    page.load()
    assertTrue(page.failed())
    assertFalse(page.failed(), "a second main-frame error of the same load says nothing more")
    page.load()
    assertTrue(page.failed(), "a new load can fail again")
  }

  @Test
  fun `a failure after release says nothing`() {
    val page = OverlayPageRules()
    page.load()
    page.release()
    assertFalse(page.failed())
  }

  @Test
  fun `only a main-frame server redirect of the load is followed, until the page first finishes`() {
    val page = OverlayPageRules()
    page.load()
    assertTrue(page.follows(mainFrame = true, redirect = true))
    assertFalse(page.follows(mainFrame = true, redirect = false), "a script's or a link's navigation")
    assertFalse(page.follows(mainFrame = false, redirect = true), "a frame's")
    assertFalse(page.follows(mainFrame = false, redirect = false))
    page.finished()
    assertFalse(page.follows(mainFrame = true, redirect = true), "after the first load, nothing")
  }

  @Test
  fun `nothing is followed before any load or after release`() {
    val page = OverlayPageRules()
    assertFalse(page.follows(mainFrame = true, redirect = true))
    page.load()
    page.release()
    assertFalse(page.follows(mainFrame = true, redirect = true))
  }

  @Test
  fun `a new load allows its own redirect again`() {
    val page = OverlayPageRules()
    page.load()
    page.finished()
    page.load()
    assertTrue(page.follows(mainFrame = true, redirect = true))
  }

  @Test
  fun `a clear allows no redirect`() {
    val page = OverlayPageRules()
    page.load()
    page.clear()
    assertFalse(page.follows(mainFrame = true, redirect = true))
    assertEquals(false, page.shows)
  }
}
