package com.seazn.capture.engine.core

/**
 * The camera always previews through our processor (RootEncoder copy, item 1; owner, 2026-12-02), with or without a
 * page: the camera only ever feeds the processor's inputs, as RootEncoder's camera only ever feeds GL, so on air Home or
 * a lock keeps the camera session whether a page is held or not ([HiddenViewfinder]; N59's open half). This supersedes
 * Task 7 fix round 1's route, which was keyed on a page held and left a phone with no page on the camera's own preview.
 * The processor draws the camera alone on a viewfinder the targets leave out, so the §7 rules are the targets', as
 * before: nothing on the preview until a page says ready. The camera previews straight into the view's surface only as
 * the fallback [ViewfinderRestart.afterHide] and the camera wrapper (SixteenNineCamera) name: no processor of ours, or
 * its input not had in time.
 *
 * The route is handed to the glue only at a broadcast's end ([com.seazn.capture.engine.adapter.OverlayDriver]), always
 * routed: a preview held off on air catches up then, and a kept preview's owed stop and reset are paid ([KeptPreview]).
 */
const val VIEWFINDER_ROUTED = true

/**
 * Fix round 1, finding 1: the processor's one viewfinder surface and who showed it. Each [show] gets a token, the
 * show's generation; a [hide] lets the surface go only with the current token, so an old camera wrapper's late hide,
 * run after a switch on PreviewView's other coroutine, never takes the new wrapper's show of the same surface. GL
 * thread only.
 */
class ViewfinderSlot<S : Any> {
  /** The show's [token], a different surface to let go first ([release]), and whether the surface is new ([register]). */
  data class Shown<S : Any>(val token: Long, val release: S?, val register: Boolean)

  private var held: S? = null
  private var generation = 0L

  val surface: S?
    get() = held

  fun show(surface: S): Shown<S> {
    val old = held
    held = surface
    generation++
    return Shown(generation, release = old.takeIf { it != surface }, register = old != surface)
  }

  /** The surface to let go when [token] is the current show's; null for a stale or repeated hide. */
  fun hide(token: Long): S? {
    if (token != generation) return null
    return clear()
  }

  /** At release: the surface held, if any, let go. */
  fun clear(): S? {
    val old = held
    held = null
    return old
  }
}

/** What the processor is told: let [hide] go (first), then draw on [show]. Null is nothing to do. */
data class Shift<S : Any>(val hide: S?, val show: S?)

/**
 * Task 5b: the viewfinder surface the camera's preview was given, and whether the processor draws on it now, as
 * StreamPack's PreviewView sets, starts, stops and resets the preview. A surface is shown between a set or a start and a
 * stop or a reset; a reset forgets it. Not thread-safe: one camera wrapper's preview calls, made in turn.
 */
class ViewfinderSurfaces<S : Any> {
  private var given: S? = null
  private var shown = false

  fun set(surface: S): Shift<S> {
    if (shown && given == surface) return Shift(null, null)
    val hide = given.takeIf { shown }
    given = surface
    shown = true
    return Shift(hide, surface)
  }

  fun start(): Shift<S> {
    val surface = given
    if (shown || surface == null) return Shift(null, null)
    shown = true
    return Shift(null, surface)
  }

  fun stop(): Shift<S> {
    val hide = given.takeIf { shown }
    shown = false
    return Shift(hide, null)
  }

  fun reset(): Shift<S> = stop().also { given = null }
}

/**
 * One viewfinder's failed draws, on the GL thread. A failure skips the next [RETRY_FRAMES] frames, so a surface that
 * cannot be drawn costs one try a second at 30 fps; [failed] is true for the first failure of a run, the one to say. A
 * draw ([drawn]) ends the run.
 */
class ViewfinderRetry {
  private var skips = 0
  private var failing = false

  /** True when this frame is skipped. */
  fun skip(): Boolean {
    if (skips == 0) return false
    skips--
    return true
  }

  fun drawn() {
    failing = false
  }

  fun failed(): Boolean {
    skips = RETRY_FRAMES
    val first = !failing
    failing = true
    return first
  }

  companion object {
    const val RETRY_FRAMES = 30
  }
}

/** How the camera previews: straight into the view's surface, or into the processor's input, drawn on the view. */
enum class PreviewPath {
  DIRECT,
  ROUTED,
}

/**
 * Task 7, carries 5 and 7: the route is read only when the preview is set, so a preview set on a fallback (the camera's
 * own, [afterHide]) is set again, routed, at the next hand-over ([VIEWFINDER_ROUTED]: a broadcast's end). Pure; the
 * camera wrapper (SixteenNineCamera) runs the steps, one caller at a time.
 */
object ViewfinderRestart {
  enum class Step {
    STOP,
    SET,
    START,
  }

  /**
   * The steps when the route [routes] differs from the one the preview was set by ([routed]): none when it did not move
   * or no view surface was [given]. A started preview stops first, so the camera writes neither surface while the
   * route changes, and starts again after the set. Fix round 2: none [onAir], read when the reroute runs: one queued
   * before Arming may run after it, and a set then would gap the viewers' video; the broadcast's end hands the route
   * over again.
   */
  fun steps(given: Boolean, started: Boolean, routed: Boolean, routes: Boolean, onAir: Boolean): List<Step> =
    when {
      onAir || !given || routed == routes -> emptyList()
      started -> listOf(Step.STOP, Step.SET, Step.START)
      else -> listOf(Step.SET)
    }

  /**
   * Routed to direct is a two-producer edge: the processor draws on the view's surface until its GL thread lets it go,
   * and Camera2 cannot connect to a surface another producer holds. So the camera writes the view's surface only once
   * the processor confirmed it [letGo]; otherwise it stays routed when the processor's input can be had (the GL
   * thread's queue runs the hide before the next show), and goes direct only when it cannot, as before Stage A.
   */
  fun afterHide(letGo: Boolean, routedInput: Boolean): PreviewPath = if (!letGo && routedInput) PreviewPath.ROUTED else PreviewPath.DIRECT
}

/**
 * Device finding on PR #81: on air, Home or a lock turns the window invisible and StreamPack 3.2.1's PreviewView stops
 * and resets the preview (`PreviewView.stopPreview`); the camera's reset removes its preview output, which recreates
 * the camera session (`CameraController.removeOutput` -> `restartSessionUnsafe`), the encoder's surface with it, and
 * the return's set adds it back and recreates it again. On the device: a stall of about 20 s with growing lag, then a
 * reconnect, and once a refused recreate. Routed, the camera's preview output is the processor's own input, which
 * outlives the window, so the camera keeps it ([keepsCamera]): the stop and reset only hide the viewfinder, and the
 * return's set finds the same output already added (`addOutput`'s early return), so the session is never recreated.
 *
 * Only while [routed]: direct, the output is the window's own surface, which goes with it. Only while a broadcast is
 * [held], Arming to its end, as [ViewfinderRestart.steps] reads it: off air everything is as before. Only for the
 * camera the streamer has now ([current]): PreviewView stops and resets the previous camera at a switch or the slate,
 * and that one must let the processor's input go before the new camera takes it.
 */
object HiddenViewfinder {
  fun keepsCamera(routed: Boolean, held: Boolean, current: Boolean): Boolean = routed && held && current
}

/**
 * The camera's stop and reset that a kept preview skipped ([HiddenViewfinder.keepsCamera]) are owed until the camera's
 * preview output is taken back ([shown]: a set or a start), a reset reaches the camera, or the broadcast ends
 * ([settle]), which runs them exactly once. So StreamPack's release, at the capture's close after the end, finds no
 * preview output of ours, as before the rule, and nothing of the old processor's reaches the next pairing's camera. Not
 * thread-safe: one camera wrapper's preview calls, made in turn. A new process owes nothing: its camera is new.
 */
class KeptPreview {
  private var owed = false

  /** A stop: true when it goes to the camera now; kept, it is owed. A stop that goes leaves a kept reset owed. */
  fun stop(keeps: Boolean): Boolean {
    if (keeps) owed = true
    return !keeps
  }

  /** A reset: true when it goes to the camera now, which pays anything owed; kept, it is owed. */
  fun reset(keeps: Boolean): Boolean {
    owed = keeps
    return !keeps
  }

  /** The camera's preview output is in use again: nothing owed. */
  fun shown() {
    owed = false
  }

  /** At the broadcast's end hand-over: true, once, when a kept stop and reset are owed and no broadcast is [held]. */
  fun settle(held: Boolean): Boolean {
    if (held || !owed) return false
    owed = false
    return true
  }

  /**
   * The payment [settle] allowed threw (the device's endConfigure refusal): the camera may still hold the output, so it
   * stays owed, and the next hand-over or reset pays it.
   */
  fun failed() {
    owed = true
  }
}
