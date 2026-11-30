package com.seazn.capture.engine

import android.annotation.SuppressLint
import android.content.Context
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.view.ViewGroup
import com.seazn.capture.engine.core.CameraTouch
import com.seazn.capture.engine.core.Encode
import com.seazn.capture.engine.core.Metering
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.preview.LaidOut
import com.seazn.capture.engine.preview.PreviewFit
import com.seazn.capture.engine.preview.PreviewRelayout
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import io.github.thibaultbee.streampack.ui.views.PreviewView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * The native preview, filling the camera box it is mounted in (AGENTS §6; design follow-up §1).
 * Frames never cross the bridge. The box shows exactly what viewers get (#288): StreamPack's ([PreviewFit.STREAMPACK])
 * PreviewView takes its preview stream's size from the camera source's answer for its own view's AREA, in any shape,
 * and not from the encode's config (javap, see [PreviewFit]), so the PreviewView is laid out at the encode's own size
 * ([Encode]) and scaled to fit the box by [PreviewFit]. An area alone ties a 960 x 960 square with 1280 x 720 (N30), so
 * the view sees the camera through the 16:9 rule ([SixteenNineBinding]): its stream is the listed 16:9 size nearest the
 * encode's, StreamPack's own pick when none is listed (the device's `dumpsys media.camera` and the `preview-size` line
 * say which). FIT stays, so a box that is not quite 16:9 leaves bars and crops nothing.
 *
 * Spec 2026-11-25-zoom-and-metering (owner, 2026-11-24): a pinch zooms and a tap meters focus and exposure there; a
 * double tap gives the camera its own metering back. The view only reads the gestures and hands each to the capture
 * ([CameraTouch]): the capture decides, so the mis-tap this view once refused outright ("a tap on a tripod is a
 * mis-tap") is a tap that moves no frame, and a pinch zooms on air as before it (owner, 2026-11-26).
 * StreamPack's own pinch and tap stay off: they set whatever source it holds, open or not, and its tap locks focus. It
 * follows the pairing's streamer while attached, and only then. It tells the engine
 * whether the viewfinder is shown (CD37): attached to a window that is visible. A screen pushed over the
 * viewfinder may detach it and attach it again; a lock or Background keeps it attached and turns only its
 * window invisible (review C7 I-1), as StreamPack 3.2.1's own PreviewView reads it (javap: it stops its
 * preview in `onWindowVisibilityChanged` on anything but VISIBLE). While a broadcast is held the capture
 * stays open whatever the view does.
 *
 * N42: React Native can leave a view inside the preview unlaid, and a SurfaceView with no size gets no surface: the box
 * stays black while the broadcast runs on. While attached the view checks its preview's tree once a second and lays it
 * out again when [PreviewRelayout] says so, writing one `preview-relaid` line an episode.
 *
 * I5: nothing here may crash the app. A native crash is beyond the JS boundary's reach, so every
 * failure is one `preview-failed` line, with the throwable's class name, and goes no further.
 */
class CapturePreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val failed = CoroutineExceptionHandler { _, t -> failed("follow", t) }
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main + failed)
  private val sixteenNine = SixteenNineBinding(scope, ::onAir) { id, kind -> listed(id, kind) }
  private var following: Job? = null

  /** Stage A, Task 7 (carry 5): while attached, a move of the session's viewfinder route sets the preview again. */
  private var rerouting: Job? = null

  /** Between our attach and detach. `isAttachedToWindow` still reads true inside `onDetachedFromWindow`. */
  private var attached = false

  /** N42's device check: what the debug seam returned at attach, called at detach; null in a release build. */
  private var seamRelease: (() -> Unit)? = null

  /** N42: a fresh rule each attach, so a check from before a detach never confirms one after it. */
  private var relayout = PreviewRelayout()
  private val relayoutCheck =
    object : Runnable {
      override fun run() {
        // A check that throws stops the checks: one preview-failed line, never one a second.
        try {
          relaidIfStale()
          postDelayed(this, RELAYOUT_CHECK_MS)
        } catch (e: Exception) {
          failed("relayout", e)
        }
      }
    }
  /** Spec 2026-11-25-zoom-and-metering §3: two fingers' scale, each move of them. */
  private val pinch =
    ScaleGestureDetector(
      context,
      object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
          touched(CameraTouch.Pinch(detector.scaleFactor))
          return true
        }

        override fun onScaleEnd(detector: ScaleGestureDetector) {
          touched(CameraTouch.PinchEnd)
        }
      },
    ).apply { isQuickScaleEnabled = false } // a double tap and drag is one finger: never a zoom, nor a reset

  /**
   * Spec §4: a tap, confirmed once it is no double tap's first, and a double tap. A second finger cancels a tap
   * (`GestureDetector` on ACTION_POINTER_DOWN), so a pinch is never a tap too. No long press.
   */
  private val taps =
    GestureDetector(
      context,
      object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean = true

        override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
          Metering.point(e.x / preview.width, e.y / preview.height)?.let { touched(CameraTouch.Tap(it)) }
          return true
        }

        override fun onDoubleTap(e: MotionEvent): Boolean {
          touched(CameraTouch.Reset)
          return true
        }

        /**
         * Spec §3.5: one finger past the system's touch slop (a press that moves less is a tap), the share of the picture
         * it moved. Never while two fingers have been down (the detector reports a pinch's focal move as a scroll too).
         */
        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, distanceX: Float, distanceY: Float): Boolean {
          if (multi || pinch.isInProgress) return true
          touched(CameraTouch.Drag(-distanceX / preview.width, -distanceY / preview.height))
          return true
        }
      },
    ).apply { setIsLongpressEnabled(false) }

  private val preview =
    PreviewView(context).apply {
      scaleMode = PreviewView.ScaleMode.FIT
      // Spec 2026-11-25: StreamPack's own gestures stay off; ours are read in [gestured] and decided by the capture.
      enableZoomOnPinch = false
      enableTapToFocus = false
      // Review C7 I-2: StreamPack opens the camera lazily, here at the preview's start, and 3.2.1's PreviewView
      // catches that open's failure and hands it to its listener (javap): the capture hears it.
      listener =
        object : PreviewView.PreviewListener {
          override fun onPreviewFailed(t: Throwable) {
            failed("open", t)
            guarded("open") { EngineHost.capture(context).previewFailed(t) }
          }
        }
    }

  init {
    // The placement's left and top assume the preview is laid out from the box's left, in any locale.
    layoutDirection = LAYOUT_DIRECTION_LTR
    // The size is the preview stream's size (see the class note). Scaling about the corner puts the picture where
    // PreviewFit says; onSizeChanged hands it each size the box takes.
    preview.pivotX = 0f
    preview.pivotY = 0f
    addView(preview, LayoutParams(Encode.WIDTH, Encode.HEIGHT))
    listen()
  }

  /**
   * Spec 2026-11-25-zoom-and-metering: every touch on the picture is read here. The listener sees it in the preview's own
   * coordinates, the encode's 1280 x 720 (Android maps a touch through the scale [place] sets), so a place is a share of
   * its width and height. Consumed, so StreamPack's `onTouchEvent` never runs. The picture is a native view, and no JS
   * draws over it (AGENTS §6). Not clickable: the gestures are a convenience with no screen-reader action of their own.
   */
  @SuppressLint("ClickableViewAccessibility")
  private fun listen() {
    preview.setOnTouchListener { _, event -> gestured(event) }
  }

  /** Two fingers have been down since the press began: its scrolls are a pinch's, never a pan. */
  private var multi = false

  private fun gestured(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        multi = false
      }
      MotionEvent.ACTION_POINTER_DOWN -> multi = true
    }
    try {
      pinch.onTouchEvent(event)
      taps.onTouchEvent(event)
    } catch (e: Exception) {
      failed("touch", e)
    }
    return true
  }

  /** To the capture's queue; I5: a throw is one `preview-failed` line. */
  private fun touched(touch: CameraTouch) = guarded("touch") { EngineHost.capture(context).touch(touch) }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    place(w, h)
  }

  /** The encode-sized preview, scaled uniformly into the box and centred: the whole box is the encode's picture. */
  private fun place(boxWidth: Int, boxHeight: Int) {
    val at = PreviewFit.place(boxWidth, boxHeight)
    preview.scaleX = at.scale
    preview.scaleY = at.scale
    preview.translationX = at.left
    preview.translationY = at.top
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    report("attach") // CD37: the capture is wanted on the viewfinder while Paired
    relayout = PreviewRelayout()
    removeCallbacks(relayoutCheck)
    postDelayed(relayoutCheck, RELAYOUT_CHECK_MS)
    guarded("seam") { seamRelease = PreviewSeam.onAttach?.invoke(preview) }
    following?.cancel()
    // A null streamer unbinds: `setVideoSourceProvider(null)` (StreamPack 3.2.1, as 3.2.0, a suspend function).
    following =
      scope.launch {
        EngineHost.capture(context).streamer.collect { streamer ->
          try {
            preview.setVideoSourceProvider(sixteenNine.of(streamer))
          } catch (e: CancellationException) {
            throw e
          } catch (e: Exception) {
            failed("follow", e) // review C7 M-7: one streamer's bind failed; the follow carries on to the next
          }
        }
      }
    rerouting?.cancel()
    rerouting = scope.launch { EngineHost.overlay(context).routeHandOvers.collect { rerouted() } }
  }

  /** The bound camera's route is read again; a throw is one `preview-failed` line, and the next move tries again. */
  private suspend fun rerouted() {
    try {
      sixteenNine.reroute(::onAir)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      failed("reroute", e)
    }
  }

  /**
   * Fix round 2: read under the camera's turn when the reroute runs, not when it was queued; on air it does nothing,
   * and the broadcast's end hands the route over again. A throw reads as on air: no re-set is the safe side.
   */
  private fun onAir(): Boolean =
    try {
      EngineHost.core(context).broadcastHeld()
    } catch (e: Exception) {
      true
    }

  /** The camera whose sizes last failed to read: the line is written once per camera (review M2), not on every ask. */
  @Volatile private var sizesFailed: String? = null

  /**
   * The camera's sizes for the 16:9 rule (N30). A failed read is one `preview-failed {sizes}` line per camera, and
   * StreamPack's own pick stands. PreviewView asks from its own thread, which need not be main.
   */
  private fun listed(cameraId: String, kind: Class<*>): List<Pair<Int, Int>> =
    try {
      listedSizes(context, cameraId, kind)
    } catch (e: Exception) {
      if (sizesFailed != cameraId) {
        sizesFailed = cameraId
        failed("sizes", e)
      }
      emptyList()
    }

  /** I-1: a lock or Background turns the window invisible and leaves the view attached. */
  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    report("visibility", visibility)
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(relayoutCheck)
    guarded("seam") { seamRelease?.invoke() }
    seamRelease = null
    following?.cancel()
    following = null
    rerouting?.cancel()
    rerouting = null
    attached = false
    report("detach")
    super.onDetachedFromWindow()
  }

  /**
   * N42: lays this view and every view under it out again, each marked so none is skipped as laid out, through
   * ExpoView's own `measureAndLayout`: the LinearLayout places the preview as it always does.
   */
  private fun relaidIfStale() {
    val asked = relayout.check(laidOut(preview)) ?: return
    forceLayoutAll(this)
    measureAndLayout()
    asked.entry?.let(EngineHost::line)
  }

  private fun laidOut(view: View): LaidOut =
    LaidOut(view.visibility == VISIBLE, view.width, view.height, view.isLayoutRequested, childrenOf(view).map(::laidOut))

  private fun forceLayoutAll(view: View) {
    view.forceLayout()
    childrenOf(view).forEach(::forceLayoutAll)
  }

  private fun childrenOf(view: View): List<View> = if (view is ViewGroup) List(view.childCount, view::getChildAt) else emptyList()

  /** The viewfinder is shown while attached to a visible window; the engine hears each change of either. */
  private fun report(action: String, visibility: Int = windowVisibility) {
    guarded(action) { EngineHost.core(context).viewfinder(attached && visibility == VISIBLE) }
  }

  private fun guarded(action: String, block: () -> Unit) {
    try {
      block()
    } catch (e: Exception) {
      failed(action, e)
    }
  }

  private fun failed(action: String, t: Throwable) {
    EngineHost.line(RecordEntry("preview-failed", listOf("action" to action, "error" to t.javaClass.simpleName)))
  }

  private companion object {
    /** N42: how often the preview's tree is checked; a lost layout is mended within two checks. */
    const val RELAYOUT_CHECK_MS = 1_000L
  }
}
