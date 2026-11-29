/*
 * Copyright (C) 2024 pedroSG94.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Changed by Seazn: draws one overlay quad into the outputs `targets()` names. The texture, SurfaceTexture,
// frame-available flag and default buffer size adapted from RootEncoder 5dcb864c (ViewFilterRender.kt, initGlFilter):
// made by the processor at its start on its GL thread, handed to the overlay's source, latched once a camera frame.
package com.seazn.capture.engine.overlay

import android.graphics.SurfaceTexture
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Handler
import io.github.thibaultbee.streampack.core.elements.processing.video.utils.GLUtils
import java.util.concurrent.atomic.AtomicBoolean

/** What the renderer draws over the camera: the overlay's latest picture, as one quad. GL thread only. */
internal fun interface OverlayQuadDraw {
  fun draw()
}

/**
 * The overlay's picture on the processor's GL context: an external texture whose [surfaceTexture] the source draws
 * into. [latch] takes its newest picture, at most once a camera frame and never throttled: the page's own frame rate is
 * the overlay's. [hasPicture] is false until one is latched, so a source that never draws draws nothing. GL thread
 * only, except the frame-available flag the source's buffer sets.
 */
internal class OverlayLayer private constructor(private val textureId: Int, val surfaceTexture: SurfaceTexture) :
  OverlayQuadDraw {
  private val frameAvailable = AtomicBoolean(false)
  private val transform = FloatArray(16)
  private val quad = OverlayQuad()

  var hasPicture = false
    private set

  /** Takes the newest picture if one came since the last latch. Leaves texture unit 0 active, the camera's. */
  fun latch() {
    if (!frameAvailable.getAndSet(false)) return
    // updateTexImage binds the texture on the ACTIVE unit: unit 1, never the camera's unit 0.
    GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
    try {
      surfaceTexture.updateTexImage()
      surfaceTexture.getTransformMatrix(transform)
      hasPicture = true
    } finally {
      GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
    }
  }

  override fun draw() = quad.draw(textureId, transform)

  /** The GL objects go; the context must be current. */
  fun release() {
    surfaceTexture.setOnFrameAvailableListener(null)
    surfaceTexture.release()
    GLES20.glDeleteTextures(1, intArrayOf(textureId), 0)
    quad.release()
  }

  companion object {
    /** The score page's size (spec §5; Task 6's display): a source that sizes its own buffers overrides it. */
    const val PAGE_WIDTH = 1280
    const val PAGE_HEIGHT = 720

    /** On the GL thread, its context current; [handler] is that thread's, for the frame-available flag. */
    fun create(handler: Handler): OverlayLayer {
      val ids = IntArray(1)
      GLES20.glGenTextures(1, ids, 0)
      GLUtils.checkGlErrorOrThrow("overlay glGenTextures")
      val texture = ids[0]
      try {
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texture)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, 0)
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLUtils.checkGlErrorOrThrow("overlay texture")
        val st = SurfaceTexture(texture)
        st.setDefaultBufferSize(PAGE_WIDTH, PAGE_HEIGHT)
        val layer = OverlayLayer(texture, st)
        st.setOnFrameAvailableListener({ layer.frameAvailable.set(true) }, handler)
        return layer
      } catch (t: Throwable) {
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glDeleteTextures(1, intArrayOf(texture), 0)
        throw t
      }
    }
  }
}
