package com.seazn.capture.engine

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.util.Size
import android.view.Surface
import com.seazn.capture.engine.core.HiddenViewfinder
import com.seazn.capture.engine.core.KeptPreview
import com.seazn.capture.engine.core.PreviewPath
import com.seazn.capture.engine.core.Shift
import com.seazn.capture.engine.core.ViewfinderRestart
import com.seazn.capture.engine.core.ViewfinderSurfaces
import com.seazn.capture.engine.overlay.ViewfinderOutput
import com.seazn.capture.engine.preview.OneFor
import com.seazn.capture.engine.preview.PreviewSizes
import com.seazn.capture.engine.preview.Retired
import com.seazn.capture.engine.preview.ScopedOneFor
import io.github.thibaultbee.streampack.core.elements.sources.video.IVideoSource
import io.github.thibaultbee.streampack.core.elements.sources.video.camera.ICameraSource
import io.github.thibaultbee.streampack.core.interfaces.IWithVideoSource
import io.github.thibaultbee.streampack.core.logger.Logger
import io.github.thibaultbee.streampack.core.pipelines.inputs.IVideoInput
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** The sizes a camera lists for the class a preview asks about, as (width, height). */
typealias ListedSizes = (cameraId: String, targetClass: Class<*>) -> List<Pair<Int, Int>>

/** The sizes [cameraId] lists for [targetClass], read as StreamerAdapter.reportPreviewSizes reads them; throws as the read does. */
fun listedSizes(context: Context, cameraId: String, targetClass: Class<*>): List<Pair<Int, Int>> {
  val manager = context.getSystemService(CameraManager::class.java)
  val map = manager.getCameraCharacteristics(cameraId).get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
  return map?.getOutputSizes(targetClass).orEmpty().map { it.width to it.height }
}

/**
 * N30 (D3 findings design §4): StreamPack 3.2.1's PreviewView takes its viewfinder's size from the camera source's
 * `getPreviewSize`, which picks by area alone, so a 960 x 960 square ties 1280 x 720 and can win. This is the camera
 * with that one answer given by [PreviewSizes.answer] (the 16:9 rule, StreamPack's own answer when no 16:9 size is
 * listed), and its preview calls route the view's surface through our processor (Task 5b, below); every other member
 * is the real source's, by delegation (spike notes,
 * `docs/specs/2026-10-12-s1-a1-preview-spike.md`). The answer sizes the viewfinder's surface, which the camera session
 * takes as the preview's output (spike §4).
 *
 * Device finding on PR #81: on air, a routed preview hidden by Home or a lock keeps the camera's preview output
 * ([HiddenViewfinder], [KeptPreview]): a broadcast [held] (Arming to its end, the reroute's own read) and this camera
 * the streamer's [current] one. The skipped stop and reset are paid once at the broadcast's end hand-over ([reroute]).
 */
@OptIn(InternalStreamPackApi::class) // 3.2.1: ICameraSource and IPreviewableSource are opt-in to implement (javap), as IEndpointInternal is
class SixteenNineCamera(
  private val real: ICameraSource,
  private val sizes: ListedSizes,
  private val viewfinder: () -> ViewfinderOutput?,
  private val held: () -> Boolean,
  private val current: () -> Boolean,
) : ICameraSource by real {
  private val surfaces = ViewfinderSurfaces<Surface>()
  private val kept = KeptPreview()

  /** The token of this wrapper's show the processor holds, or null: a hide names it (fix round 1, finding 1). */
  private var token: Long? = null

  /**
   * Task 7, carry 5: PreviewView's calls and [reroute] each run whole, one at a time, so a reroute never lands between a
   * set and its start. Under it: the view's surface last set, whether the preview was set routed, and started.
   */
  private val turn = Mutex()
  private var view: Surface? = null
  private var routedNow = false
  private var started = false

  override fun <T> getPreviewSize(targetSize: Size, targetClass: Class<T>): Size {
    val (width, height) = PreviewSizes.answer(sizes(real.cameraId, targetClass)) { real.getPreviewSize(targetSize, targetClass).let { it.width to it.height } }
    return Size(width, height)
  }

  /**
   * Task 5b (spec §6.1): the view's surface becomes our processor's viewfinder, and the camera previews into the
   * processor's preview input, so the score is drawn on the viewfinder. Fix round 1, ruling 2: when the processor
   * routes the viewfinder, which since the RootEncoder copy's item 1 is always, page or none; without our processor, or
   * when it cannot give its input in time, the camera previews into the view's surface exactly as before Stage A.
   */
  override suspend fun setPreview(surface: Surface) = turn.withLock { set(surface) }

  // The interface's default calls setPreview then startPreview on the delegate, which would skip ours.
  override suspend fun startPreview(surface: Surface) =
    turn.withLock {
      set(surface)
      try {
        start()
      } catch (t: Throwable) {
        withContext(NonCancellable) { reset() }
        throw t
      }
    }

  override suspend fun startPreview() = turn.withLock { start() }

  // Fix round 1, finding 3: a stop or reset that throws still hides the viewfinder. PR #81: kept on air, the camera's
  // stop is skipped too, so nothing in Camera2 changes while hidden; the camera's frames reach the processor's input
  // and are taken with no viewfinder to draw on (OverlayProcessor.onPreviewFrame).
  override suspend fun stopPreview() =
    turn.withLock {
      try {
        if (kept.stop(keeps())) onCamera("stopPreview") { real.stopPreview() }
      } finally {
        started = false
        withContext(NonCancellable) { shift(viewfinder(), surfaces.stop()) }
      }
    }

  override suspend fun resetPreview() = turn.withLock { reset() }

  /**
   * Task 7, carry 5: the route is read only at a set, so when it moves (since the RootEncoder copy's item 1, only a
   * fallback set direct meeting the always-routed route) the preview is set again, in [ViewfinderRestart]'s order: the camera stopped, the set (which lets
   * the processor's viewfinder go first, carry 7), started again. Nothing when the route has not moved.
   */
  suspend fun reroute(onAir: () -> Boolean) =
    turn.withLock {
      val air = onAir()
      settle(air)
      val surface = view
      val routes = viewfinder()?.let(::routes) ?: false
      for (step in ViewfinderRestart.steps(given = surface != null, started = started, routed = routedNow, routes = routes, onAir = air)) {
        when (step) {
          ViewfinderRestart.Step.STOP -> onCamera("stopPreview") { real.stopPreview() }
          ViewfinderRestart.Step.SET -> set(checkNotNull(surface))
          ViewfinderRestart.Step.START -> start()
        }
      }
    }

  /**
   * PR #81: the broadcast's end hand-over (core `OverlayDriver`, with the broadcast already read over) pays a kept stop
   * and reset once, before the capture's close releases the streamer, so StreamPack's release meets no preview output
   * of ours, as before the rule. The view is forgotten as a reset forgets it; the viewfinder was hidden at the stop.
   */
  private suspend fun settle(air: Boolean) {
    if (!kept.settle(held = air)) return
    try {
      onCamera("stopPreview") { real.stopPreview() }
      onCamera("resetPreview") { real.resetPreview() }
    } catch (t: Throwable) {
      kept.failed() // a refused recreate may leave the output: still owed, paid by the next hand-over or reset
      throw t
    }
    started = false
    view = null
  }

  /** PR #81: the tested rule, read at each stop and reset. */
  private fun keeps(): Boolean = HiddenViewfinder.keepsCamera(routed = routedNow, held = held(), current = current())

  private suspend fun set(surface: Surface) {
    view = surface
    val out = viewfinder()
    val input = out?.takeIf(::routes)?.let { routed(it) }
    if (out == null || input == null) {
      direct(out, surface)
      return
    }
    showRouted(out, surface, input)
  }

  /**
   * The camera's own preview, as before Stage A. Carry 7: a viewfinder the processor has not confirmed let go would give
   * the view's surface two producers, so the camera stays routed then, when the processor's input can be had.
   */
  private suspend fun direct(out: ViewfinderOutput?, surface: Surface) {
    val letGo = shift(out, surfaces.reset())
    val fallback = if (out != null && !letGo) routed(out) else null
    if (ViewfinderRestart.afterHide(letGo, routedInput = fallback != null) == PreviewPath.ROUTED) {
      Logger.w(TAG, "Viewfinder not let go: staying routed")
      showRouted(checkNotNull(out), surface, checkNotNull(fallback))
      return
    }
    onCamera("setPreview") { real.setPreview(surface) }
    kept.shown()
    routedNow = false
  }

  // PR #81: on the return from a kept hide, the input is the same Surface, so StreamPack's addOutput finds it already
  // added and returns with no restart (3.2.1 CameraController.kt:113-115): the session is not recreated.
  private suspend fun showRouted(out: ViewfinderOutput, surface: Surface, input: Surface) {
    shift(out, surfaces.set(surface))
    onCamera("setPreview") { real.setPreview(input) }
    kept.shown()
    routedNow = true
  }

  private suspend fun start() {
    shift(viewfinder(), surfaces.start())
    onCamera("startPreview") { real.startPreview() }
    kept.shown()
    started = true
  }

  private suspend fun reset() {
    try {
      if (kept.reset(keeps())) onCamera("resetPreview") { real.resetPreview() }
    } finally {
      started = false
      view = null
      withContext(NonCancellable) { shift(viewfinder(), surfaces.reset()) }
    }
  }

  /**
   * N72, review 2 I1: every call this wrapper makes on its real camera, unless the capture retired it at its streamer's
   * release ([ReleasedCameras]); then it is skipped and said. The viewfinder's own hide and show still run, so a late stop
   * still lets the processor's viewfinder go.
   */
  private inline fun onCamera(call: String, block: () -> Unit) {
    if (ReleasedCameras.gate.passes(real, call)) block()
  }

  /** The processor's route; a throw is the direct viewfinder. */
  private fun routes(out: ViewfinderOutput): Boolean =
    try {
      out.routesViewfinder()
    } catch (e: Exception) {
      Logger.w(TAG, "Viewfinder route failed", e)
      false
    }

  private suspend fun routed(out: ViewfinderOutput): Surface? =
    try {
      withContext(Dispatchers.IO) { out.previewInput() }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Logger.w(TAG, "Viewfinder input failed", e)
      null
    }

  /**
   * The hide first, by this wrapper's token, then the show; off the main thread (each waits for the GL thread, bounded).
   * True when nothing is left held: no hide was needed, or the processor confirmed it (carry 7).
   */
  private suspend fun shift(out: ViewfinderOutput?, shift: Shift<Surface>): Boolean {
    if (out == null) return true
    var letGo = true
    if (shift.hide != null) {
      token?.let { held -> letGo = withContext(Dispatchers.IO) { out.hideViewfinder(held) } }
      token = null
    }
    shift.show?.let { surface -> token = withContext(Dispatchers.IO) { out.showViewfinder(surface) } }
    return letGo
  }

  private companion object {
    const val TAG = "SixteenNineCamera"
  }
}

/**
 * N72, review 2 I1: the process's retired cameras. `StreamerAdapter`'s release retires its streamer's camera before any
 * StreamPack call; the preview wrapper then skips every call on it, and says so as a `vendor-log` line.
 */
object ReleasedCameras {
  val gate = Retired<ICameraSource> { call -> Logger.w("SixteenNineCamera", "A released camera's $call was skipped") }
}

/**
 * What the PreviewView binds to: the streamer with its video input's source seen through [SixteenNineCamera]. The
 * streamer's own input is never wrapped or set, so attaching or detaching the preview never reaches the encode (P2).
 * One decorator per real camera ([OneFor]), so the PreviewView, which compares each source with the one before it,
 * sees a camera that has not changed as unchanged (spike §6). The mirror collects the real flow only while the
 * PreviewView collects it, and its sharing coroutine lives in [scope], which [SixteenNineBinding] gives this provider
 * alone and cancels when the streamer is replaced or unbound (review I1).
 */
class SixteenNineProvider(private val real: IWithVideoSource, scope: CoroutineScope, private val sizes: ListedSizes, private val held: () -> Boolean) : IWithVideoSource by real {
  private val cameras = OneFor<ICameraSource, SixteenNineCamera>({ camera -> SixteenNineCamera(camera, sizes, ::viewfinder, held) { real.videoInput.sourceFlow.value == camera } }) {}

  /** Task 5b: the processor that draws the viewfinder, read at each preview call: ours, or null for StreamPack's own. */
  private fun viewfinder(): ViewfinderOutput? = real.videoInput.processor as? ViewfinderOutput

  private fun through(source: IVideoSource?): IVideoSource? = if (source is ICameraSource) cameras.of(source) else source

  /** Task 7, carry 5: the camera this provider shows now sets its preview again if its route moved. */
  suspend fun reroute(onAir: () -> Boolean) {
    cameras.current()?.reroute(onAir)
  }

  override val videoInput: IVideoInput =
    object : IVideoInput by real.videoInput {
      override val sourceFlow: StateFlow<IVideoSource?> =
        real.videoInput.sourceFlow.map(::through).stateIn(scope, SharingStarted.WhileSubscribed(), through(real.videoInput.sourceFlow.value))
    }
}

/**
 * One provider per real streamer ([ScopedOneFor]), so the PreviewView, which keeps a streamer equal to the one it holds
 * ("Streamer already set"), keeps it across a re-attach, and its flow keeps following a camera switch. A new streamer
 * gets a new provider; null unbinds and forgets, so a streamer bound again gets a new one whose first value is its
 * camera now. Each provider's mirror runs in a child of [scope] of its own, cancelled when its streamer is replaced or
 * unbound, never at detach: the view's scope is never cancelled, so a released streamer is held by nothing (review I1).
 */
class SixteenNineBinding(scope: CoroutineScope, held: () -> Boolean, sizes: ListedSizes) {
  private val providers = ScopedOneFor<IWithVideoSource, SixteenNineProvider>(scope) { streamer, own -> SixteenNineProvider(streamer, own, sizes, held) }

  fun of(streamer: IWithVideoSource?): SixteenNineProvider? = providers.of(streamer)

  /** Task 7, carry 5: the bound streamer's camera sets its preview again if its route moved; nothing unbound. */
  suspend fun reroute(onAir: () -> Boolean) {
    providers.current()?.reroute(onAir)
  }
}
