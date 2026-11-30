/*
 * Copyright 2022 The Android Open Source Project
 * Copyright 2024 Thibault B.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Changed by Seazn: draws one overlay quad into the outputs `targets()` names. Adapted from StreamPack 3.2.1's
// DefaultSurfaceProcessorFactory (in DefaultSurfaceProcessor.kt): it makes an OverlayProcessor with the overlay's
// source and targets, and names StreamPack's internal GL thread name itself.
package com.seazn.capture.engine.overlay

import android.content.Context
import android.graphics.SurfaceTexture
import com.seazn.capture.engine.core.OverlayOutput
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.ViewfinderRoute
import io.github.thibaultbee.streampack.core.elements.processing.video.ISurfaceProcessor
import io.github.thibaultbee.streampack.core.elements.processing.video.ISurfaceProcessorInternal
import io.github.thibaultbee.streampack.core.elements.utils.av.video.DynamicRangeProfile
import io.github.thibaultbee.streampack.core.pipelines.IVideoDispatcherProvider
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi

/**
 * Where the overlay's picture comes from (ScoreOverlayHost, Task 6). The processor makes the texture and hands it over;
 * the source draws into it (a `Surface` over it) whenever its picture changes.
 *
 * - [attach]: on the processor's GL thread, at its start. A later attach, from a newer processor, replaces the texture.
 * - [detach]: on the processor's GL thread, at its release, naming the texture it attached. A source ignores a texture
 *   it no longer holds, so an older processor's late release never takes the newer one's texture away (every streamer
 *   makes two processors, and their releases run on their own GL threads). After it the texture is released: the
 *   source stops drawing into it.
 *
 * Neither may block the GL thread: the camera's frames are drawn on it.
 */
interface OverlaySurfaceSource {
  fun attach(texture: SurfaceTexture)

  fun detach(texture: SurfaceTexture)
}

/** A source that never draws: the camera alone, until the pairing's host is wired (Tasks 6 and 7). */
internal object NoOverlaySource : OverlaySurfaceSource {
  override fun attach(texture: SurfaceTexture) = Unit

  override fun detach(texture: SurfaceTexture) = Unit
}

/**
 * Our copy of StreamPack's `DefaultSurfaceProcessorFactory`: each processor it makes draws [source]'s picture into
 * the outputs [targets] names, read once a camera frame on the GL thread (it must not block). A source that never
 * draws, or [OverlayTargets.NONE], is the camera alone.
 */
@OptIn(InternalStreamPackApi::class)
class OverlayProcessorFactory(private val source: OverlaySurfaceSource, private val targets: () -> OverlayTargets) :
  ISurfaceProcessor.Factory {
  override fun create(
    context: Context,
    dynamicRangeProfile: DynamicRangeProfile,
    dispatcherProvider: IVideoDispatcherProvider,
  ): ISurfaceProcessorInternal =
    OverlayProcessor(
      dynamicRangeProfile,
      dispatcherProvider.createVideoHandlerExecutor(THREAD_NAME_GL),
      source,
      targets,
      ::routesViewfinder,
    )

  /**
   * Fix round 1, ruling 2: whether the camera previews through the processor, asked at each preview set. Only with a
   * page attached (any source but [NoOverlaySource]) that may draw on the preview; otherwise the viewfinder is the
   * camera's straight into the view, as before Stage A. Until Task 7 wires a host it is always false.
   */
  fun routesViewfinder(): Boolean =
    ViewfinderRoute.routes(page = source !== NoOverlaySource, mayDrawOnPreview = targets().drawsOn(OverlayOutput.PREVIEW))

  private companion object {
    /** StreamPack's `DispatcherProvider.THREAD_NAME_GL`, which is internal to it. */
    const val THREAD_NAME_GL = "gl"
  }
}
