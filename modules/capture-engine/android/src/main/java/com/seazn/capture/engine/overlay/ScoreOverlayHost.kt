// Stage A, Task 6: the score page on a private display, rebuilt from the phone overlay spike's DisplayHost and
// WebOverlay#createOnDisplay (branch spike/phone-overlay): the system draws the page's window into the processor's
// texture whenever the page changes, so there is no pump and no frame rate of ours (never throttled: owner's rule).
package com.seazn.capture.engine.overlay

import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.SurfaceTexture
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.Surface
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import com.seazn.capture.engine.core.AttachedTexture
import com.seazn.capture.engine.core.OverlayPageRules
import com.seazn.capture.engine.core.PageHost
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.TitleSignal

/** The page's control, for the pairing's owner (Task 7 drives it from the overlay policy). */
interface ScorePage {
  /** Loads [url] on the private display, making it at the first load. The URL already passed `Hosts.onSeazn`. */
  fun load(url: String)

  /** A blank page; the display is kept. */
  fun clear()

  /** The display, its window and the web view go, for good. */
  fun release()
}

/**
 * The pairing's score page (spec §6.2.3): a web view in a window on a private virtual display whose surface is the
 * overlay texture a surface processor attached ([attach]). It is made by its pairing and released with it; a processor
 * coming and going (a streamer released or rebuilt, backgrounding before air, a camera rebuild, a reconnect) only moves
 * the display's surface, never reloads the page.
 *
 * - Nothing is made until the first [load]: a pairing whose page is never loaded costs no display and no web view,
 *   and [hasPage] is false, so the viewfinder stays the camera's own (controller's ruling 3).
 * - [attach] and [detach] run on GL threads and never block them: they post to the main thread in the order the
 *   texture rule ([AttachedTexture]) decided them. Everything else
 *   runs on the main thread.
 * - [onSignal], on the main thread: the title's word ([TitleSignal]), [PageSignal.Failed] for a main-frame error or a
 *   renderer gone (the web view is then replaced, never the app ended), [PageSignal.DisplayRefused] when the display
 *   or its window is refused. Neither failure throws, and the host holds no streamer or encoder to touch.
 * - The URL carries the page's key: it is never logged, put in an exception, a record line or a `toString`, and the
 *   page's console lines and dialogs are dropped unread ([overlayWebView]).
 */
class ScoreOverlayHost(context: Context, private val onSignal: (PageSignal) -> Unit) :
  OverlaySurfaceSource, PageHost<SurfaceTexture>, ScorePage {
  private val app = context.applicationContext
  private val main = Handler(Looper.getMainLooper())
  private val lock = Any()
  private val textures = AttachedTexture<SurfaceTexture>()

  /** Under [lock]: once set, no attach posts and nothing is made. */
  private var released = false

  /** [page]'s `shows`, for the GL and engine threads. */
  @Volatile private var shows = false

  // Main thread only.
  private val page = OverlayPageRules()
  private var shownTexture: SurfaceTexture? = null
  private var surface: Surface? = null
  private var display: VirtualDisplay? = null
  private var window: OverlayWindow? = null
  private var web: WebView? = null
  private val events = Events()

  override fun hasPage(): Boolean = shows

  /** GL thread. The Surface is made here, while the texture is surely alive; the display takes it on main. */
  override fun attach(texture: SurfaceTexture) {
    synchronized(lock) {
      if (released) return
      textures.attach(texture)
      val made = runCatching { Surface(texture) }.getOrNull() ?: return
      main.post { show(texture, made) }
    }
  }

  /** GL thread. Only the texture held is let go; an older processor's late release is ignored (ruling 1). */
  override fun detach(texture: SurfaceTexture) {
    synchronized(lock) {
      if (released || !textures.detach(texture)) return
      main.post { hide(texture) }
    }
  }

  override fun load(url: String) {
    main.post { loadNow(url) }
  }

  override fun clear() {
    main.post { clearNow() }
  }

  override fun release() {
    synchronized(lock) {
      if (released) return
      released = true
    }
    shows = false
    main.post { releaseNow() }
  }

  // ---- Main thread ----

  /** Posted before any release's teardown (attach posts nothing once released), which lets the surface go. */
  private fun show(texture: SurfaceTexture, made: Surface) {
    val old = surface
    shownTexture = texture
    surface = made
    quietly { display?.surface = made }
    old?.release()
  }

  private fun hide(texture: SurfaceTexture) {
    if (shownTexture !== texture) return
    shownTexture = null
    quietly { display?.surface = null }
    surface?.release()
    surface = null
  }

  private fun loadNow(url: String) {
    if (!page.load()) return
    val view = web ?: open()
    if (view == null) {
      page.refused()
      shows = false
      say(PageSignal.DisplayRefused)
      return
    }
    if (!quietly { view.loadUrl(url) }) {
      if (page.failed()) say(PageSignal.Failed)
      return
    }
    page.loaded()
    shows = page.shows
  }

  private fun clearNow() {
    page.clear()
    shows = false
    web?.let { view -> quietly { view.loadUrl(BLANK) } }
  }

  private fun releaseNow() {
    page.release()
    close()
    surface?.release()
    surface = null
    shownTexture = null
  }

  /**
   * The display (private: flags 0, no PUBLIC and no PRESENTATION, so no other app can put content on it and nothing
   * mirrors to it), its window and the web view, or null with nothing left behind when any is refused. The display
   * takes the surface held now, if any.
   */
  private fun open(): WebView? {
    var view: WebView? = null
    try {
      val made = display ?: createDisplay().also { display = it }
      val shown = window ?: OverlayWindow(app, made.display).also { window = it }
      val fresh = overlayWebView(shown.context, events).also { view = it }
      shown.content = fresh
      if (!shown.isShowing) shown.show() else shown.setContentView(fresh, FILL)
      web = fresh
      return fresh
    } catch (t: Throwable) {
      // A refused display or window (the class and message are the system's; no URL was handed over yet).
      view?.let(::destroy)
      close()
      return null
    }
  }

  private fun createDisplay(): VirtualDisplay {
    val manager = app.getSystemService(DisplayManager::class.java) ?: error("no display manager")
    return manager.createVirtualDisplay(NAME, PAGE_WIDTH, PAGE_HEIGHT, DENSITY_DPI, surface, PRIVATE_DISPLAY)
      ?: error("display refused")
  }

  /** The web view, the window and the display go; the surface is the texture's and stays until [hide]. */
  private fun close() {
    web?.let(::destroy)
    web = null
    window?.let { shown -> quietly { shown.dismiss() } }
    window = null
    display?.let { made -> quietly { made.release() } }
    display = null
  }

  /** The renderer is gone: the dead view is replaced on the same window, and the next load uses the new one. */
  private fun replace(dead: WebView) {
    destroy(dead)
    web = null
    val shown = window ?: return
    var view: WebView? = null
    try {
      val fresh = overlayWebView(shown.context, events).also { view = it }
      shown.content = fresh
      shown.setContentView(fresh, FILL)
      web = fresh
    } catch (t: Throwable) {
      // No web view: the next load opens one again, or says the display is refused.
      view?.let(::destroy)
      close()
    }
  }

  private fun destroy(view: WebView) {
    (view.parent as? ViewGroup)?.removeView(view)
    quietly {
      view.stopLoading()
      view.destroy()
    }
  }

  /** A signal to the pairing's owner; its own throw never reaches the main thread's loop. */
  private fun say(signal: PageSignal) {
    quietly { onSignal(signal) }
  }

  private inner class Events : OverlayWebEvents {
    override fun follows(view: WebView, mainFrame: Boolean, redirect: Boolean): Boolean =
      view === web && page.follows(mainFrame, redirect)

    override fun finished(view: WebView) {
      if (view === web) page.finished()
    }

    override fun title(view: WebView, title: String?) {
      if (view !== web || !page.shows) return
      TitleSignal.parse(title)?.let(::say)
    }

    override fun failed(view: WebView) {
      if (view === web && page.failed()) say(PageSignal.Failed)
    }

    override fun rendererGone(view: WebView) {
      if (view !== web) {
        destroy(view)
        return
      }
      replace(view)
      if (page.failed()) say(PageSignal.Failed)
    }
  }

  /** The spike's window: transparent where the page is, never focused or touched, hardware drawn. */
  private class OverlayWindow(context: Context, display: Display) : Presentation(context, display) {
    var content: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
      super.onCreate(savedInstanceState)
      window?.apply {
        setFormat(PixelFormat.TRANSLUCENT)
        setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        addFlags(
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
        )
        setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      }
      content?.let { setContentView(it, FILL) }
    }
  }

  private companion object {
    const val NAME = "seazn-score"
    const val PAGE_WIDTH = OverlayLayer.PAGE_WIDTH
    const val PAGE_HEIGHT = OverlayLayer.PAGE_HEIGHT

    /** The spike's: one dp is one pixel, so the page lays out at 1280 x 720 CSS pixels. */
    const val DENSITY_DPI = 160

    /** Spec §6.2.9: no VIRTUAL_DISPLAY_FLAG_PUBLIC (private to this app) and no PRESENTATION flag. */
    const val PRIVATE_DISPLAY = 0
    const val BLANK = "about:blank"
    val FILL = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)

    /** True when [block] ran; a throw is swallowed, never logged (its message could name the page). */
    inline fun quietly(block: () -> Unit): Boolean =
      try {
        block()
        true
      } catch (t: Throwable) {
        false
      }
  }
}
