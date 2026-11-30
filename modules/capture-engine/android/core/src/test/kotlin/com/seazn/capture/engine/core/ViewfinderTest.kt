package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Task 5b (spec §6.1 and decision 3): the viewfinder is an output of our surface processor, fed by the camera's
 * preview target, so the operator sees the score with a `server` source and the video never does. Expected values are
 * the spec's and the coordinator's ruling's, written out, never the code's.
 */
class ViewfinderRouteTest {
  // Task 7, fix round 1 (controller's ruling): keyed on a page held for the pairing (a load issued and not cleared),
  // never on the targets; on air (Arming to the broadcast's end) the route in place stays, since every re-set of the
  // preview recreates the camera session, the encoder's surface with it, and gaps the viewers' video.
  @Test
  fun `off air no page held means a direct viewfinder`() {
    assertFalse(ViewfinderRoute.routes(pageHeld = false, onAir = false, routedNow = false))
    assertFalse(ViewfinderRoute.routes(pageHeld = false, onAir = false, routedNow = true))
  }

  @Test
  fun `off air a page held routes the viewfinder`() {
    assertTrue(ViewfinderRoute.routes(pageHeld = true, onAir = false, routedNow = false))
    assertTrue(ViewfinderRoute.routes(pageHeld = true, onAir = false, routedNow = true))
  }

  @Test
  fun `on air the route in place stays, whatever the page`() {
    assertFalse(ViewfinderRoute.routes(pageHeld = true, onAir = true, routedNow = false), "a first page mid-broadcast waits for its end")
    assertTrue(ViewfinderRoute.routes(pageHeld = false, onAir = true, routedNow = true), "a page gone mid-broadcast waits for its end")
  }
}

/**
 * Fix round 1, finding 1: on a camera switch PreviewView stops and resets the old source on a coroutine of its own,
 * under another mutex, and both camera wrappers hold the same view surface. A hide carries its show's token.
 */
class ViewfinderSlotTest {
  @Test
  fun `an old owner's hide after a new owner's show keeps the new one`() {
    val slot = ViewfinderSlot<String>()
    val old = slot.show("view").token
    val new = slot.show("view").token
    assertNull(slot.hide(old), "the old wrapper's late hide lets nothing go")
    assertEquals("view", slot.surface)
    assertEquals("view", slot.hide(new))
    assertNull(slot.surface)
  }

  @Test
  fun `the first show registers its surface, the same surface again does not`() {
    val slot = ViewfinderSlot<String>()
    assertEquals(true, slot.show("view").register)
    val again = slot.show("view")
    assertEquals(false, again.register)
    assertNull(again.release)
  }

  @Test
  fun `a new surface lets the old one go first`() {
    val slot = ViewfinderSlot<String>()
    slot.show("a")
    val b = slot.show("b")
    assertEquals("a", b.release)
    assertEquals(true, b.register)
  }

  @Test
  fun `a hide is done once`() {
    val slot = ViewfinderSlot<String>()
    val token = slot.show("view").token
    assertEquals("view", slot.hide(token))
    assertNull(slot.hide(token))
  }

  @Test
  fun `a hide before any show, or after a clear, lets nothing go`() {
    val slot = ViewfinderSlot<String>()
    assertNull(slot.hide(0L))
    val token = slot.show("view").token
    assertEquals("view", slot.clear())
    assertNull(slot.hide(token))
    assertNull(slot.clear())
  }
}

/**
 * Task 5b: the viewfinder surface StreamPack's PreviewView hands the camera, as our processor is told of it. PreviewView
 * sets a surface and starts, stops when its window goes invisible, starts again on the same surface, and resets when
 * the surface or the source goes (StreamPack 3.2.1 `IPreviewableSource`). The processor draws on a surface between its
 * show and its hide, and only then.
 */
class ViewfinderSurfacesTest {
  private val none = Shift<String>(hide = null, show = null)

  @Test
  fun `a set surface is shown, and a new one hides the old first`() {
    val surfaces = ViewfinderSurfaces<String>()
    assertEquals(Shift(hide = null, show = "a"), surfaces.set("a"))
    assertEquals(Shift(hide = "a", show = "b"), surfaces.set("b"))
  }

  @Test
  fun `setting the shown surface again changes nothing`() {
    val surfaces = ViewfinderSurfaces<String>()
    surfaces.set("a")
    assertEquals(none, surfaces.set("a"))
  }

  @Test
  fun `a stop hides it and a start shows the same surface again`() {
    val surfaces = ViewfinderSurfaces<String>()
    surfaces.set("a")
    assertEquals(Shift(hide = "a", show = null), surfaces.stop())
    assertEquals(none, surfaces.stop())
    assertEquals(Shift(hide = null, show = "a"), surfaces.start())
    assertEquals(none, surfaces.start())
  }

  @Test
  fun `a reset hides it and forgets it, so a start shows nothing`() {
    val surfaces = ViewfinderSurfaces<String>()
    surfaces.set("a")
    assertEquals(Shift(hide = "a", show = null), surfaces.reset())
    assertEquals(none, surfaces.start())
  }

  @Test
  fun `a stopped surface replaced by a new one is not hidden twice`() {
    val surfaces = ViewfinderSurfaces<String>()
    surfaces.set("a")
    surfaces.stop()
    assertEquals(Shift(hide = null, show = "b"), surfaces.set("b"))
  }

  @Test
  fun `nothing set, nothing to start, stop or reset`() {
    val surfaces = ViewfinderSurfaces<String>()
    assertEquals(none, surfaces.start())
    assertEquals(none, surfaces.stop())
    assertEquals(none, surfaces.reset())
  }
}

/**
 * Spec §6.2.4, the coordinator's ruling for Task 5b: a viewfinder that cannot be drawn never stops the encoder's frames.
 * After a failed draw the viewfinder is skipped for 30 frames (a second at 30 fps), so a surface that cannot be drawn
 * costs one try a second; only the first failure of a run of them is said.
 */
class ViewfinderRetryTest {
  @Test
  fun `a failure skips the next 30 frames, then tries again`() {
    val retry = ViewfinderRetry()
    retry.failed()
    repeat(30) { assertTrue(retry.skip(), "frame ${it + 1} skipped") }
    assertFalse(retry.skip(), "the 31st is tried")
  }

  @Test
  fun `nothing failed skips nothing`() {
    assertFalse(ViewfinderRetry().skip())
  }

  @Test
  fun `only the first failure of a run is said, and a draw ends the run`() {
    val retry = ViewfinderRetry()
    assertTrue(retry.failed())
    assertFalse(retry.failed())
    retry.drawn()
    assertTrue(retry.failed())
  }
}

/**
 * Task 7, carries 5 and 7: the route is read only when the preview is set, so a route that moves (a page ready, a score
 * removed, a page cleared) sets the preview again, in an order that never gives the view's surface two producers.
 */
class ViewfinderRestartTest {
  @Test
  fun `a route that did not move restarts nothing`() {
    assertEquals(emptyList(), ViewfinderRestart.steps(given = true, started = true, routed = true, routes = true, onAir = false))
    assertEquals(emptyList(), ViewfinderRestart.steps(given = true, started = true, routed = false, routes = false, onAir = false))
  }

  @Test
  fun `no surface given restarts nothing`() {
    assertEquals(emptyList(), ViewfinderRestart.steps(given = false, started = false, routed = false, routes = true, onAir = false))
    assertEquals(emptyList(), ViewfinderRestart.steps(given = false, started = true, routed = true, routes = false, onAir = false))
  }

  @Test
  fun `a started preview stops before the set and starts after it`() {
    val order = listOf(ViewfinderRestart.Step.STOP, ViewfinderRestart.Step.SET, ViewfinderRestart.Step.START)
    assertEquals(order, ViewfinderRestart.steps(given = true, started = true, routed = false, routes = true, onAir = false))
    assertEquals(order, ViewfinderRestart.steps(given = true, started = true, routed = true, routes = false, onAir = false))
  }

  @Test
  fun `a reroute that runs on air does nothing, whatever the route`() {
    // Fix round 2: queued on Main before Arming, it runs after; the broadcast's end hands the route over again.
    assertEquals(emptyList(), ViewfinderRestart.steps(given = true, started = true, routed = false, routes = true, onAir = true))
    assertEquals(emptyList(), ViewfinderRestart.steps(given = true, started = false, routed = true, routes = false, onAir = true))
  }

  @Test
  fun `a preview set and not started is only set again`() {
    assertEquals(listOf(ViewfinderRestart.Step.SET), ViewfinderRestart.steps(given = true, started = false, routed = true, routes = false, onAir = false))
  }

  @Test
  fun `routed to direct writes the view's surface only once the processor let it go`() {
    assertEquals(PreviewPath.DIRECT, ViewfinderRestart.afterHide(letGo = true, routedInput = true))
    assertEquals(PreviewPath.ROUTED, ViewfinderRestart.afterHide(letGo = false, routedInput = true), "two producers on one surface: stay routed")
    assertEquals(PreviewPath.DIRECT, ViewfinderRestart.afterHide(letGo = false, routedInput = false), "no input to route by: the camera's own, as before Stage A")
  }
}

/**
 * Device finding on PR #81: on air, Home or a lock made StreamPack's PreviewView stop and reset the preview, and the
 * reset removed the camera's preview output, which recreates the camera session (the encoder's surface with it); the
 * return added it back and recreated it again. Routed, the camera's preview output is the processor's own input, which
 * outlives the window: the camera keeps it while a broadcast is held, and only for the camera the streamer has now.
 */
class HiddenViewfinderTest {
  @Test
  fun `routed, a broadcast held and the current camera keeps the camera's preview output`() {
    assertTrue(HiddenViewfinder.keepsCamera(routed = true, held = true, current = true))
  }

  @Test
  fun `direct, the output is the window's own surface and goes with it, as before`() {
    assertFalse(HiddenViewfinder.keepsCamera(routed = false, held = true, current = true))
  }

  @Test
  fun `off air, before Arming or after the broadcast's end, a stop and reset go to the camera as before`() {
    assertFalse(HiddenViewfinder.keepsCamera(routed = true, held = false, current = true))
  }

  @Test
  fun `a camera the streamer no longer has lets the processor's input go, for the new camera to take`() {
    assertFalse(HiddenViewfinder.keepsCamera(routed = true, held = true, current = false))
  }
}

/**
 * The stop and reset a kept preview skipped are owed until the return takes the output back, a reset goes to the camera,
 * or the broadcast ends, which runs them exactly once: StreamPack's release then finds no preview output, as before.
 */
class KeptPreviewTest {
  @Test
  fun `a kept stop and reset are owed, and the broadcast's end runs them exactly once`() {
    val kept = KeptPreview()
    assertFalse(kept.stop(keeps = true), "the stop is kept from the camera")
    assertFalse(kept.reset(keeps = true), "the reset is kept from the camera")
    assertFalse(kept.settle(held = true), "still on air: still owed")
    assertTrue(kept.settle(held = false), "the broadcast's end runs them")
    assertFalse(kept.settle(held = false), "once: a second hand-over runs nothing")
  }

  @Test
  fun `the return's set takes the kept output back, so nothing is owed at the end`() {
    val kept = KeptPreview()
    kept.stop(keeps = true)
    kept.reset(keeps = true)
    kept.shown()
    assertFalse(kept.settle(held = false))
  }

  @Test
  fun `a start after a kept stop takes the output back too`() {
    val kept = KeptPreview()
    kept.stop(keeps = true)
    kept.shown()
    assertFalse(kept.settle(held = false))
  }

  @Test
  fun `stop then reset twice owes them once`() {
    val kept = KeptPreview()
    repeat(2) {
      kept.stop(keeps = true)
      kept.reset(keeps = true)
    }
    assertTrue(kept.settle(held = false))
    assertFalse(kept.settle(held = false))
  }

  @Test
  fun `a reset that goes to the camera pays what was owed`() {
    // Off air after the end (PreviewView's unbind at the capture's close), or a camera no longer current (a switch).
    val kept = KeptPreview()
    kept.stop(keeps = true)
    kept.reset(keeps = true)
    assertTrue(kept.stop(keeps = false), "the stop goes to the camera")
    assertTrue(kept.reset(keeps = false), "the reset goes to the camera")
    assertFalse(kept.settle(held = false), "nothing left to run")
  }

  @Test
  fun `a payment that throws stays owed, once`() {
    // The device's endConfigure refusal: the camera's reset threw, so the output may still be there.
    val kept = KeptPreview()
    kept.stop(keeps = true)
    kept.reset(keeps = true)
    assertTrue(kept.settle(held = false))
    kept.failed()
    assertTrue(kept.settle(held = false), "the next hand-over pays it again")
    assertFalse(kept.settle(held = false), "exactly one payment was owed")
  }

  @Test
  fun `a kept stop alone is owed`() {
    val kept = KeptPreview()
    kept.stop(keeps = true)
    assertTrue(kept.settle(held = false))
  }

  @Test
  fun `a stop that goes to the camera leaves a kept reset owed`() {
    val kept = KeptPreview()
    kept.reset(keeps = true)
    assertTrue(kept.stop(keeps = false))
    assertTrue(kept.settle(held = false))
  }

  @Test
  fun `off air nothing is kept or owed, as before`() {
    val kept = KeptPreview()
    assertTrue(kept.stop(keeps = false))
    assertTrue(kept.reset(keeps = false))
    assertFalse(kept.settle(held = false))
  }

  @Test
  fun `no preview surface ever set, or a new process, owes nothing`() {
    assertFalse(KeptPreview().settle(held = false))
  }
}
