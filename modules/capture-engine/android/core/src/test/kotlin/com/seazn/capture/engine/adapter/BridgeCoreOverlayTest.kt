package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Command
import com.seazn.capture.engine.core.Configs
import com.seazn.capture.engine.core.Engine
import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.Input
import com.seazn.capture.engine.core.OverlayPolicy
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.Shared
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Stage A, Task 7: the overlay policy run against the live session, through the real engine, mapping and bodies. The
 * server's answers name a score page ([PairWire.beat], [PairWire.session]); [RecordingPlatform] keeps every order the
 * page host was given and every change of the outputs drawn on; the page's word comes back by [BridgeCore.overlaySignal],
 * as the host's main thread sends it.
 */
class BridgeCoreOverlayTest : BridgeCoreTestKit() {
  // Made-up page addresses on the staging Seazn host, the pairing's (PairWire.valid's environment).
  private val page1 = "https://stg.seaznsports.com/overlay/fixtures/f1?host=phone&k=ovl-made-up-1"
  private val page2 = "https://stg.seaznsports.com/overlay/fixtures/f2?host=phone&k=ovl-made-up-2"
  private val foreign = "https://evil.example/overlay?k=ovl-made-up-3"

  private val drawsBoth = OverlayTargets(preview = true, encoder = true)
  private val previewOnly = OverlayTargets(preview = true, encoder = false)

  /**
   * The server: its beats name [waitingUrl], its session shape [sessionUrl], both drawn by [source]. A beat says live
   * with the broadcast's sid once one is held, so a long broadcast runs on ([PairWire.answerLive]).
   */
  private fun serve(waitingUrl: String?, sessionUrl: String? = waitingUrl, source: String = "phone", playbackUrl: String = Configs.PLAYBACK_URL) {
    platform.answer = { request ->
      val live = core.current()["broadcast"] != null
      when {
        request.url.endsWith("/beats") && live -> HttpOutcome.Answered(200, PairWire.beat("live", PairWire.SID, overlayUrl = waitingUrl, source = source))
        request.url.endsWith("/beats") -> HttpOutcome.Answered(200, PairWire.beat(overlayUrl = waitingUrl, source = source))
        request.url.startsWith("${PairWire.ORIGIN}?") -> HttpOutcome.Answered(200, PairWire.session(sessionUrl, source, playbackUrl))
        else -> PairWire.answer(request)
      }
    }
  }

  private fun paired() {
    core.start()
    core.report(Input.Network(true))
    ready()
    pair()
    scheduler.advanceBy(Engine.TICK_MS)
  }

  private fun goLive() {
    core.send(mapOf("kind" to "start"))
    scheduler.advanceBy(1_500)
  }

  /** The page's word, tagged with the number of the load it serves (fix round 2): the last load's by default, as a host's is. */
  private fun signal(signal: PageSignal, epoch: Long = served()) {
    core.overlaySignal(epoch, signal)
    scheduler.advanceBy(0)
  }

  /** The number the core stamped on the last load it ordered: what the host serving it tags its words with. */
  private fun served() = loads().lastOrNull()?.epoch ?: 0L

  /** [ms] of a healthy page: it says alive every 10 s, as the page contract's keepalive does. */
  private fun aliveFor(ms: Long) {
    var left = ms
    while (left > 0) {
      val step = minOf(ALIVE_MS, left)
      scheduler.advanceBy(step)
      signal(PageSignal.Alive)
      left -= step
    }
  }

  private fun loads() = platform.orders.filterIsInstance<PageOrder.Load>()

  private fun aimed() = platform.aims.lastOrNull() ?: OverlayTargets.NONE

  /** The snapshot's word, as JS reads it: `pairing.overlay`. */
  private fun word(): Any? = (core.current()["pairing"] as Map<*, *>?)?.get("overlay")

  private companion object {
    /** The page contract's keepalive (spec §7): an alive every 10 s. */
    const val ALIVE_MS = 10_000L
  }

  private fun lineKinds() = kinds().filter { it.startsWith("overlay-") }

  @Test
  fun `phone descriptor loads the page once and draws after ready`() {
    serve(waitingUrl = null, sessionUrl = page1)
    paired()
    assertEquals(emptyList(), loads(), "the waiting answers name no page")
    goLive()
    assertEquals("publishing", state())
    assertEquals(listOf(PageOrder.Load(page1, Environment.STAGING, epoch = 1)), loads())
    assertEquals(OverlayTargets.NONE, aimed(), "nothing is drawn before the page says ready")
    assertEquals("loading", word())
    signal(PageSignal.Ready)
    assertEquals(drawsBoth, aimed(), "phone: the preview and the viewers' video")
    aliveFor(60_000)
    assertEquals(1, loads().size, "a minute of beats and ticks loads nothing again")
    assertEquals("ready", word())
    assertTrue("overlay-ready" in lineKinds())
  }

  @Test
  fun `a server source draws the preview only`() {
    serve(waitingUrl = page1, source = "server")
    paired()
    signal(PageSignal.Ready)
    assertEquals(previewOnly, aimed())
    goLive()
    assertEquals(previewOnly, aimed(), "the descriptor's server: never the encoder")
    assertEquals(1, loads().size, "Go live with the same page never reloads it")
  }

  @Test
  fun `court next match loads the new page once`() {
    serve(waitingUrl = page1)
    paired()
    assertEquals(listOf(page1), loads().map { it.url })
    signal(PageSignal.Ready)
    // The court's next match: its beats name the next page.
    serve(waitingUrl = page2)
    aliveFor(20_000)
    assertEquals(listOf(page1, page2), loads().map { it.url }, "the next match's page")
    assertEquals(OverlayTargets.NONE, aimed(), "the new page is not drawn until it says ready")
    signal(PageSignal.Ready)
    assertEquals(drawsBoth, aimed())
    aliveFor(60_000)
    assertEquals(listOf(page1, page2), loads().map { it.url }, "each match's page, once, whatever the beats repeat")
    assertEquals(emptyList(), platform.orders.filterIsInstance<PageOrder.Clear>(), "a new page replaces the old: no blank between")
  }

  @Test
  fun `unpair releases the overlay`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    assertEquals(drawsBoth, aimed())
    core.send(mapOf("kind" to "unpair"))
    scheduler.advanceBy(0)
    assertTrue(Command.Release in platform.executed)
    assertEquals(OverlayTargets.NONE, aimed(), "the page went with the pairing")
    assertNull(core.current()["pairing"])
    // A late word from the released page is no word of the next pairing's.
    signal(PageSignal.Ready)
    assertEquals(OverlayTargets.NONE, aimed())
    // The next pairing's host is new and empty: its page loads afresh (OverlayPolicy.initial() at the Release).
    paired()
    assertEquals(listOf(page1, page1), loads().map { it.url })
    assertEquals("loading", word())
  }

  @Test
  fun `a platform Release that throws still lets the overlay go`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    assertEquals(drawsBoth, aimed())
    platform.throwOn = { if (it == Command.Release) IllegalStateException("made-up release failure") else null }
    core.send(mapOf("kind" to "unpair"))
    scheduler.advanceBy(0)
    assertTrue(Command.Release in platform.executed)
    assertEquals(OverlayTargets.NONE, aimed(), "nothing is drawn once the pairing's page host is gone")
    platform.throwOn = { null }
    paired()
    assertEquals(listOf(page1, page1), loads().map { it.url }, "the next pairing starts afresh")
  }

  @Test
  fun `background before air keeps the page`() {
    serve(waitingUrl = page1)
    paired()
    core.viewfinder(true)
    scheduler.advanceBy(0)
    signal(PageSignal.Ready)
    assertEquals(true, platform.captures.last())
    // Background: the viewfinder goes, so the capture closes and the streamer is released. The pairing stays.
    core.viewfinder(false)
    aliveFor(30_000)
    assertEquals(false, platform.captures.last())
    core.viewfinder(true)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(true, platform.captures.last())
    assertEquals(1, loads().size, "the page was never loaded again")
    assertFalse(Command.Release in platform.executed)
    assertEquals(emptyList(), platform.orders.filterIsInstance<PageOrder.Clear>())
    assertEquals(drawsBoth, aimed())
    assertEquals("ready", word())
  }

  @Test
  fun `snapshot shows stale after a stale signal`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    signal(PageSignal.Stale)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("stale", word())
    assertEquals(drawsBoth, aimed(), "a stale score stays drawn until 60 s of it")
    scheduler.advanceBy(OverlayPolicy.REMOVE_AFTER_MS)
    assertEquals("stale", word())
    assertEquals(OverlayTargets.NONE, aimed(), "no score is better than a wrong one")
    signal(PageSignal.Fresh)
    assertEquals(drawsBoth, aimed())
  }

  @Test
  fun `no record line or snapshot field contains overlayUrl`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    goLive()
    signal(PageSignal.Stale)
    scheduler.advanceBy(OverlayPolicy.REMOVE_AFTER_MS + Engine.TICK_MS)
    signal(PageSignal.Failed)
    scheduler.advanceBy(10_000)
    // A JS line that quotes the page, under a key the scrub does not know.
    core.log("info", "js-line", mapOf("seen" to page1, "message" to "loaded $page1"))
    serve(waitingUrl = page2)
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(30_000)
    scheduler.advanceBy(Engine.TICK_MS)
    assertTrue(lineKinds().size >= 5, "the sweep saw overlay lines: ${lineKinds()}")
    assertTrue(kinds().contains("js-line"))
    val secrets = listOf(page1, "ovl-made-up-1", page2, "ovl-made-up-2")
    for (secret in secrets) {
      assertTrue(platform.lines.none { secret in it }, "a record line carried $secret")
      assertTrue(platform.snapshots.none { secret in it.toString() }, "a snapshot carried $secret")
      assertFalse(secret in core.current().toString())
      assertFalse(secret in platform.orders.toString(), "an order prints no URL")
    }
  }

  // ---- Carry 10: the inert seam. The policy's word reaches the wire, never a fixed `off`. ----

  @Test
  fun `the policy's word reaches the snapshot's pairing overlay`() {
    serve(waitingUrl = page1)
    paired()
    assertEquals("loading", word())
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word())
    signal(PageSignal.Stale)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("stale", word())
    signal(PageSignal.Failed)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("failed", word())
    assertEquals("failed", ((platform.snapshots.last()["pairing"]) as Map<*, *>)["overlay"], "and up to JS, not only in the pull")
  }

  @Test
  fun `a page off the seazn host is refused and never loaded`() {
    serve(waitingUrl = foreign)
    paired()
    assertEquals("refused", word())
    assertEquals(emptyList(), loads())
    assertEquals(OverlayTargets.NONE, aimed())
    assertEquals(1, lines().count { it.getString("kind") == "overlay-refused" })
  }

  @Test
  fun `a display refused clears the page and says refused`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.DisplayRefused)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("refused", word())
    assertEquals(listOf(PageOrder.Clear), platform.orders.filterIsInstance<PageOrder.Clear>())
  }

  @Test
  fun `an answer that takes the page away blanks it`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    serve(waitingUrl = null)
    scheduler.advanceBy(30_000)
    assertEquals("off", word())
    assertEquals(OverlayTargets.NONE, aimed())
    assertEquals(listOf(PageOrder.Clear), platform.orders.filterIsInstance<PageOrder.Clear>())
  }

  @Test
  fun `a failed page reloads on the tick after its backoff`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Failed)
    assertEquals(1, loads().size)
    scheduler.advanceBy(OverlayPolicy.BACKOFF_MS.first() - Engine.TICK_MS)
    assertEquals(1, loads().size, "not before the backoff")
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(2, loads().size, "the reload, on the tick that finds it due")
  }

  @Test
  fun `a page that never says ready fails after its wait`() {
    serve(waitingUrl = page1)
    paired()
    scheduler.advanceBy(OverlayPolicy.READY_WITHIN_MS)
    assertEquals("failed", word())
    assertTrue("overlay-failed" in lineKinds())
  }

  // ---- Carry 11: across a new sid ----

  @Test
  fun `a stale page stays stale and loaded across Go live`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    signal(PageSignal.Stale)
    goLive()
    assertEquals("stale", word())
    assertEquals(1, loads().size, "the new sid's descriptor names the same page: never reloaded")
  }

  @Test
  fun `a refused page stays refused across Go live`() {
    serve(waitingUrl = foreign)
    paired()
    goLive()
    assertEquals("publishing", state())
    assertEquals("refused", word())
    assertEquals(emptyList(), loads())
  }

  // ---- Carry 6: no score on the slate ----

  @Test
  fun `the slate carries no score, and the score comes back with the camera`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    goLive()
    assertEquals(drawsBoth, aimed())
    core.report(Input.CameraContended)
    scheduler.advanceBy(0)
    assertTrue(Command.Slate(on = true) in platform.executed)
    assertEquals(OverlayTargets.NONE, aimed(), "the slate is on air")
    core.report(Input.CameraReleased)
    scheduler.advanceBy(0)
    core.report(Input.CameraReopened(true))
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(drawsBoth, aimed())
    assertEquals(1, loads().size, "the page was never reloaded for the slate")
  }

  // ---- Carry 8: the watch URL is a credential on Seazn ----

  @Test
  fun `no record line carries the snapshot's playback url, a JS line's included`() {
    val token = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJtYWRlLXVwIn0.c2lnLW1hZGUtdXA"
    val watch = "https://customer-x.cloudflarestream.com/$token/manifest/video.m3u8"
    serve(waitingUrl = null, playbackUrl = watch)
    paired()
    goLive()
    val broadcast = core.current()["broadcast"] as Map<*, *>
    assertEquals(watch, broadcast["playbackUrl"], "JS keeps it: the viewers-confirmed rule reads it")
    core.log("info", "js-line", mapOf("seen" to watch, "message" to "playing $watch"))
    scheduler.advanceBy(Engine.TICK_MS)
    assertTrue(kinds().contains("js-line"))
    assertTrue(platform.lines.none { watch in it }, "a record line carried the watch URL")
  }

  @Test
  fun `every overlay line is decided by the allow-list`() {
    val list = Shared.read("scrub/allow-list.json")
    val decided = listOf("plain", "publicUrl", "text", "reserved").flatMap { key -> list.getJSONArray(key).let { a -> (0 until a.length()).map(a::getString) } }.toSet() + list.getJSONObject("scalars").keySet()
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    signal(PageSignal.Stale)
    scheduler.advanceBy(OverlayPolicy.REMOVE_AFTER_MS + Engine.TICK_MS)
    signal(PageSignal.Fresh)
    signal(PageSignal.Failed)
    serve(waitingUrl = foreign)
    scheduler.advanceBy(30_000)
    val overlay = lines().filter { it.getString("kind").startsWith("overlay-") }
    assertEquals(setOf("overlay-source", "overlay-ready", "overlay-stale", "overlay-removed", "overlay-fresh", "overlay-failed", "overlay-refused"), overlay.map { it.getString("kind") }.toSet())
    val undecided = overlay.flatMap { line -> listOfNotNull(line.getString("kind").takeUnless { it in list.getJSONObject("kinds").keySet() }) + line.keySet().filterNot { it in decided } }
    assertEquals(emptyList(), undecided)
  }

  // ---- Fix round 1: the score never interrupts the outgoing video ----

  /**
   * Controller's ruling: every re-set of the preview recreates StreamPack 3.2.1's camera session (`setPreview` ->
   * `addOutput` -> `restartSessionUnsafe`), the encoder's surface with it, so on air the viewfinder's route never moves.
   * Each route change here is one re-set in the glue; the processor draws the camera alone when the targets drop PREVIEW.
   */
  @Test
  fun `on air no page event re-sets the preview`() {
    serve(waitingUrl = null, sessionUrl = page1)
    paired()
    goLive()
    assertEquals("publishing", state())
    assertEquals(listOf(page1), loads().map { it.url }, "a first load mid-broadcast")
    signal(PageSignal.Ready)
    assertEquals(drawsBoth, aimed(), "the score is drawn on air, through the targets")
    signal(PageSignal.Stale)
    scheduler.advanceBy(OverlayPolicy.REMOVE_AFTER_MS + Engine.TICK_MS)
    assertEquals(OverlayTargets.NONE, aimed(), "the stale removal")
    signal(PageSignal.Fresh)
    assertEquals(drawsBoth, aimed(), "fresh")
    signal(PageSignal.Failed)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("failed", word())
    scheduler.advanceBy(OverlayPolicy.BACKOFF_MS.first())
    assertEquals(2, loads().size, "the reload")
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word(), "ready after the reload")
    assertEquals("publishing", state())
    assertEquals(emptyList(), platform.routes, "no view shown, so no Hold hand-over, and none on air")
  }

  @Test
  fun `a page taken away mid-broadcast leaves the viewfinder routed, handed over once at the broadcast's end`() {
    serve(waitingUrl = page1, sessionUrl = null)
    paired()
    signal(PageSignal.Ready)
    assertEquals(emptyList(), platform.routes, "routed from the start, page or none (RootEncoder copy, item 1)")
    goLive()
    assertEquals("publishing", state())
    assertEquals(listOf(PageOrder.Clear), platform.orders.filterIsInstance<PageOrder.Clear>(), "the broadcast names no page")
    assertEquals(OverlayTargets.NONE, aimed(), "nothing drawn")
    scheduler.advanceBy(30_000)
    assertEquals(emptyList(), platform.routes, "on air the route stays")
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(Engine.TICK_MS)
    // Fix round 2: the broadcast's end hands the route over again (a re-set the glue held off on air catches up, and a
    // kept preview's owed stop and reset are paid); with no page now it is still routed, never the camera's own.
    assertEquals(listOf(true), platform.routes, "once, at the broadcast's end, routed")
  }

  /** RootEncoder copy, item 1: no page at any point, and the viewfinder is still routed, so Home or a lock keeps the session. */
  @Test
  fun `a broadcast with no page ever hands over a routed viewfinder at its end`() {
    serve(waitingUrl = null, sessionUrl = null)
    paired()
    goLive()
    assertEquals("publishing", state())
    assertEquals(emptyList(), loads(), "no page")
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals(listOf(true), platform.routes, "the end's: no view was shown")
  }

  /** Review 1, m4, fix round 2: the glue's preview view, shown (CD37's `viewfinder`), reaches the driver's Hold hand-over. */
  @Test
  fun `the preview view shown 2 s off air hands the route over once, so a preview set direct is rerouted`() {
    serve(waitingUrl = null, sessionUrl = null)
    paired()
    scheduler.advanceBy(5_000)
    assertEquals(emptyList(), platform.routes, "no view shown")
    core.viewfinder(true)
    scheduler.advanceBy(OverlayDriver.VIEW_SETTLE_MS - Engine.TICK_MS)
    assertEquals(emptyList(), platform.routes, "not yet")
    scheduler.advanceBy(2 * Engine.TICK_MS)
    assertEquals(listOf(true), platform.routes, "once the view has been shown 2 s")
    scheduler.advanceBy(10_000)
    assertEquals(listOf(true), platform.routes, "once per Hold")
  }

  /**
   * Device finding on PR #81: a camera that kept its preview output while hidden on air owes its stop and reset, which
   * the glue's reroute runs at the broadcast's end hand-over when `broadcastHeld()` reads false. So the core reads off
   * air before it hands the route over, never after: otherwise the hand-over finds the phone still on air and runs
   * nothing, and StreamPack's release meets the kept output.
   */
  @Test
  fun `the broadcast's end hands the route over with the broadcast already read as over`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    goLive()
    assertEquals("publishing", state())
    assertTrue(core.broadcastHeld())
    val before = platform.routeHeld.size
    core.send(mapOf("kind" to "stop"))
    scheduler.advanceBy(Engine.TICK_MS)
    val atEnd = platform.routeHeld.drop(before)
    assertTrue(atEnd.isNotEmpty(), "the end hands the route over")
    assertEquals(false, atEnd.first(), "read off air at the hand-over: $atEnd")
  }

  // ---- Fix round 1: a released page's late word is ignored (the Hold's epoch) ----

  @Test
  fun `a late ready from a released host does not count for the next pairing`() {
    serve(waitingUrl = page1)
    paired()
    core.send(mapOf("kind" to "unpair"))
    scheduler.advanceBy(0)
    paired()
    assertEquals(listOf(1L, 2L), loads().map { it.epoch }, "each load its own number")
    assertEquals("loading", word())
    signal(PageSignal.Ready, epoch = 1)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("loading", word(), "the first pairing's page said it, not this one's")
    assertEquals(OverlayTargets.NONE, aimed())
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word())
  }

  @Test
  fun `a late display refusal from a released host does not refuse the next pairing`() {
    serve(waitingUrl = page1)
    paired()
    core.send(mapOf("kind" to "unpair"))
    scheduler.advanceBy(0)
    paired()
    signal(PageSignal.DisplayRefused, epoch = 1)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("loading", word())
    assertEquals(emptyList(), platform.orders.filterIsInstance<PageOrder.Clear>(), "the next pairing's page is not blanked")
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word(), "this pairing's page is still heard")
  }

  // ---- Fix round 2: one numberer. The core stamps each load; the host tags its words with the load it serves. ----

  @Test
  fun `a release that throws does not stop the next pairing reaching ready`() {
    serve(waitingUrl = page1)
    paired()
    signal(PageSignal.Ready)
    platform.throwOn = { if (it == Command.Release) IllegalStateException("made-up release failure") else null }
    core.send(mapOf("kind" to "unpair"))
    scheduler.advanceBy(0)
    platform.throwOn = { null }
    paired()
    assertEquals(2L, served(), "the next pairing's load is the core's next number, whatever the glue did")
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word())
    assertEquals(drawsBoth, aimed())
  }

  @Test
  fun `a host make that throws does not stop the next load reaching ready`() {
    serve(waitingUrl = page1)
    // The glue makes the pairing's host at the Hold: here the Hold throws, as a host make that throws would.
    platform.throwOn = { if (it == Command.Hold) IllegalStateException("made-up make failure") else null }
    paired()
    platform.throwOn = { null }
    assertEquals(1L, served())
    // The page fails to come (no host), its wait runs out, and the policy reloads: a new number.
    scheduler.advanceBy(OverlayPolicy.READY_WITHIN_MS + OverlayPolicy.BACKOFF_MS.first() + Engine.TICK_MS)
    assertEquals(2L, served(), "the reload is the next load")
    signal(PageSignal.Ready, epoch = 1)
    scheduler.advanceBy(Engine.TICK_MS)
    assertFalse(word() == "ready", "a word for the failed load is no word of the reload's")
    signal(PageSignal.Ready)
    scheduler.advanceBy(Engine.TICK_MS)
    assertEquals("ready", word())
  }
}
