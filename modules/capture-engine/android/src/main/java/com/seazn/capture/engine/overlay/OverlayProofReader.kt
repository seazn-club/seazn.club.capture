package com.seazn.capture.engine.overlay

import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.HardwareBuffer
import android.media.ImageReader
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import com.seazn.capture.engine.core.ProofSwapTag
import com.seazn.capture.engine.core.ScoreLayerPicture
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Sponsor airtime (spec §4 approach 1, §6.4.3, §9.3): the score layer alone, read back for a sponsor proof. Its only
 * input is an [OverlayLayer]; its only surface is its own [ImageReader]'s, which no render loop draws the camera into.
 * A capture clears that surface to transparent, draws the layer's quad and swaps: the swap returns at once, and the
 * pixels arrive on the reader's own thread, which copies them, lays them over a flat grey ground (JPEG has no alpha),
 * encodes a JPEG (quality 80, no EXIF: `Bitmap.compress` writes none) and makes the one [ScoreLayerPicture] the proof
 * may carry. Nothing is written to a file, a log or the record.
 *
 * - [start], [capture] and [release] run on the processor's GL thread, its context current. They never wait on another
 *   thread, and every one puts back the draw surface, the read surface and the viewport it found, whatever throws.
 * - At most one capture is in flight, so the reader's two images always leave the swap a free buffer. A capture asked
 *   for while one is in flight, or one that fails on the GL thread, is answered at once with no picture.
 * - Each swap is tagged with its own number ([ProofSwapTag]), set as the buffer's presentation time, which the image
 *   carries as its timestamp. An image is answered only under the capture in flight with its tag; any other (an
 *   earlier capture's, late, or one the tag never reached) is closed unanswered, and the capture in flight waits for
 *   its own image or is timed out. A tag the driver refuses is no picture.
 * - [answer] is called once a capture, on the GL thread or the reader's: `(ticket, picture or null, inVideo, glMs)`,
 *   glMs the GL thread's whole milliseconds, rounded up, or null when it did not finish. A throw on the reader's thread
 *   answers no picture. Every image is closed.
 * - [release] destroys the EGL surface on the GL thread, then closes the image reader and quits the thread on the
 *   reader's own thread, after any image it is working on.
 */
internal class OverlayProofReader(private val answer: (ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) -> Unit) {
  /** One capture in flight: its ticket, whether its frame's score was in the video, and its GL time once known. */
  private class Pending(val ticket: Long, val tag: Long, val inVideo: Boolean, val startedMs: Long) {
    val glDone = CountDownLatch(1)

    @Volatile var glMs: Long? = null
  }

  private var display: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var surface: EGLSurface = EGL14.EGL_NO_SURFACE
  private var images: ImageReader? = null
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private val inFlight = AtomicReference<Pending?>(null)

  /** The last swap's tag; the GL thread's alone. */
  private var lastTag = 0L

  /**
   * GL thread, the processor's context current: the image reader, its thread, and an EGL window surface over it on the
   * current display, with the current context's own config (by its `EGL_CONFIG_ID`). Throws on any failure, having let
   * go of whatever it made; the caller then has no reader.
   */
  fun start() {
    val display = EGL14.eglGetCurrentDisplay()
    val context = EGL14.eglGetCurrentContext()
    check(display != EGL14.EGL_NO_DISPLAY && context != EGL14.EGL_NO_CONTEXT) { "no current context" }
    val config = configOf(display, context)
    val thread = HandlerThread(THREAD_NAME).apply { start() }
    var images: ImageReader? = null
    var surface = EGL14.EGL_NO_SURFACE
    try {
      val handler = Handler(thread.looper)
      images = ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, MAX_IMAGES, USAGE)
      images.setOnImageAvailableListener({ onImage(it) }, handler)
      surface = EGL14.eglCreateWindowSurface(display, config, images.surface, intArrayOf(EGL14.EGL_NONE), 0)
      check(surface != EGL14.EGL_NO_SURFACE) { "proof surface: EGL error 0x${Integer.toHexString(EGL14.eglGetError())}" }
      noWaitOnSwap(display, context, surface)
      this.display = display
      this.surface = surface
      this.images = images
      this.thread = thread
      this.handler = handler
    } catch (t: Throwable) {
      if (surface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(display, surface)
      images?.close()
      thread.quitSafely()
      throw t
    }
  }

  /**
   * GL thread, once a capture is asked for: the layer's quad drawn on the proof surface alone, over transparent, and
   * swapped. A capture already in flight (unless it is lost, past [LOST_MS]), no surface, or a failure here answers no
   * picture at once.
   */
  fun capture(ticket: Long, layer: OverlayLayer, inVideo: Boolean) {
    val started = SystemClock.elapsedRealtimeNanos()
    lastTag = ProofSwapTag.next(lastTag)
    val pending = Pending(ticket, lastTag, inVideo, started / NANOS_PER_MS)
    if (surface == EGL14.EGL_NO_SURFACE || !claim(pending)) {
      answer(ticket, null, inVideo, null)
      return
    }
    val drawn = drawAside(layer, pending.tag)
    if (!drawn) {
      inFlight.compareAndSet(pending, null)
      pending.glDone.countDown()
      answer(ticket, null, inVideo, null)
      return
    }
    pending.glMs = ceilMs(SystemClock.elapsedRealtimeNanos() - started)
    pending.glDone.countDown()
  }

  /**
   * GL thread: the surface goes, then the image reader and its thread, on that thread, after any image it holds. A
   * capture in flight is never answered (its ticket times out in the session's policy). Never throws.
   */
  fun release() {
    val surface = this.surface
    this.surface = EGL14.EGL_NO_SURFACE
    if (surface != EGL14.EGL_NO_SURFACE) {
      try {
        EGL14.eglDestroySurface(display, surface)
      } catch (_: Throwable) {
      }
    }
    val images = this.images
    val thread = this.thread
    val handler = this.handler
    this.images = null
    this.thread = null
    this.handler = null
    val closed = Runnable {
      try {
        images?.close()
      } catch (_: Throwable) {
      }
      thread?.quitSafely()
    }
    if (handler == null || !handler.post(closed)) closed.run()
  }

  /** In flight from here: free, or the one held is lost (its image never came within [LOST_MS]). */
  private fun claim(pending: Pending): Boolean {
    val held = inFlight.get()
    if (held != null && pending.startedMs - held.startedMs < LOST_MS) return false
    return inFlight.compareAndSet(held, pending)
  }

  /**
   * The draw on the proof surface, tagged [tag], then the surfaces and the viewport put back as they were, whatever
   * throws. True when the swap took the frame; false, with no swap, when the tag is refused.
   */
  private fun drawAside(layer: OverlayLayer, tag: Long): Boolean {
    val draw = EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW)
    val read = EGL14.eglGetCurrentSurface(EGL14.EGL_READ)
    val context = EGL14.eglGetCurrentContext()
    val viewport = IntArray(4)
    GLES20.glGetIntegerv(GLES20.GL_VIEWPORT, viewport, 0)
    try {
      if (!EGL14.eglMakeCurrent(display, surface, surface, context)) return false
      GLES20.glViewport(0, 0, WIDTH, HEIGHT)
      GLES20.glDisable(GLES20.GL_SCISSOR_TEST)
      GLES20.glClearColor(0f, 0f, 0f, 0f)
      GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
      layer.draw()
      if (!EGLExt.eglPresentationTimeANDROID(display, surface, tag)) return false
      return EGL14.eglSwapBuffers(display, surface)
    } catch (_: Throwable) {
      return false
    } finally {
      try {
        EGL14.eglMakeCurrent(display, draw, read, context)
        GLES20.glViewport(viewport[0], viewport[1], viewport[2], viewport[3])
      } catch (_: Throwable) {
      }
    }
  }

  /**
   * The reader's thread: the newest image; when it is the capture in flight's swap, copied and closed, then the proof's
   * JPEG, then the answer. Any other image is closed unanswered and leaves the capture in flight as it was.
   */
  private fun onImage(reader: ImageReader) {
    val image =
      try {
        reader.acquireLatestImage()
      } catch (_: Throwable) {
        null
      } ?: return
    val held = inFlight.get()
    val own =
      try {
        ProofSwapTag.isOwn(image.timestamp, held?.tag)
      } catch (_: Throwable) {
        false
      }
    val pending = if (own) held else null
    val pixels =
      try {
        if (pending == null) null else groundedPixels(image)
      } catch (_: Throwable) {
        null
      } finally {
        image.close()
      }
    if (pending == null) return
    val picture =
      try {
        pixels?.let(::jpeg)?.let { ScoreLayerPicture.ofScoreLayer(it, WIDTH, HEIGHT) }
      } catch (_: Throwable) {
        null
      }
    try {
      pending.glDone.await(GL_WAIT_MS, TimeUnit.MILLISECONDS)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    }
    inFlight.compareAndSet(pending, null)
    // A throw here would end the reader's thread, and the app with it: the session's policy times the ticket out instead.
    try {
      answer(pending.ticket, picture, pending.inVideo, pending.glMs)
    } catch (_: Throwable) {
    }
  }

  /**
   * The image's pixels, premultiplied RGBA as the quad's blend left them, laid over the flat ground ([GROUND], 0x80):
   * each colour plus the ground times (1 - alpha), opaque. Honours the plane's row stride; [WIDTH] × [HEIGHT] ARGB ints.
   */
  private fun groundedPixels(image: android.media.Image): IntArray {
    val plane = image.planes[0]
    val buffer = plane.buffer
    val rowStride = plane.rowStride
    val pixelStride = plane.pixelStride
    val out = IntArray(WIDTH * HEIGHT)
    val row = ByteArray(rowStride)
    for (y in 0 until HEIGHT) {
      buffer.position(y * rowStride)
      buffer.get(row, 0, minOf(rowStride, buffer.remaining()))
      for (x in 0 until WIDTH) {
        val at = x * pixelStride
        val a = row[at + 3].toInt() and 0xFF
        val under = GROUND * (0xFF - a) / 0xFF
        val r = minOf(0xFF, (row[at].toInt() and 0xFF) + under)
        val g = minOf(0xFF, (row[at + 1].toInt() and 0xFF) + under)
        val b = minOf(0xFF, (row[at + 2].toInt() and 0xFF) + under)
        out[y * WIDTH + x] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
      }
    }
    return out
  }

  /** JPEG at [QUALITY], in memory; `Bitmap.compress` writes no EXIF. */
  private fun jpeg(pixels: IntArray): ByteArray {
    val bitmap = Bitmap.createBitmap(pixels, WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
    try {
      val out = ByteArrayOutputStream(JPEG_START_BYTES)
      check(bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) { "compress refused" }
      return out.toByteArray()
    } finally {
      bitmap.recycle()
    }
  }

  private companion object {
    /** Spec §6.4: the proof's size, inside the contract's 640 × 360. */
    const val WIDTH = 320
    const val HEIGHT = 180

    /** Two images: one the reader holds while copying, one free for the next swap. */
    const val MAX_IMAGES = 2

    /** Read by the CPU, drawn by the GPU. */
    const val USAGE = HardwareBuffer.USAGE_CPU_READ_OFTEN or HardwareBuffer.USAGE_GPU_COLOR_OUTPUT

    /** The plan's pick (spec §13): a flat mid grey, #808080, under the score layer. */
    const val GROUND = 0x80
    const val QUALITY = 80
    const val JPEG_START_BYTES = 16_384

    /** How long the reader's thread waits for the GL thread to finish timing a capture it has the image of. */
    const val GL_WAIT_MS = 100L

    /** A capture whose image has not come in this long is lost: the next capture may go. The policy gave up at 500 ms. */
    const val LOST_MS = 1_000L

    const val NANOS_PER_MS = 1_000_000L
    const val THREAD_NAME = "seazn-proof"

    fun ceilMs(nanos: Long): Long = (nanos + NANOS_PER_MS - 1) / NANOS_PER_MS

    /** The current context's own config, so the proof surface matches it (no second config, no second context). */
    fun configOf(display: EGLDisplay, context: EGLContext): EGLConfig {
      val id = IntArray(1)
      check(EGL14.eglQueryContext(display, context, EGL14.EGL_CONFIG_ID, id, 0)) { "no config id" }
      val configs = arrayOfNulls<EGLConfig>(1)
      val found = IntArray(1)
      val ok = EGL14.eglChooseConfig(display, intArrayOf(EGL14.EGL_CONFIG_ID, id[0], EGL14.EGL_NONE), 0, configs, 0, 1, found, 0)
      check(ok && found[0] == 1) { "no config" }
      return checkNotNull(configs[0])
    }

    /**
     * The proof surface swaps without waiting for a free buffer, so the GL thread is never held by it; made current for
     * the call and the current surfaces put back, whatever throws.
     */
    fun noWaitOnSwap(display: EGLDisplay, context: EGLContext, surface: EGLSurface) {
      val draw = EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW)
      val read = EGL14.eglGetCurrentSurface(EGL14.EGL_READ)
      try {
        check(EGL14.eglMakeCurrent(display, surface, surface, context)) { "proof surface not current" }
        EGL14.eglSwapInterval(display, 0)
      } finally {
        EGL14.eglMakeCurrent(display, draw, read, context)
      }
    }
  }
}
