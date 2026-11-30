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
import com.seazn.capture.engine.core.Environment
import com.seazn.capture.engine.core.OverlayPageRules
import com.seazn.capture.engine.core.PageHost
import com.seazn.capture.engine.core.PageLoad
import com.seazn.capture.engine.core.PageNavigation
import com.seazn.capture.engine.core.PageSignal
import com.seazn.capture.engine.core.TitleSignal

/** The page's control, for the pairing's owner (Task 7 drives it from the overlay policy). */
interface ScorePage {
  /** Loads [url] on the private display, making it at the first load, only when https on [env]'s Seazn host (Task 7, carry 4); its words carry [epoch]. */
  fun load(url: String, env: Environment, epoch: Long)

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
 * - [attach] and [detach] run on GL threads and never block them: they post to the main thread in call order. The
 *   texture rule (`AttachedTexture`) is applied once, by the pairing's `PairingPage`, which calls these under its
 *   lock; here a detach is honoured only for the texture the display shows, so a stray one changes nothing.
 *   Everything else runs on the main thread.
 * - The page stays on the Seazn host it was loaded from ([OverlayPageRules]): an off-host redirect, or a main frame
 *   that starts off it, is stopped, blanked and said as [PageSignal.Failed].
 * - [onSignal], on the main thread: the title's word ([TitleSignal]), [PageSignal.Failed] for a main-frame error or a
 *   renderer gone (the web view is then replaced, never the app ended), [PageSignal.DisplayRefused] when the display
 *   or its window is refused. Neither failure throws, and the host holds no streamer or encoder to touch. Each word
 *   carries the core's number for the load it serves ([load]'s epoch; Task 7 fix round 2), so a word for a load since
 *   replaced, or from a released host, is dropped by the core.
 * - The URL carries the page's key: it is never logged, put in an exception, a record line or a `toString`, and the
 *   page's console lines and dialogs are dropped unread ([overlayWebView]).
 */
class ScoreOverlayHost(context: Context, private val onSignal: (epoch: Long, signal: PageSignal) -> Unit) :
  OverlaySurfaceSource, PageHost<SurfaceTexture>, ScorePage {
  private val app = context.applicationContext
  private val main = Handler(Looper.getMainLooper())
  private val lock = Any()

  /** Main thread: the core's number for the load this host serves now; 0 before any. */
  private var serving = 0L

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
      val made = runCatching { Surface(texture) }.getOrNull() ?: return
      main.post { show(texture, made) }
    }
  }

  /** GL thread. [hide] lets go only of the texture shown; any other is ignored (ruling 1). */
  override fun detach(texture: SurfaceTexture) {
    synchronized(lock) {
      if (released) return
      main.post { hide(texture) }
    }
  }

  override fun load(url: String, env: Environment, epoch: Long) {
    main.post {
      serving = epoch
      loadNow(url, env)
    }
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

  private fun loadNow(url: String, env: Environment) {
    when (page.load(url, env)) {
      PageLoad.RELEASED -> return
      PageLoad.OFF_SEAZN -> {
        say(PageSignal.Failed)
        return
      }
      PageLoad.GO -> Unit
    }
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
      // No web view and no display: no page (fix round 1, item 4). The next load opens them again, or says the
      // display is refused.
      view?.let(::destroy)
      close()
      page.refused()
      shows = false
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
    quietly { onSignal(serving, signal) }
  }

  /** The page tried to leave the Seazn host: stopped, blanked, and its load's failure said once. */
  private fun offSeazn(view: WebView) {
    quietly {
      view.stopLoading()
      view.loadUrl(BLANK)
    }
    if (page.failed()) say(PageSignal.Failed)
  }

  private inner class Events : OverlayWebEvents {
    override fun follows(view: WebView, mainFrame: Boolean, redirect: Boolean, url: String): Boolean {
      if (view !== web) return false
      return when (page.navigate(mainFrame, redirect, url)) {
        PageNavigation.FOLLOW -> true
        PageNavigation.REFUSE -> false
        PageNavigation.FAIL -> {
          // Refused now (false: the client returns true); the blank and the failure follow once this callback has
          // returned, since loading a page from inside shouldOverrideUrlLoading is not safe.
          main.post { if (view === web) offSeazn(view) }
          false
        }
      }
    }

    override fun started(view: WebView, url: String) {
      if (view === web && !page.started(url)) offSeazn(view)
    }

    override fun finished(view: WebView) {
      if (view === web) page.finished()
    }

    override fun title(view: WebView, title: String?) {
      if (view !== web || !page.hears) return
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
      // Said before the replace, which may find no page left to fail (item 4).
      val failed = page.failed()
      replace(view)
      if (failed) say(PageSignal.Failed)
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
