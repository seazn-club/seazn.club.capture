package com.seazn.capture.engine.preview

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N72, review 2 I1: StreamPack 3.2.1's released `CameraController` keeps its outputs (javap: `release` only closes the
 * session and the device), so a late `removeTarget("preview")` from the preview view rebuilds the device controller and
 * opens the camera again, the same id the new streamer holds. The capture retires the streamer's camera before its
 * release; from then on the preview wrapper's calls on it are skipped and said. The wrapper (`SixteenNineCamera`, glue,
 * Android build only) asks [Retired.passes] before each call; GlueRulesTest pins that every call asks.
 */
class RetiredTest {
  /** Stands for the camera's controller: what reached it. */
  private class Controller {
    val calls = mutableListOf<String>()
  }

  private class Camera(val controller: Controller)

  private val said = mutableListOf<String>()
  private val retired = Retired<Camera> { said += it }

  private fun stopPreview(camera: Camera) {
    if (retired.passes(camera, "stopPreview")) camera.controller.calls += "removeTarget(preview)"
  }

  @Test
  fun `a late stop on a released camera never reaches its controller, and is said`() {
    val old = Camera(Controller())
    val new = Camera(Controller())
    stopPreview(old)
    assertEquals(listOf("removeTarget(preview)"), old.controller.calls, "before its release: a call like any")
    retired.retire(old)
    stopPreview(old)
    stopPreview(old)
    assertEquals(listOf("removeTarget(preview)"), old.controller.calls, "after it: nothing reaches the old controller")
    assertEquals(listOf("stopPreview", "stopPreview"), said, "each skip said (VendorLines folds the repeats)")
    stopPreview(new)
    assertEquals(listOf("removeTarget(preview)"), new.controller.calls, "the new streamer's camera is not retired")
  }

  @Test
  fun `retiring twice, or a camera never seen, is nothing`() {
    val camera = Camera(Controller())
    assertTrue(retired.passes(camera, "setPreview"))
    retired.retire(camera)
    retired.retire(camera)
    assertFalse(retired.passes(camera, "setPreview"))
    assertEquals(listOf("setPreview"), said)
  }
}
