package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Stage A: the overlay policy decides when the score page is loaded, drawn, held stale, removed and reloaded. Times
 * are ms, read from the test's own clock; every expected value is the plan's (Global Constraints, Review Focus 1–5) or
 * the controller's rulings for Task 2, never the policy's.
 */
class OverlayPolicyTest {
  private val env = Environment.STAGING
  private val url = "https://stg.seaznsports.com/overlay/fixtures/f1?k=ovl-7c1e9a2b4d"
  private val other = "https://stg.seaznsports.com/overlay/fixtures/f2?k=ovl-3f8d6b0a1e"
  private val phone = ScoreOverlay(ScoreSource.PHONE, url)
  private val server = ScoreOverlay(ScoreSource.SERVER, url)

  /** Every line and every printed value a run produced: the URL must be in none of them. */
  private val seen = mutableListOf<String>()
  private var lineCount = 0

  private fun keep(step: Pair<OverlayState, OverlayOut>): Pair<OverlayState, OverlayOut> {
    lineCount += step.second.lines.size
    seen += step.second.lines.map { it.toString() }
    seen += step.first.toString()
    seen += step.second.toString()
    return step
  }

  /** The held broadcast's descriptor, a waiting answer while it is held, and one with no broadcast held. */
  private val match1 = OverlayFrom.Descriptor("sid-1")
  private val waitingWhileHeld = OverlayFrom.Waiting(heldSid = "sid-1")
  private val waitingAlone = OverlayFrom.Waiting(heldSid = null)

  private fun OverlayState.config(overlay: ScoreOverlay?, now: Long, from: OverlayFrom = waitingAlone, at: Environment = env) =
    keep(OverlayPolicy.onConfig(this, overlay, from, at, now))

  private fun OverlayState.signal(signal: PageSignal, now: Long) = keep(OverlayPolicy.onSignal(this, signal, now))

  private fun OverlayState.tick(now: Long) = keep(OverlayPolicy.onTick(this, now))

  private fun ready(overlay: ScoreOverlay = phone, now: Long = 0): OverlayState =
    OverlayPolicy.initial().config(overlay, now).first.signal(PageSignal.Ready, now).first

  private fun OverlayOut.kinds(): List<String> = lines.map { it.kind }

  private fun OverlayOut.field(kind: String, key: String): Any? = lines.single { it.kind == kind }.fields.toMap()[key]

  private fun assertNoUrl() {
    for (text in seen) {
      assertFalse(url in text, "the url leaked: $text")
      assertFalse(other in text, "the url leaked: $text")
    }
  }

  @Test
  fun `phone source draws preview and encoder only after ready`() {
    val (loading, out) = OverlayPolicy.initial().config(phone, 0)
    assertEquals(OverlayWord.LOADING, out.word)
    assertFalse(out.drawEncoder)
    assertFalse(out.drawPreview)
    assertEquals(url, out.load)
    assertEquals("phone", out.field("overlay-source", "source"))
    val (_, ready) = loading.signal(PageSignal.Ready, 1_250)
    assertEquals(OverlayWord.READY, ready.word)
    assertTrue(ready.drawPreview && ready.drawEncoder)
    assertNull(ready.load)
    assertEquals(1_250L, ready.field("overlay-ready", "ms"))
    assertNoUrl()
  }

  @Test
  fun `server source never draws into the encoder`() {
    val (loading, first) = OverlayPolicy.initial().config(server, 0)
    assertEquals(url, first.load)
    val (ready, r) = loading.signal(PageSignal.Ready, 500)
    assertTrue(r.drawPreview)
    assertFalse(r.drawEncoder)
    val (stale, s) = ready.signal(PageSignal.Stale, 1_000)
    assertEquals(OverlayWord.STALE, s.word)
    assertTrue(s.drawPreview)
    assertFalse(s.drawEncoder)
    val (_, f) = stale.signal(PageSignal.Fresh, 2_000)
    assertEquals(OverlayWord.READY, f.word)
    assertTrue(f.drawPreview)
    assertFalse(f.drawEncoder)
    assertNoUrl()
  }

  @Test
  fun `no overlay draws nothing`() {
    val (_, out) = OverlayPolicy.initial().config(null, 0)
    assertEquals(OverlayWord.OFF, out.word)
    assertFalse(out.drawPreview || out.drawEncoder)
    assertNull(out.load)
    assertEquals(emptyList(), out.lines)
  }

  @Test
  fun `url off the Seazn host is refused`() {
    val refused =
      listOf(
        "http://stg.seaznsports.com/overlay/fixtures/f1",
        "https://evil.example/overlay/fixtures/f1",
        "https://stg.seaznsports.com.evil.example/overlay",
        // The production host on a staging build: the build's own host only.
        "https://seaznsports.com/overlay/fixtures/f1",
        "   ",
      )
    for (bad in refused) {
      val (_, out) = OverlayPolicy.initial().config(ScoreOverlay(ScoreSource.PHONE, bad), 0)
      assertEquals(OverlayWord.REFUSED, out.word, bad)
      assertNull(out.load, bad)
      assertFalse(out.drawPreview || out.drawEncoder, bad)
      assertEquals(listOf("overlay-refused"), out.kinds(), bad)
      assertEquals("host", out.field("overlay-refused", "reason"), bad)
      for (line in out.lines) assertFalse(bad.isNotBlank() && bad in line.toString(), bad)
    }
    // A staging page on a production build.
    val staging = OverlayPolicy.initial().config(phone, 0, at = Environment.PRODUCTION).second
    assertEquals(OverlayWord.REFUSED, staging.word)
    assertNull(staging.load)
    assertNoUrl()
  }

  @Test
  fun `a refused url is said once while it repeats`() {
    val bad = ScoreOverlay(ScoreSource.PHONE, "http://stg.seaznsports.com/overlay/fixtures/f1")
    val (refused, _) = OverlayPolicy.initial().config(bad, 0)
    val (_, again) = refused.config(bad, 5_000)
    assertEquals(OverlayWord.REFUSED, again.word)
    assertEquals(emptyList(), again.lines)
  }

  @Test
  fun `an empty overlay url is never drawn`() {
    val empty = ScoreOverlay(ScoreSource.PHONE, "")
    val (state, out) = OverlayPolicy.initial().config(empty, 0)
    assertEquals(OverlayWord.REFUSED, out.word)
    assertNull(out.load)
    assertEquals("host", out.field("overlay-refused", "reason"))
    // Nothing the page could say draws it, nor gets it a reload.
    for (signal in listOf(PageSignal.Ready, PageSignal.Alive, PageSignal.Fresh, PageSignal.Failed)) {
      val (after, out) = state.signal(signal, 1_000)
      assertEquals(OverlayWord.REFUSED, out.word, "$signal")
      assertFalse(out.drawPreview || out.drawEncoder, "$signal")
      assertNull(out.load)
      assertNull(after.tick(120_000).second.load, "$signal")
    }
    assertFalse(state.tick(120_000).second.let { it.drawPreview || it.drawEncoder || it.load != null })
  }

  @Test
  fun `display refused is refused with reason display`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0)
    val (refused, out) = loading.signal(PageSignal.DisplayRefused, 100)
    assertEquals(OverlayWord.REFUSED, out.word)
    assertFalse(out.drawPreview || out.drawEncoder)
    assertNull(out.load)
    assertEquals(listOf("overlay-refused"), out.kinds())
    assertEquals("display", out.field("overlay-refused", "reason"))
    // The same url again tries nothing; a ready that comes late draws nothing.
    assertNull(refused.config(phone, 200).second.load)
    assertFalse(refused.signal(PageSignal.Ready, 300).second.drawPreview)
    // A new url is tried.
    assertEquals(other, refused.config(ScoreOverlay(ScoreSource.PHONE, other), 400).second.load)
    assertNoUrl()
  }

  @Test
  fun `descriptor wins over waiting`() {
    val (waiting, _) = OverlayPolicy.initial().config(phone, 0)
    val (held, out) = waiting.config(server, 100, from = match1)
    assertFalse(out.drawEncoder)
    assertNull(out.load, "the same page, no reload")
    assertEquals("server", out.field("overlay-source", "source"))
    val (ready, r) = held.signal(PageSignal.Ready, 200)
    assertTrue(r.drawPreview)
    assertFalse(r.drawEncoder)
    val (still, later) = ready.config(phone, 300, from = waitingWhileHeld)
    assertFalse(later.drawEncoder)
    assertEquals(OverlayWord.READY, later.word)
    assertEquals(emptyList(), later.lines)
    assertFalse(still.signal(PageSignal.Alive, 400).second.drawEncoder)
    // A waiting answer with no overlay changes nothing either while the broadcast is held.
    assertEquals(OverlayWord.READY, ready.config(null, 500, from = waitingWhileHeld).second.word)
    assertNoUrl()
  }

  @Test
  fun `a later answer that says server or has none removes the overlay`() {
    val drawing = ready()
    val (byServer, s) = drawing.config(server, 1_000, from = match1)
    assertFalse(s.drawEncoder)
    assertTrue(s.drawPreview)
    assertNull(s.load)
    val (_, none) = byServer.config(null, 2_000, from = match1)
    assertEquals(OverlayWord.OFF, none.word)
    assertFalse(none.drawPreview || none.drawEncoder)
    assertEquals("none", none.field("overlay-source", "source"))
    // Back to phone on the same url: drawn again only after the page is ready.
    val (gone, _) = drawing.config(null, 3_000, from = match1)
    val (back, b) = gone.config(phone, 4_000, from = match1)
    assertEquals(url, b.load)
    assertFalse(b.drawEncoder)
    assertTrue(back.signal(PageSignal.Ready, 5_000).second.drawEncoder)
    assertNoUrl()
  }

  @Test
  fun `same url again does not reload`() {
    var state = ready()
    for (beat in 1..5) {
      val (next, out) = state.config(phone, beat * 5_000L, from = match1)
      assertNull(out.load, "beat $beat")
      assertEquals(OverlayWord.READY, out.word)
      assertEquals(emptyList(), out.lines)
      state = next
    }
    val next = ScoreOverlay(ScoreSource.PHONE, other)
    val (loading, out) = state.config(next, 30_000, from = match1)
    assertEquals(other, out.load)
    assertEquals(OverlayWord.LOADING, out.word)
    assertFalse(out.drawEncoder || out.drawPreview)
    val (_, again) = loading.config(next, 31_000, from = match1)
    assertNull(again.load)
    assertEquals(OverlayWord.LOADING, again.word)
    assertNoUrl()
  }

  @Test
  fun `stale removes the score only after 60 s continuous`() {
    val (stale, s) = ready().signal(PageSignal.Stale, 0)
    assertEquals(listOf("overlay-stale"), s.kinds())
    assertTrue(s.drawEncoder)
    val (stillStale, t) = stale.tick(59_999)
    assertEquals(OverlayWord.STALE, t.word)
    assertTrue(t.drawPreview && t.drawEncoder)
    val (fresh, f) = stillStale.signal(PageSignal.Fresh, 59_999)
    assertEquals(listOf("overlay-fresh"), f.kinds())
    val (again, _) = fresh.signal(PageSignal.Stale, 60_000)
    val (held, h) = again.tick(119_999)
    assertTrue(h.drawPreview && h.drawEncoder)
    assertEquals(emptyList(), h.lines)
    val (removed, r) = held.tick(120_000)
    assertEquals(OverlayWord.STALE, r.word)
    assertFalse(r.drawPreview || r.drawEncoder)
    assertEquals(listOf("overlay-removed"), r.kinds())
    assertEquals("stale", r.field("overlay-removed", "reason"))
    // Once: a later tick says nothing more.
    val (stillRemoved, later) = removed.tick(180_000)
    assertEquals(emptyList(), later.lines)
    assertFalse(later.drawEncoder)
    // Fresh restores at once.
    val (_, back) = stillRemoved.signal(PageSignal.Fresh, 181_000)
    assertEquals(OverlayWord.READY, back.word)
    assertTrue(back.drawPreview && back.drawEncoder)
    assertEquals(listOf("overlay-fresh"), back.kinds())
    assertNoUrl()
  }

  @Test
  fun `a second stale while stale does not restart the 60 s`() {
    val (stale, _) = ready().signal(PageSignal.Stale, 0)
    val (again, a) = stale.signal(PageSignal.Stale, 30_000)
    assertEquals(emptyList(), a.lines)
    assertFalse(again.tick(60_000).second.drawEncoder)
  }

  @Test
  fun `no alive for 30 s counts as stale`() {
    val start = ready()
    val (early, e) = start.tick(29_999)
    assertEquals(OverlayWord.READY, e.word)
    val (stale, s) = early.tick(30_000)
    assertEquals(OverlayWord.STALE, s.word)
    assertEquals(listOf("overlay-stale"), s.kinds())
    assertTrue(s.drawEncoder, "stale is still drawn until 60 s")
    // The 60 s count from the moment silence became stale.
    assertTrue(stale.tick(89_999).second.drawEncoder)
    assertFalse(stale.tick(90_000).second.drawEncoder)
    // An alive within 30 s keeps it ready, and resets the count.
    val (alive, _) = start.signal(PageSignal.Alive, 20_000)
    assertEquals(OverlayWord.READY, alive.tick(49_999).second.word)
    assertEquals(OverlayWord.STALE, alive.tick(50_000).second.word)
    // An alive after silence made it stale brings it back.
    val (_, back) = stale.signal(PageSignal.Alive, 40_000)
    assertEquals(OverlayWord.READY, back.word)
    assertEquals(listOf("overlay-fresh"), back.kinds())
  }

  @Test
  fun `a late tick counts stale from when the silence reached 30 s`() {
    val (stale, s) = ready().tick(45_000)
    assertEquals(OverlayWord.STALE, s.word)
    assertTrue(stale.tick(89_999).second.drawEncoder)
    assertFalse(stale.tick(90_000).second.drawEncoder)
    // A tick already past both says both, in order.
    assertEquals(listOf("overlay-stale", "overlay-removed"), ready().tick(90_000).second.kinds())
  }

  @Test
  fun `an alive does not undo a stale the page said`() {
    val (stale, _) = ready().signal(PageSignal.Stale, 1_000)
    val (still, a) = stale.signal(PageSignal.Alive, 10_000)
    assertEquals(OverlayWord.STALE, a.word)
    assertEquals(emptyList(), a.lines)
    assertFalse(still.tick(61_000).second.drawEncoder, "the 60 s ran from the page's stale")
  }

  @Test
  fun `failure reloads with backoff 2 4 8 16 30 30`() {
    var (state, _) = OverlayPolicy.initial().config(phone, 0)
    var now = 0L
    for ((attempt, wait) in listOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L, 30_000L).withIndex()) {
      val (failed, out) = state.signal(PageSignal.Failed, now)
      assertEquals(OverlayWord.FAILED, out.word)
      assertEquals(now + wait, out.reloadAtMs, "attempt ${attempt + 1}")
      assertNull(out.load)
      assertEquals(attempt + 1, out.field("overlay-failed", "attempt"))
      // Not before its time.
      assertNull(failed.tick(now + wait - 1).second.load)
      val (reloading, r) = failed.tick(now + wait)
      assertEquals(url, r.load)
      assertEquals(OverlayWord.LOADING, r.word)
      assertNull(r.reloadAtMs)
      now += wait
      state = reloading
    }
    // A ready page resets the backoff.
    val (fine, _) = state.signal(PageSignal.Ready, now)
    assertEquals(now + 1 + 2_000L, fine.signal(PageSignal.Failed, now + 1).second.reloadAtMs)
    assertNoUrl()
  }

  @Test
  fun `a failure count never carries into another broadcast through a null answer`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, f) = loading.signal(PageSignal.Failed, 100)
    assertEquals(2_100L, f.reloadAtMs)
    val (off1, _) = failed.config(null, 200, from = match1)
    val (off2, _) = off1.config(null, 300, from = OverlayFrom.Descriptor("sid-2"))
    // The same URL in the next broadcast loads at once: the old attempt's wait is not its own.
    val (again, out) = off2.config(phone, 500, from = OverlayFrom.Descriptor("sid-2"))
    assertEquals(OverlayWord.LOADING, out.word)
    assertEquals(url, out.load)
    assertNull(out.reloadAtMs)
    // And its first failure is attempt 1, the 2 s wait.
    val (_, f2) = again.signal(PageSignal.Failed, 600)
    assertEquals(2_600L, f2.reloadAtMs)
    assertEquals(1, f2.field("overlay-failed", "attempt"))
    assertNoUrl()
  }

  @Test
  fun `a null answer that opens a new broadcast clears the last broadcast's backoff`() {
    val sid2 = OverlayFrom.Descriptor("sid-2")
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, f) = loading.signal(PageSignal.Failed, 100)
    assertEquals(2_100L, f.reloadAtMs)
    // The null answer is the first thing sid-2 says, while the old page is still the current one.
    val (off, _) = failed.config(null, 200, from = sid2)
    val (again, out) = off.config(phone, 500, from = sid2)
    assertEquals(OverlayWord.LOADING, out.word)
    assertEquals(url, out.load)
    assertNull(out.reloadAtMs)
    val (_, f2) = again.signal(PageSignal.Failed, 600)
    assertEquals(2_600L, f2.reloadAtMs)
    assertEquals(1, f2.field("overlay-failed", "attempt"))
    assertNoUrl()
  }

  @Test
  fun `a new broadcast with the same url keeps a healthy page without reloading`() {
    val sid2 = OverlayFrom.Descriptor("sid-2")
    // A ready page: a rejoin of the same match must not reload or hide it.
    val readyOnSid1 = OverlayPolicy.initial().config(phone, 0, from = match1).first.signal(PageSignal.Ready, 0).first
    val (readyAgain, r) = readyOnSid1.config(phone, 9_000, from = sid2)
    assertNull(r.load)
    assertEquals(OverlayWord.READY, r.word)
    assertTrue(r.drawEncoder && r.drawPreview)
    assertEquals(emptyList(), r.lines)
    // A page loading after a failure keeps loading, and its failure count is the new broadcast's own.
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, _) = loading.signal(PageSignal.Failed, 100)
    val (reloading, _) = failed.tick(2_100)
    val (kept, k) = reloading.config(phone, 2_200, from = sid2)
    assertNull(k.load)
    assertEquals(OverlayWord.LOADING, k.word)
    val (_, f) = kept.signal(PageSignal.Failed, 2_300)
    assertEquals(2_300L + 2_000L, f.reloadAtMs)
    assertEquals(1, f.field("overlay-failed", "attempt"))
    // And the ready one's next failure is attempt 1 as well.
    assertEquals(9_100L + 2_000L, readyAgain.signal(PageSignal.Failed, 9_100).second.reloadAtMs)
    assertNoUrl()
  }

  @Test
  fun `a new broadcast with the same url reloads a failed page at once`() {
    val sid2 = OverlayFrom.Descriptor("sid-2")
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, f) = loading.signal(PageSignal.Failed, 100)
    assertEquals(2_100L, f.reloadAtMs)
    // Well before the old broadcast's wait is up.
    val (reloading, out) = failed.config(phone, 500, from = sid2)
    assertEquals(OverlayWord.LOADING, out.word)
    assertEquals(url, out.load)
    assertNull(out.reloadAtMs)
    val (_, f2) = reloading.signal(PageSignal.Failed, 600)
    assertEquals(2_600L, f2.reloadAtMs)
    assertEquals(1, f2.field("overlay-failed", "attempt"))
    // The same broadcast's descriptor, again, still waits its turn.
    val (_, same) = failed.config(phone, 500, from = match1)
    assertNull(same.load)
    assertEquals(OverlayWord.FAILED, same.word)
    assertNoUrl()
  }

  @Test
  fun `no ready within 30 s fails and reloads with backoff`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0)
    val (waiting, w) = loading.tick(29_999)
    assertEquals(OverlayWord.LOADING, w.word)
    val (failed, f) = waiting.tick(30_000)
    assertEquals(OverlayWord.FAILED, f.word)
    assertEquals(32_000L, f.reloadAtMs)
    assertEquals(1, f.field("overlay-failed", "attempt"))
    val (reloading, r) = failed.tick(32_000)
    assertEquals(url, r.load)
    // The reload's own 30 s, then the next backoff.
    assertNull(reloading.tick(61_999).second.reloadAtMs)
    assertEquals(62_000L + 4_000L, reloading.tick(62_000).second.reloadAtMs)
    assertNoUrl()
  }

  @Test
  fun `failed page draws nothing`() {
    val (failed, out) = ready().signal(PageSignal.Failed, 1_000)
    assertEquals(OverlayWord.FAILED, out.word)
    assertFalse(out.drawPreview || out.drawEncoder)
    assertEquals(listOf("overlay-failed", "overlay-removed"), out.kinds())
    assertEquals("error", out.field("overlay-removed", "reason"))
    // Once a run of failures: the reload failing again says failed, not removed.
    val (reloading, _) = failed.tick(3_000)
    val (_, again) = reloading.signal(PageSignal.Failed, 4_000)
    assertEquals(listOf("overlay-failed"), again.kinds())
    // A signal while failed draws nothing and moves nothing: a second failure report is not a second attempt.
    for (signal in listOf(PageSignal.Fresh, PageSignal.Ready, PageSignal.Alive, PageSignal.Failed)) {
      val (_, late) = failed.signal(signal, 1_500)
      assertEquals(OverlayWord.FAILED, late.word, "$signal")
      assertFalse(late.drawPreview || late.drawEncoder, "$signal")
      assertEquals(3_000L, late.reloadAtMs, "$signal")
      assertEquals(emptyList(), late.lines, "$signal")
    }
    assertNoUrl()
  }

  @Test
  fun `rebuilt after process death starts loading`() {
    val (state, out) = OverlayPolicy.initial().config(phone, 7_000, from = match1)
    assertEquals(OverlayWord.LOADING, out.word)
    assertFalse(out.drawEncoder)
    assertEquals(url, out.load)
    // Nothing but ready draws it: an alive or a fresh from a page that has not said ready is not one.
    assertFalse(state.signal(PageSignal.Alive, 8_000).second.drawEncoder)
    assertFalse(state.signal(PageSignal.Fresh, 8_000).second.drawEncoder)
    assertTrue(state.signal(PageSignal.Ready, 9_000).second.drawEncoder)
  }

  @Test
  fun `initial is off and a tick there does nothing`() {
    val (_, out) = OverlayPolicy.initial().tick(1_000_000)
    assertEquals(OverlayWord.OFF, out.word)
    assertNull(out.load)
    assertNull(out.reloadAtMs)
    assertEquals(emptyList(), out.lines)
  }

  @Test
  fun `the words are the wire's`() {
    assertEquals(
      listOf("off", "loading", "ready", "stale", "failed", "refused"),
      OverlayWord.entries.map { it.wire },
    )
  }

  @Test
  fun `no line ever carries the url`() {
    // Every case above collects what it saw and asserts it; this runs them all into one collector.
    `phone source draws preview and encoder only after ready`()
    `server source never draws into the encoder`()
    `url off the Seazn host is refused`()
    `display refused is refused with reason display`()
    `descriptor wins over waiting`()
    `a later answer that says server or has none removes the overlay`()
    `same url again does not reload`()
    `stale removes the score only after 60 s continuous`()
    `no alive for 30 s counts as stale`()
    `failure reloads with backoff 2 4 8 16 30 30`()
    `no ready within 30 s fails and reloads with backoff`()
    `failed page draws nothing`()
    `rebuilt after process death starts loading`()
    `an empty overlay url is never drawn`()
    `silence stale then page stale then alive stays stale`()
    `a waiting answer after the broadcast ends is honoured without initial()`()
    `a new broadcast's descriptor replaces the last one's`()
    `a url that returns after a null answer keeps its backoff`()
    `a url that returns in another broadcast starts its own count`()
    // Anti-vacuity (AGENTS §10): the sweep read at least this many record lines, so an emptied run cannot pass.
    assertTrue(lineCount >= LINE_FLOOR, "only $lineCount lines swept")
    assertNoUrl()
  }

  @Test
  fun `silence stale then page stale then alive stays stale`() {
    val (silent, _) = ready().tick(30_000)
    val (said, s) = silent.signal(PageSignal.Stale, 40_000)
    assertEquals(OverlayWord.STALE, s.word)
    assertEquals(emptyList(), s.lines, "already stale: no second line")
    val (still, a) = said.signal(PageSignal.Alive, 50_000)
    assertEquals(OverlayWord.STALE, a.word, "only fresh ends a stale the page said")
    // The 60 s still run from when the silence reached 30 s.
    assertTrue(still.tick(89_999).second.drawEncoder)
    assertFalse(still.tick(90_000).second.drawEncoder)
    assertEquals(OverlayWord.READY, still.signal(PageSignal.Fresh, 60_000).second.word)
    assertNoUrl()
  }

  @Test
  fun `a waiting answer after the broadcast ends is honoured without initial()`() {
    val (held, _) = OverlayPolicy.initial().config(server, 0, from = match1)
    // While the broadcast is held the waiting answer is not read.
    val (ignored, i) = held.config(phone, 100, from = waitingWhileHeld)
    assertEquals(emptyList(), i.lines)
    val (ready, r) = ignored.signal(PageSignal.Ready, 200)
    assertFalse(r.drawEncoder)
    // The broadcast ended: the next waiting answer, with no broadcast held, is the one read.
    val (after, a) = ready.config(phone, 300, from = waitingAlone)
    assertEquals("phone", a.field("overlay-source", "source"))
    assertNull(a.load, "the same page, no reload")
    assertTrue(a.drawEncoder)
    // And it stays read: a later waiting answer with no overlay takes it off.
    assertEquals(OverlayWord.OFF, after.config(null, 400).second.word)
    assertNoUrl()
  }

  @Test
  fun `a new broadcast's descriptor replaces the last one's`() {
    val (held, _) = ready().config(phone, 0, from = match1)
    val match2 = OverlayFrom.Descriptor("sid-2")
    val next = ScoreOverlay(ScoreSource.PHONE, other)
    val (second, s) = held.config(next, 1_000, from = match2)
    assertEquals(other, s.load, "the court's next match loads its own page")
    // A waiting answer while the first broadcast's sid is named is no longer ignored as held: that one is gone.
    val (_, w) = second.config(phone, 2_000, from = waitingWhileHeld)
    assertEquals(url, w.load)
    // A waiting answer while the new broadcast is held is ignored.
    val (_, ignored) = second.config(phone, 2_000, from = OverlayFrom.Waiting(heldSid = "sid-2"))
    assertNull(ignored.load)
    assertEquals(emptyList(), ignored.lines)
    assertNoUrl()
  }

  @Test
  fun `a url that returns after a null answer keeps its backoff`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, _) = loading.signal(PageSignal.Failed, 0)
    val (off, _) = failed.config(null, 500, from = match1)
    // Back before its reload is due: it waits for it, no load now.
    val (back, b) = off.config(phone, 1_000, from = match1)
    assertEquals(OverlayWord.FAILED, b.word)
    assertNull(b.load)
    assertEquals(2_000L, b.reloadAtMs)
    val (reloading, r) = back.tick(2_000)
    assertEquals(url, r.load)
    // The next failure is the second attempt.
    val (again, f) = reloading.signal(PageSignal.Failed, 2_500)
    assertEquals(2, f.field("overlay-failed", "attempt"))
    assertEquals(6_500L, f.reloadAtMs)
    // Back after its reload was due: loads now, and still counts on.
    val (off2, _) = again.config(null, 3_000, from = match1)
    val (late, l) = off2.config(phone, 10_000, from = match1)
    assertEquals(url, l.load)
    assertEquals(3, late.signal(PageSignal.Failed, 10_500).second.field("overlay-failed", "attempt"))
    // A different url starts its own count.
    val (fresh, _) = off2.config(ScoreOverlay(ScoreSource.PHONE, other), 10_000, from = match1)
    assertEquals(1, fresh.signal(PageSignal.Failed, 10_500).second.field("overlay-failed", "attempt"))
    // So does a ready page.
    val (fine, _) = late.signal(PageSignal.Ready, 11_000)
    assertEquals(1, fine.signal(PageSignal.Failed, 12_000).second.field("overlay-failed", "attempt"))
    assertNoUrl()
  }

  @Test
  fun `a url that returns in another broadcast starts its own count`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, _) = loading.signal(PageSignal.Failed, 0)
    val (off, _) = failed.config(null, 500, from = match1)
    // The broadcast ended: a waiting answer with none held names the page again, before the old reload was due.
    val (waiting, w) = off.config(phone, 1_000, from = waitingAlone)
    assertEquals(url, w.load)
    assertEquals(1, waiting.signal(PageSignal.Failed, 1_500).second.field("overlay-failed", "attempt"))
    // The next broadcast's descriptor too.
    val (next, n) = off.config(phone, 1_000, from = OverlayFrom.Descriptor("sid-2"))
    assertEquals(url, n.load)
    assertEquals(1, next.signal(PageSignal.Failed, 1_500).second.field("overlay-failed", "attempt"))
    assertNoUrl()
  }

  // ---- Task 7, carry 11: deferred from Task 3's review ----

  @Test
  fun `a stale page keeps its word, its clock and its page across a new sid`() {
    val (stale, _) = ready().signal(PageSignal.Stale, 1_000)
    val (held, out) = stale.config(phone, 2_000, from = match1)
    assertEquals(OverlayWord.STALE, out.word)
    assertNull(out.load, "the same page under a new broadcast is never reloaded")
    assertTrue(out.drawPreview && out.drawEncoder, "still drawn until 60 s of stale")
    // Its stale clock is the one it had: removed 60 s after the page first said stale, not after the new sid.
    assertTrue(held.tick(1_000 + OverlayPolicy.REMOVE_AFTER_MS).second.kinds().contains("overlay-removed"))
    assertNoUrl()
  }

  @Test
  fun `a refused page stays refused across a new sid, and says nothing more`() {
    val foreign = ScoreOverlay(ScoreSource.PHONE, "https://evil.example/overlay?k=ovl-made-up")
    val (refused, first) = OverlayPolicy.initial().config(foreign, 0)
    assertEquals(OverlayWord.REFUSED, first.word)
    val (_, out) = refused.config(foreign, 1_000, from = match1)
    assertEquals(OverlayWord.REFUSED, out.word)
    assertNull(out.load)
    assertEquals(emptyList(), out.kinds(), "refused once, said once")
  }

  @Test
  fun `a waiting answer naming another held sid than the latched one is read as a new sid`() {
    val (latched, _) = OverlayPolicy.initial().config(phone, 0, from = match1)
    val (failed, _) = latched.signal(PageSignal.Failed, 0)
    // The latch is sid-1; an answer naming sid-2 held is no answer of sid-1's: it is read, and a new sid's backoff is
    // its own (fails safe: at worst one reload).
    val (read, out) = failed.config(phone, 500, from = OverlayFrom.Waiting(heldSid = "sid-2"))
    assertEquals(url, out.load, "a failed page under a new sid reloads at once")
    assertEquals(1, read.signal(PageSignal.Failed, 1_000).second.field("overlay-failed", "attempt"))
    // The one naming sid-1 held is ignored while sid-1 is latched.
    val (_, ignored) = failed.config(null, 500, from = waitingWhileHeld)
    assertEquals(OverlayWord.FAILED, ignored.word)
    assertNoUrl()
  }

  /** Spec §6.3, cross-check I4: a card word is not health. It changes nothing in the policy, whatever the page's word. */
  @Test
  fun `a card word is not hearing the page`() {
    val (carded, c) = ready().signal(PageSignal.CardOn("43:sponsor.over_end"), 29_000)
    assertEquals(OverlayWord.READY, c.word)
    assertEquals(emptyList(), c.lines)
    val (_, s) = carded.tick(31_000)
    assertEquals(OverlayWord.STALE, s.word, "stale by silence, as with no card word")
    assertEquals(listOf("overlay-stale"), s.kinds())
    assertEquals(ready().tick(31_000), carded.tick(31_000), "the same state and out as a page that wrote no card word")
  }

  @Test
  fun `a card word on a silent-stale page does not make it fresh`() {
    val (stale, _) = ready().tick(30_000)
    val (on, a) = stale.signal(PageSignal.CardOn("scene:starting:179606160"), 40_000)
    assertEquals(OverlayWord.STALE, a.word)
    assertEquals(emptyList(), a.lines)
    val (off, b) = on.signal(PageSignal.CardOff("scene:starting:179606160"), 50_000)
    assertEquals(OverlayWord.STALE, b.word)
    assertEquals(emptyList(), b.lines)
    assertEquals(stale, off)
    // Still removed at 60 s of stale, counted from the silence.
    assertTrue(off.tick(89_999).second.drawEncoder)
    assertEquals(listOf("overlay-removed"), off.tick(90_000).second.kinds())
  }

  @Test
  fun `a card word while loading changes nothing`() {
    val (loading, _) = OverlayPolicy.initial().config(phone, 0)
    for (signal in listOf(PageSignal.CardOn("43:sponsor.over_end"), PageSignal.CardOff("43:sponsor.over_end"))) {
      val (after, out) = loading.signal(signal, 1_000)
      assertEquals(loading, after, "$signal")
      assertEquals(OverlayWord.LOADING, out.word)
      assertFalse(out.drawPreview || out.drawEncoder, "$signal is no ready")
      assertNull(out.load)
      assertEquals(emptyList(), out.lines)
    }
    // No ready within 30 s is still a failure: a card word was not one.
    val (_, late) = loading.signal(PageSignal.CardOn("43:sponsor.over_end"), 1_000).first.tick(30_000)
    assertEquals(OverlayWord.FAILED, late.word)
  }

  @Test
  fun `a card word on a refused page changes nothing`() {
    val (refused, _) = OverlayPolicy.initial().config(phone, 0).first.signal(PageSignal.DisplayRefused, 500)
    for (signal in listOf(PageSignal.CardOn("43:sponsor.over_end"), PageSignal.CardOff("43:sponsor.over_end"))) {
      val (after, out) = refused.signal(signal, 1_000)
      assertEquals(refused, after, "$signal")
      assertEquals(OverlayWord.REFUSED, out.word)
      assertEquals(emptyList(), out.lines)
    }
  }

  @Test
  fun `a card word between two alives changes no health`() {
    val id = "43:sponsor.over_end"
    val withCards =
      listOf(PageSignal.Alive to 10_000L, PageSignal.CardOn(id) to 12_000L, PageSignal.CardOff(id) to 15_000L, PageSignal.Alive to 20_000L)
    val plain = listOf(PageSignal.Alive to 10_000L, PageSignal.Alive to 20_000L)
    fun run(steps: List<Pair<PageSignal, Long>>): Pair<OverlayState, List<String>> {
      var state = ready()
      val kinds = mutableListOf<String>()
      for ((signal, at) in steps) state = state.signal(signal, at).also { kinds += it.second.kinds() }.first
      for (at in listOf(49_999L, 50_000L)) state = state.tick(at).also { kinds += it.second.kinds() }.first
      return state to kinds
    }
    assertEquals(run(plain), run(withCards))
    assertEquals(listOf("overlay-stale"), run(withCards).second, "stale 30 s after the last alive, not the card word")
  }

  private companion object {
    const val LINE_FLOOR = 80
  }
}
