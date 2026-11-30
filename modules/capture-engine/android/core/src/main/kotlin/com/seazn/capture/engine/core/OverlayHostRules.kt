package com.seazn.capture.engine.core

/**
 * Stage A, Task 6 (controller's ruling 1): the overlay texture a page host draws into. Every streamer makes two
 * surface processors, and a camera rebuild makes a new streamer; each processor attaches its own texture at its start
 * and detaches it at its release, on its own GL thread, so an older one's release can land after a newer one's start.
 *
 * - [attach] replaces: the newest texture is the one held. It returns the texture it replaced, if another.
 * - [detach] lets go only of the texture held: true when it did. A texture no longer held is ignored (false), so an
 *   old processor's late release never takes the page off a new processor's texture.
 *
 * Thread-safe: the callers are several GL threads.
 */
class AttachedTexture<T : Any> {
  private var current: T? = null

  val held: T?
    @Synchronized get() = current

  @Synchronized
  fun attach(texture: T): T? {
    val old = current
    current = texture
    return old.takeIf { it !== texture }
  }

  @Synchronized
  fun detach(texture: T): Boolean {
    if (current !== texture) return false
    current = null
    return true
  }
}

/** A page host as its pairing sees it: the texture handed over, whether a page shows, and its end. */
interface PageHost<T : Any> {
  fun attach(texture: T)

  fun detach(texture: T)

  fun hasPage(): Boolean

  fun release()
}

/**
 * Stage A, Task 6 (spec §6.2.3; controller's ruling 2): the score page belongs to the pairing, not the streamer. The
 * one source every streamer's processors attach to, for the engine's life:
 *
 * - [open] at a pairing's start makes its host ([make]) once and hands it the texture a processor already holds.
 * - [attach] and [detach] (a processor's start and release: a streamer released or rebuilt, backgrounding before air,
 *   a camera rebuild, a reconnect) only move the texture ([AttachedTexture]'s rule); the host and its page stay.
 * - [close] at the pairing's end (unpair, a court's exit) releases the host. The texture stays held for the next one.
 * - [hasPage] is false with no pairing, and otherwise the host's.
 *
 * Thread-safe: GL threads attach and detach, the engine's thread opens and closes.
 */
class PairingPage<T : Any, H : PageHost<T>>(private val make: () -> H) {
  private val textures = AttachedTexture<T>()

  @Volatile private var host: H? = null

  @Synchronized
  fun attach(texture: T) {
    textures.attach(texture)
    host?.attach(texture)
  }

  @Synchronized
  fun detach(texture: T) {
    if (textures.detach(texture)) host?.detach(texture)
  }

  @Synchronized
  fun open(): H =
    host ?: make().also { made ->
      textures.held?.let(made::attach)
      host = made
    }

  @Synchronized
  fun close() {
    val gone = host ?: return
    host = null
    gone.release()
  }

  fun hasPage(): Boolean = host?.hasPage() == true

  /** Task 7: the pairing's host, for the session's orders; null with no pairing. */
  val current: H?
    get() = host
}

/** What [OverlayPageRules.load] allows: the load, nothing (off the Seazn host: a failure), or nothing (released). */
enum class PageLoad { GO, OFF_SEAZN, RELEASED }

/** What a navigation the page or a server starts gets: followed, refused, or refused as the page's failure. */
enum class PageNavigation { FOLLOW, REFUSE, FAIL }

/**
 * Stage A, Task 6: the score page host's own rules, which its Android host (ScoreOverlayHost) follows on the main
 * thread. Not thread-safe.
 *
 * - **The Seazn host.** A [load] is made only for https on the build's own Seazn host ([Hosts.onSeazn] for the
 *   environment the load names; Task 7, carry 4: a second check beside the policy's pin). The page never leaves that host (spec
 *   §6.2.9; fix round 1): a redirect off it is [PageNavigation.FAIL], and a main frame that [started] off it, by a way
 *   `shouldOverrideUrlLoading` never sees (a form post, a reload, history), is refused too. The host's own blank page
 *   always starts. A same-host post or reload is accepted: it stays on Seazn.
 * - **Navigation.** Only a main-frame server redirect of the current load, on the host, before that load first
 *   finishes, is followed: the page may sit behind one. Anything else, ever, is refused.
 * - **Generations.** A WebView callback names no load, so each [load] is a new generation, and the page's events
 *   count for it only once its own main frame has [started]: a late [finished] or title of the previous load,
 *   landing after the new one was asked for, is ignored ([hears]).
 * - [shows]: a page was asked for and loaded on a display ([load], then [loaded]), and not since cleared, refused or
 *   released. The viewfinder routes through the processor only while it holds (controller's ruling 3).
 * - [failed]: a load's failure is said once (true), however many errors it has; a new load may fail again.
 * - [release] is for good: nothing loads, shows, follows or fails after it.
 */
class OverlayPageRules {
  private var released = false
  private var asked = false
  private var onDisplay = false
  private var redirectable = false
  private var failSaid = false

  /** The environment whose Seazn host the asked page is on; null when nothing is asked. */
  private var env: Environment? = null
  private var generation = 0
  private var startedGeneration = -1

  val shows: Boolean
    get() = asked && onDisplay

  /** The current load has started, so what the page says (its title) is its own. */
  val hears: Boolean
    get() = shows && startedGeneration == generation

  fun load(url: String, build: Environment): PageLoad {
    if (released) return PageLoad.RELEASED
    if (!Hosts.onSeazn(url, build)) return PageLoad.OFF_SEAZN
    env = build
    asked = true
    onDisplay = false
    redirectable = true
    failSaid = false
    generation++
    return PageLoad.GO
  }

  /** The asked page went to the web view, on a display. */
  fun loaded() {
    onDisplay = true
  }

  /** A main frame started at [url]: false refuses it (the host stops it and blanks the page). */
  fun started(url: String): Boolean {
    if (url == BLANK) return true
    val on = env ?: return false
    if (!Hosts.onSeazn(url, on)) return false
    startedGeneration = generation
    return true
  }

  /** A main frame finished: the current load's, once it started, ends its redirects. An older one's is ignored. */
  fun finished() {
    if (startedGeneration == generation) redirectable = false
  }

  fun navigate(mainFrame: Boolean, redirect: Boolean, url: String): PageNavigation {
    if (!mainFrame || !redirect) return PageNavigation.REFUSE
    val on = env ?: return PageNavigation.REFUSE
    if (!Hosts.onSeazn(url, on)) return PageNavigation.FAIL
    return if (redirectable) PageNavigation.FOLLOW else PageNavigation.REFUSE
  }

  /** The display could not be made: no page. */
  fun refused() = clear()

  fun clear() {
    asked = false
    onDisplay = false
    redirectable = false
    env = null
  }

  fun release() {
    released = true
    clear()
  }

  fun failed(): Boolean {
    if (!asked || failSaid) return false
    failSaid = true
    return true
  }

  private companion object {
    const val BLANK = "about:blank"
  }
}
