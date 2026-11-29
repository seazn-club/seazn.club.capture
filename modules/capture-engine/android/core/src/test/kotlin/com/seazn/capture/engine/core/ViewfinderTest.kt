package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Task 5b (spec §6.1 and decision 3): the viewfinder is an output of our surface processor, fed by the camera's
 * preview target, so the operator sees the score with a `server` source and the video never does. Expected values are
 * the spec's and the coordinator's ruling's, written out, never the code's.
 */
class ViewfinderTest {
  @Test
  fun `a preview frame is drawn on the viewfinder and never into the encoder`() {
    assertEquals(OverlayOutput.PREVIEW, CameraTarget.PREVIEW.output())
  }

  @Test
  fun `a stream frame is drawn into the encoder and never on the viewfinder`() {
    assertEquals(OverlayOutput.ENCODER, CameraTarget.STREAM.output())
  }

  @Test
  fun `server targets put the score on the viewfinder's frames only`() {
    val server = OverlayTargets(preview = true, encoder = false)
    assertTrue(server.drawsOn(CameraTarget.PREVIEW.output()))
    assertFalse(server.drawsOn(CameraTarget.STREAM.output()))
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
