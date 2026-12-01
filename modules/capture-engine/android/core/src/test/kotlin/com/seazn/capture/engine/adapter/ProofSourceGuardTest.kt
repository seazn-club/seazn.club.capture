package com.seazn.capture.engine.adapter

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * Sponsor airtime spec §9.3, §9.4 (decisions 2 and 4): a sponsor proof can be made only from the score layer's
 * texture, never a camera pixel, the screen or this app's UI. Read from the sources themselves: the proof reader's file
 * and the proof type's file name none of the ways to read anything else; the picture's one factory is called from the
 * reader alone, in every main source of the glue and the core (the glue compiles the core's sources into itself, so
 * `internal` alone cannot hold it there); its constructor is private; and nothing declares screen capture. It does not
 * police Take photo, which is not a proof.
 */
class ProofSourceGuardTest {
  private val glue = File(System.getProperty("capture.glue") ?: error("capture.glue is not set: run through Gradle"))
  private val contracts = File(System.getProperty("capture.contracts") ?: error("capture.contracts is not set: run through Gradle"))
  private val glueMain = File(glue, "main/java")
  private val coreMain = File(glue.parentFile, "core/src/main/kotlin")

  private val reader = File(glueMain, "com/seazn/capture/engine/overlay/OverlayProofReader.kt")
  private val picture = File(coreMain, "com/seazn/capture/engine/core/ScoreLayerPicture.kt")

  /** Every way to read pixels, a frame or the screen that is not the score layer's own texture (spec §9.4). */
  private val forbidden =
    listOf(
      "takeSnapshot",
      "snapshot(",
      "glReadPixels",
      "PixelCopy",
      "MediaProjection",
      "SurfaceOutput",
      "SurfaceTexture",
      "OverlayRenderer",
      "surfaceOutputs",
      "viewfinder",
      "GalleryPhoto",
    )

  private fun kotlin(root: File): List<File> =
    root.walkTopDown().filter { it.extension == "kt" }.toList().also { assertTrue(it.isNotEmpty(), "no Kotlin under ${root.path}") }

  @Test
  fun `the guard reads the glue's and the core's main sources`() {
    assertTrue(reader.isFile, "${reader.path}: the proof reader")
    assertTrue(picture.isFile, "${picture.path}: the proof type")
    assertTrue(File(glueMain, "com/seazn/capture/engine/overlay/OverlayProcessor.kt").isFile, "the glue's own sources")
  }

  @Test
  fun `the proof reader and the proof type name no other way to read a picture`() {
    for (file in listOf(reader, picture)) {
      val text = file.readText()
      for (name in forbidden) assertFalse(name in text, "${file.name} names $name")
    }
  }

  @Test
  fun `the picture's factory is called from the proof reader alone`() {
    val callers = (kotlin(glueMain) + kotlin(coreMain)).filter { "ofScoreLayer(" in it.readText() }.map { it.name }.toSet()
    assertEquals(setOf("OverlayProofReader.kt", "ScoreLayerPicture.kt"), callers, "the factory's declaration, and its one caller")
    val calls = Regex("""ScoreLayerPicture\.ofScoreLayer\(""").findAll(reader.readText()).count()
    assertTrue(calls >= 1, "the reader makes the picture")
  }

  /**
   * Fix wave item 1: an image is answered only under the capture whose swap made it. The reader tags each swap before
   * it swaps, answers no picture when the tag is refused, and checks an image's tag before it reads a pixel of it.
   */
  @Test
  fun `the reader tags each swap and checks an image's tag before it builds a picture`() {
    val text = reader.readText()
    val tag = text.indexOf("if (!EGLExt.eglPresentationTimeANDROID(display, surface, tag)) return false")
    val swap = text.indexOf("return EGL14.eglSwapBuffers(display, surface)")
    assertTrue(tag >= 0, "the reader tags the swap, and a refused tag is no picture")
    assertTrue(swap > tag, "the tag is set before the swap")
    val onImage = text.substring(text.indexOf("private fun onImage("))
    val check = onImage.indexOf("ProofSwapTag.isOwn(")
    val pixels = onImage.indexOf("groundedPixels(image)")
    assertTrue(check >= 0, "the reader checks an image's tag")
    assertTrue(pixels > check, "the tag is checked before the image's pixels are read")
    assertTrue("val pending = if (own) held else null" in onImage, "an image not the capture in flight's answers nobody")
    assertEquals(1, Regex("""groundedPixels\(image\)""").findAll(text).count(), "one read of an image's pixels")
  }

  @Test
  fun `the picture's constructor is private`() {
    val text = picture.readText()
    assertTrue("class ScoreLayerPicture private constructor(" in text, "ScoreLayerPicture's constructor must be private")
  }

  @Test
  fun `nothing declares screen capture`() {
    val manifest = File(glue, "main/AndroidManifest.xml")
    val appJson = File(contracts.parentFile, "app.json")
    for (file in listOf(manifest, appJson)) {
      assertTrue(file.isFile, file.path)
      assertFalse("FOREGROUND_SERVICE_MEDIA_PROJECTION" in file.readText(), "${file.name} declares screen capture")
    }
  }
}
