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
// source and targets, and names StreamPack's internal GL thread name itself. Sponsor airtime: each processor also
// gets the score frames and the proof reader's answer, and (N70) where its repeats are counted.
package com.seazn.capture.engine.overlay

import android.content.Context
import android.graphics.SurfaceTexture
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.ScoreFrames
import com.seazn.capture.engine.core.ScoreLayerPicture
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
 * None may block the GL thread: the camera's frames are drawn on it.
 */
interface OverlaySurfaceSource {
  fun attach(texture: SurfaceTexture)

  fun detach(texture: SurfaceTexture)
}

/**
 * Our copy of StreamPack's `DefaultSurfaceProcessorFactory`: each processor it makes draws [source]'s picture into
 * the outputs [targets] names, read once a camera frame on the GL thread (it must not block). A source that never
 * draws, or [OverlayTargets.NONE], is the camera alone. Sponsor airtime: every processor writes its camera frames'
 * facts to [frames] and captures the score layer alone when they ask, its reader answering through [proofAnswer]
 * (spec §6.4.3). RootEncoder copy, item 3 (N70): each repeat of the last frame a processor draws into a streaming encoder
 * is told to [repeated], so the stall watch counts camera frames alone.
 */
@OptIn(InternalStreamPackApi::class)
class OverlayProcessorFactory(
  private val source: OverlaySurfaceSource,
  private val targets: () -> OverlayTargets,
  private val routed: () -> Boolean,
  private val frames: ScoreFrames,
  private val proofAnswer: (ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) -> Unit,
  private val repeated: () -> Unit,
) :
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
      frames,
      proofAnswer,
      repeated,
    )

  /**
   * Whether the camera previews through the processor, asked at each preview set: the session's route ([routed]; core
   * `VIEWFINDER_ROUTED`): always, page or none, since the RootEncoder copy's item 1 (owner, 2026-12-02), so on air Home
   * or a lock never recreates the camera session (N59). A routed viewfinder the targets leave out is drawn with the
   * camera alone.
   */
  fun routesViewfinder(): Boolean = routed()

  private companion object {
    /** StreamPack's `DispatcherProvider.THREAD_NAME_GL`, which is internal to it. */
    const val THREAD_NAME_GL = "gl"
  }
}
