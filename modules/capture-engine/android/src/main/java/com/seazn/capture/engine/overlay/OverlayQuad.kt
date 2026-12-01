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
// Changed by Seazn: draws one overlay quad into the outputs `targets()` names. Adapted from RootEncoder 5dcb864c
// (ViewFilterRender.kt, android_view_fragment.glsl, simple_vertex.glsl): its blend camera*(1-a)+view done as
// fixed-function glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA) straight into the output (no camera sampler, no FBO), an
// external sampler only, the transform applied to standard texture coordinates, and GL state left as found.
package com.seazn.capture.engine.overlay

import android.opengl.GLES11Ext
import android.opengl.GLES20
import io.github.thibaultbee.streampack.core.elements.processing.video.utils.GLUtils
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * Draws a premultiplied-alpha external texture over the whole current output: out = overlay + camera * (1 - overlay.a),
 * which is RootEncoder's android_view_fragment blend. Clear pixels (0,0,0,0) leave the camera untouched.
 *
 * Texture coordinates are GL's standard ones (t = 0 at the bottom of the output) multiplied by [draw]'s `transform`,
 * as `SurfaceTexture.getTransformMatrix` gives it.
 *
 * GL thread only, with the context current. The program is made at first use. It uses texture unit 1 and leaves unit 0
 * active, blend off, its attribute arrays disabled and no texture bound on unit 1; the renderer restores the camera's
 * state after it in any case.
 */
internal class OverlayQuad {
  private var program: Program? = null

  fun draw(textureId: Int, transform: FloatArray) {
    val program = program ?: Program.make().also { program = it }
    val target = GLES11Ext.GL_TEXTURE_EXTERNAL_OES
    GLES20.glUseProgram(program.handle)
    GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, 0) // client-side arrays below
    GLES20.glVertexAttribPointer(program.position, 2, GLES20.GL_FLOAT, false, 0, VERTICES)
    GLES20.glEnableVertexAttribArray(program.position)
    GLES20.glVertexAttribPointer(program.texCoord, 2, GLES20.GL_FLOAT, false, 0, TEX_COORDS)
    GLES20.glEnableVertexAttribArray(program.texCoord)
    GLES20.glUniformMatrix4fv(program.texMatrix, 1, false, transform, 0)
    GLES20.glActiveTexture(GLES20.GL_TEXTURE1)
    GLES20.glBindTexture(target, textureId)
    GLES20.glUniform1i(program.sampler, 1)
    GLES20.glEnable(GLES20.GL_BLEND)
    GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
    try {
      GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
      GLUtils.checkGlErrorOrThrow("overlay glDrawArrays")
    } finally {
      GLES20.glDisable(GLES20.GL_BLEND)
      GLES20.glBindTexture(target, 0)
      GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
      GLES20.glDisableVertexAttribArray(program.position)
      GLES20.glDisableVertexAttribArray(program.texCoord)
    }
  }

  /** Deletes the program it made; no GL call when it made none. */
  fun release() {
    program?.let { GLES20.glDeleteProgram(it.handle) }
    program = null
  }

  private class Program(val handle: Int, val position: Int, val texCoord: Int, val texMatrix: Int, val sampler: Int) {
    companion object {
      fun make(): Program {
        var vertex = 0
        var fragment = 0
        var handle = 0
        try {
          vertex = GLUtils.loadShader(GLES20.GL_VERTEX_SHADER, VERTEX)
          fragment = GLUtils.loadShader(GLES20.GL_FRAGMENT_SHADER, FRAGMENT_EXTERNAL)
          handle = GLES20.glCreateProgram()
          GLUtils.checkGlErrorOrThrow("overlay glCreateProgram")
          GLES20.glAttachShader(handle, vertex)
          GLES20.glAttachShader(handle, fragment)
          GLES20.glLinkProgram(handle)
          val linked = IntArray(1)
          GLES20.glGetProgramiv(handle, GLES20.GL_LINK_STATUS, linked, 0)
          // The info log is the driver's text about our own shaders: it never carries the page or its URL.
          check(linked[0] == GLES20.GL_TRUE) { "overlay link failed" }
          return Program(
            handle,
            location(GLES20.glGetAttribLocation(handle, "aPosition"), "aPosition"),
            location(GLES20.glGetAttribLocation(handle, "aTextureCoord"), "aTextureCoord"),
            location(GLES20.glGetUniformLocation(handle, "uTexMatrix"), "uTexMatrix"),
            location(GLES20.glGetUniformLocation(handle, "uSampler"), "uSampler"),
          )
        } catch (t: Throwable) {
          if (handle != 0) GLES20.glDeleteProgram(handle)
          throw t
        } finally {
          // Flagged for deletion; a linked program keeps them alive.
          if (vertex != 0) GLES20.glDeleteShader(vertex)
          if (fragment != 0) GLES20.glDeleteShader(fragment)
        }
      }

      private fun location(value: Int, name: String): Int {
        check(value >= 0) { "overlay: no $name" }
        return value
      }
    }
  }

  private companion object {
    val VERTICES = floats(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f) // bottom left, bottom right, top left, top right
    val TEX_COORDS = floats(0f, 0f, 1f, 0f, 0f, 1f, 1f, 1f) // the same corners, t = 0 at the bottom

    const val VERTEX =
      """attribute vec4 aPosition;
attribute vec4 aTextureCoord;
uniform mat4 uTexMatrix;
varying vec2 vTextureCoord;
void main() {
  gl_Position = aPosition;
  vTextureCoord = (uTexMatrix * aTextureCoord).xy;
}
"""

    // Premultiplied colour out as is: the blend function does android_view_fragment's mix.
    const val FRAGMENT_EXTERNAL =
      """#extension GL_OES_EGL_image_external : require
precision mediump float;
uniform samplerExternalOES uSampler;
varying vec2 vTextureCoord;
void main() {
  gl_FragColor = texture2D(uSampler, vTextureCoord);
}
"""

    fun floats(vararg values: Float): FloatBuffer =
      ByteBuffer.allocateDirect(values.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
        put(values)
        position(0)
      }
  }
}
