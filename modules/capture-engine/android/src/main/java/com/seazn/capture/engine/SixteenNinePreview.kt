package com.seazn.capture.engine

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.util.Size
import android.view.Surface
import com.seazn.capture.engine.core.PreviewPath
import com.seazn.capture.engine.core.Shift
import com.seazn.capture.engine.core.ViewfinderRestart
import com.seazn.capture.engine.core.ViewfinderSurfaces
import com.seazn.capture.engine.overlay.ViewfinderOutput
import com.seazn.capture.engine.preview.OneFor
import com.seazn.capture.engine.preview.PreviewSizes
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
 */
@OptIn(InternalStreamPackApi::class) // 3.2.1: ICameraSource and IPreviewableSource are opt-in to implement (javap), as IEndpointInternal is
class SixteenNineCamera(private val real: ICameraSource, private val sizes: ListedSizes, private val viewfinder: () -> ViewfinderOutput?) : ICameraSource by real {
  private val surfaces = ViewfinderSurfaces<Surface>()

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
   * processor's preview input, so the score is drawn on the viewfinder. Fix round 1, ruling 2: only when the processor
   * routes the viewfinder (a page that may draw on the preview); otherwise, as without our processor or when it cannot
   * give its input in time, the camera previews into the view's surface exactly as before Stage A.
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

  // Fix round 1, finding 3: a stop or reset that throws still hides the viewfinder.
  override suspend fun stopPreview() =
    turn.withLock {
      try {
        real.stopPreview()
      } finally {
        started = false
        withContext(NonCancellable) { shift(viewfinder(), surfaces.stop()) }
      }
    }

  override suspend fun resetPreview() = turn.withLock { reset() }

  /**
   * Task 7, carry 5: the route is read only at a set, so when it moves (a page says ready, a stale score is removed, a
   * page is cleared) the preview is set again, in [ViewfinderRestart]'s order: the camera stopped, the set (which lets
   * the processor's viewfinder go first, carry 7), started again. Nothing when the route has not moved.
   */
  suspend fun reroute(onAir: () -> Boolean) =
    turn.withLock {
      val surface = view
      val routes = viewfinder()?.let(::routes) ?: false
      for (step in ViewfinderRestart.steps(given = surface != null, started = started, routed = routedNow, routes = routes, onAir = onAir())) {
        when (step) {
          ViewfinderRestart.Step.STOP -> real.stopPreview()
          ViewfinderRestart.Step.SET -> set(checkNotNull(surface))
          ViewfinderRestart.Step.START -> start()
        }
      }
    }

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
    real.setPreview(surface)
    routedNow = false
  }

  private suspend fun showRouted(out: ViewfinderOutput, surface: Surface, input: Surface) {
    shift(out, surfaces.set(surface))
    real.setPreview(input)
    routedNow = true
  }

  private suspend fun start() {
    shift(viewfinder(), surfaces.start())
    real.startPreview()
    started = true
  }

  private suspend fun reset() {
    try {
      real.resetPreview()
    } finally {
      started = false
      view = null
      withContext(NonCancellable) { shift(viewfinder(), surfaces.reset()) }
    }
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
 * What the PreviewView binds to: the streamer with its video input's source seen through [SixteenNineCamera]. The
 * streamer's own input is never wrapped or set, so attaching or detaching the preview never reaches the encode (P2).
 * One decorator per real camera ([OneFor]), so the PreviewView, which compares each source with the one before it,
 * sees a camera that has not changed as unchanged (spike §6). The mirror collects the real flow only while the
 * PreviewView collects it, and its sharing coroutine lives in [scope], which [SixteenNineBinding] gives this provider
 * alone and cancels when the streamer is replaced or unbound (review I1).
 */
class SixteenNineProvider(private val real: IWithVideoSource, scope: CoroutineScope, private val sizes: ListedSizes) : IWithVideoSource by real {
  private val cameras = OneFor<ICameraSource, SixteenNineCamera>({ SixteenNineCamera(it, sizes, ::viewfinder) }) {}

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
class SixteenNineBinding(scope: CoroutineScope, sizes: ListedSizes) {
  private val providers = ScopedOneFor<IWithVideoSource, SixteenNineProvider>(scope) { streamer, own -> SixteenNineProvider(streamer, own, sizes) }

  fun of(streamer: IWithVideoSource?): SixteenNineProvider? = providers.of(streamer)

  /** Task 7, carry 5: the bound streamer's camera sets its preview again if its route moved; nothing unbound. */
  suspend fun reroute(onAir: () -> Boolean) {
    providers.current()?.reroute(onAir)
  }
}
