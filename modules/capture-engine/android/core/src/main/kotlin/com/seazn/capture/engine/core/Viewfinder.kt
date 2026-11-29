package com.seazn.capture.engine.core

/**
 * Task 5b: which of the camera's two targets fed a frame into our surface processor. The camera's preview target feeds
 * the viewfinder; its stream target, started at Go live, feeds the encoder. They are the same two targets the camera
 * had when StreamPack's PreviewView drew the viewfinder, so the camera behaves as before.
 */
enum class CameraTarget {
  PREVIEW,
  STREAM,
}

/** The output a frame from this target is drawn on: the viewfinder for a preview frame, the encoder for a stream one. */
fun CameraTarget.output(): OverlayOutput =
  when (this) {
    CameraTarget.PREVIEW -> OverlayOutput.PREVIEW
    CameraTarget.STREAM -> OverlayOutput.ENCODER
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
