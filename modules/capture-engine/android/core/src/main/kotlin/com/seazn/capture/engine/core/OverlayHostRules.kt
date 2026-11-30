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
}

/**
 * Stage A, Task 6: the score page host's own rules, which its Android host (ScoreOverlayHost) follows on the main
 * thread. Not thread-safe.
 *
 * - [shows]: a page was asked for and loaded on a display ([load], then [loaded]), and not since cleared, refused or
 *   released. The viewfinder routes through the processor only while it holds (controller's ruling 3), so with no
 *   page the camera previews straight into the view.
 * - [follows]: the page never navigates away (spec §6.2.9). Only a main-frame server redirect of the current load,
 *   before that load first finishes, is followed: the page may sit behind one. Anything else, ever, is refused.
 * - [failed]: a load's failure is said once (true), however many main-frame errors it has; a new load may fail again.
 * - [release] is for good: nothing loads, shows, follows or fails after it.
 */
class OverlayPageRules {
  private var released = false
  private var asked = false
  private var onDisplay = false
  private var redirectable = false
  private var failSaid = false

  val shows: Boolean
    get() = asked && onDisplay

  /** A load is asked for: false after [release], when the host does nothing. */
  fun load(): Boolean {
    if (released) return false
    asked = true
    onDisplay = false
    redirectable = true
    failSaid = false
    return true
  }

  /** The asked page went to the web view, on a display. */
  fun loaded() {
    onDisplay = true
  }

  /** The current load's main frame finished: from now on no navigation is followed. */
  fun finished() {
    redirectable = false
  }

  /** The display could not be made: no page. */
  fun refused() = clear()

  fun clear() {
    asked = false
    onDisplay = false
    redirectable = false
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

  fun follows(mainFrame: Boolean, redirect: Boolean): Boolean = redirectable && mainFrame && redirect
}
