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
// Changed by Seazn: draws one overlay quad into the outputs `targets()` names. StreamPack 3.2.1's
// DefaultSurfaceProcessor.kt, renamed OverlayProcessor: at its start it makes the overlay's texture and hands it to
// the source, each camera frame it latches the overlay's newest picture and reads `targets()` once, every StreamPack
// output (an encoder's surface) gets the quad when `targets()` names the encoder, a quad's throw drops only the
// quad and is said once a run, and at its release the source is detached; the factory moved out. It also has an
// output of its own, the viewfinder, fed by an input of its own, the camera's preview target, when the factory routes
// the viewfinder through it: each preview frame is drawn there alone, never into the encoder. Sponsor airtime: each
// camera frame tells the score frames whether the overlay had a picture and went into a streaming encoder, and a
// capture they hand back is read from the overlay's texture alone by the proof reader, made at the overlay's start and
// released at its stop. N64: its draws into the encoder pass a gate the capture shuts before a stop flushes the encoder
// (EncoderGate), and a new encoder surface opens it; the viewfinder and the proof reader never read it. RootEncoder copy,
// item 3 (N70): when the camera goes quiet the last frame is drawn into the encoder again (FrameRepeats), on this GL
// thread's handler, through the same gate, never on the viewfinder, and each repeat drawn is counted for the stall watch.
package com.seazn.capture.engine.overlay

import android.graphics.Bitmap
import android.graphics.SurfaceTexture
import android.os.SystemClock
import android.util.Size
import android.view.Surface
import androidx.annotation.IntRange
import androidx.concurrent.futures.CallbackToFutureAdapter
import com.google.common.util.concurrent.ListenableFuture
import com.seazn.capture.engine.core.EncoderGate
import com.seazn.capture.engine.core.FrameRepeats
import com.seazn.capture.engine.core.GateConfirm
import com.seazn.capture.engine.core.OverlayOutput
import com.seazn.capture.engine.core.OverlayTargets
import com.seazn.capture.engine.core.QuadFaults
import com.seazn.capture.engine.core.ScoreFrames
import com.seazn.capture.engine.core.ScoreLayerPicture
import com.seazn.capture.engine.core.ViewfinderRetry
import com.seazn.capture.engine.core.ViewfinderSlot
import io.github.thibaultbee.streampack.core.elements.interfaces.ISnapshotable
import io.github.thibaultbee.streampack.core.elements.processing.video.ISurfaceProcessorInternal
import io.github.thibaultbee.streampack.core.elements.processing.video.outputs.ISurfaceOutput
import io.github.thibaultbee.streampack.core.elements.processing.video.outputs.SurfaceOutput
import io.github.thibaultbee.streampack.core.elements.processing.video.utils.GLUtils
import io.github.thibaultbee.streampack.core.elements.processing.video.utils.extensions.preRotate
import io.github.thibaultbee.streampack.core.elements.processing.video.utils.extensions.preVerticalFlip
import io.github.thibaultbee.streampack.core.elements.utils.av.video.DynamicRangeProfile
import io.github.thibaultbee.streampack.core.elements.utils.extensions.rotate
import io.github.thibaultbee.streampack.core.elements.utils.time.TimeUtils
import io.github.thibaultbee.streampack.core.elements.utils.time.Timebase
import io.github.thibaultbee.streampack.core.elements.utils.time.VideoTimebaseConverter
import io.github.thibaultbee.streampack.core.logger.Logger
import io.github.thibaultbee.streampack.core.pipelines.utils.HandlerThreadExecutor
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.suspendCancellableCoroutine

@OptIn(InternalStreamPackApi::class)
internal class OverlayProcessor(
    private val dynamicRangeProfile: DynamicRangeProfile,
    private val glThread: HandlerThreadExecutor,
    private val source: OverlaySurfaceSource,
    private val targets: () -> OverlayTargets,
    private val routes: () -> Boolean,
    // Changed by Seazn (sponsor airtime): the frame facts this processor writes, and where a proof reader's answer goes.
    private val frames: ScoreFrames,
    private val proofAnswer: (ticket: Long, picture: ScoreLayerPicture?, inVideo: Boolean, glMs: Long?) -> Unit,
    // Changed by Seazn (N70): told of each repeat drawn into a streaming encoder (the frame tally's).
    private val repeated: () -> Unit,
) : ISurfaceProcessorInternal, SurfaceTexture.OnFrameAvailableListener, ISnapshotable, ViewfinderOutput, EncoderGated {
    override var isMuted: Boolean = false

    // Changed by Seazn (N64): shut by the capture before a stop flushes the encoder, opened by the next encoder surface.
    private val encoderGate = EncoderGate()

    private val renderer = OverlayRenderer(::onQuadFault) // Changed by Seazn: tells this processor of a quad's throw

    // Changed by Seazn (GL thread only): the overlay's texture, null until made or once released, and the run's throws.
    private var layer: OverlayLayer? = null
    private val faults = QuadFaults()

    // Changed by Seazn (sponsor airtime; GL thread only): the score layer's reader, null until made, or when it failed.
    private var proofReader: OverlayProofReader? = null

    // Changed by Seazn (GL thread only): the viewfinder, an output of our own beside StreamPack's, and the camera's
    // preview target that feeds it, an input of our own beside StreamPack's (see [previewInput]). StreamPack never sees
    // either: its removeAllOutputSurfaces (each source or config change) and its input removal leave them.
    private var streamInputSize: Size? = null
    private var previewInput: SurfaceInput? = null
    private val viewfinder = ViewfinderSlot<Surface>()
    // The encoder output whose transform the viewfinder takes, kept across a gap in StreamPack's outputs (a stop
    // resets the encoder, removing its surface until the next is made); used for its arithmetic only, never drawn to.
    private var lastEncoder: SurfaceOutput? = null
    private val previewTextureMatrix = FloatArray(16)
    private val viewfinderMatrix = FloatArray(16)
    private val viewfinderRetry = ViewfinderRetry()

    private val glHandler = glThread.handler

    // Changed by Seazn (N70; GL thread only): the last frame's repeats, their tick on this thread's handler, and whether
    // it is posted; a repeat's throw is said once until a repeat draws.
    private val repeats = FrameRepeats()
    private val repeatTick = Runnable { onRepeatTick() }
    private var repeatPosted = false
    private var repeatFaultSaid = false

    private val isReleaseRequested = AtomicBoolean(false)
    private var isReleased = false

    private val textureMatrix = FloatArray(16)
    private val surfaceOutputMatrix = FloatArray(16)

    private val surfaceOutputs: MutableList<ISurfaceOutput> = mutableListOf()
    private val surfaceInputs: MutableList<SurfaceInput> = mutableListOf()
    private val surfaceInputsToTimeConverterMap: MutableMap<SurfaceTexture, VideoTimebaseConverter> =
        hashMapOf()

    private val pendingSnapshots = mutableListOf<PendingSnapshot>()

    init {
        Logger.d(TAG, "Setting dynamic range profile to $dynamicRangeProfile")

        val future = submitSafely {
            renderer.init(dynamicRangeProfile)
        }
        try {
            future.get()
        } catch (e: Exception) {
            release()
            Logger.e(TAG, "Error while initializing renderer", e)
            throw e
        }
        executeSafely { startOverlay() } // Changed by Seazn: before any input, so before any camera frame
    }

    override fun createInputSurface(surfaceSize: Size, timebase: Timebase): Surface {
        if (isReleaseRequested.get()) {
            throw IllegalStateException("SurfaceProcessor is released")
        }

        val future = submitSafely {
            if (isReleaseRequested.get()) {
                throw IllegalStateException("SurfaceProcessor is released")
            }

            val surfaceTexture = SurfaceTexture(renderer.textureName)
            surfaceTexture.setDefaultBufferSize(surfaceSize.width, surfaceSize.height)
            surfaceTexture.setOnFrameAvailableListener(this, glHandler)
            if (dynamicRangeProfile.isHdr) {
                renderer.setInputFormat(GLUtils.InputFormat.YUV)
            }

            surfaceInputsToTimeConverterMap[surfaceTexture] = VideoTimebaseConverter(
                timebase,
                TimeUtils.systemTimeProvider
            )
            streamInputSize = surfaceSize // Changed by Seazn: the camera's preview target is made the same size
            // Changed by Seazn (N66, review I1): tracked here, on the GL thread, so an input made after the caller gave up
            // waiting is still released with the processor.
            SurfaceInput(Surface(surfaceTexture), surfaceTexture).also { surfaceInputs.add(it) }
        }

        // Changed by Seazn (N66, review I1, fix round 2 N1): StreamPack calls this on its default dispatcher, the
        // streamer's looper, where both codecs' events arrive, and on every build: a backstop of its own, longer than any
        // GL wait a saturated phone showed (433 ms at a lock), so a slow GL thread still builds and a stuck one fails the
        // call, never holds the looper. When it fires it is said, as a `vendor-log` line (StreamPack's Logger, ours).
        return try {
            future.get(INPUT_BACKSTOP_MS, TimeUnit.MILLISECONDS).surface
        } catch (e: TimeoutException) {
            Logger.e(TAG, "Input surface not made within $INPUT_BACKSTOP_MS ms", e)
            throw e
        }
    }

    override fun removeInputSurface(surface: Surface) {
        if (isReleaseRequested.get()) {
            Logger.w(TAG, "SurfaceProcessor is released")
            return
        }
        executeSafely {
            val surfaceInput = surfaceInputs.find { it.surface == surface }
            if (surfaceInput != null) {
                val surfaceTexture = surfaceInput.surfaceTexture
                surfaceTexture.setOnFrameAvailableListener(null, glHandler)
                surfaceTexture.release()
                surface.release()

                surfaceInputsToTimeConverterMap.remove(surfaceTexture)
                surfaceInputs.remove(surfaceInput)
                repeats.forget() // Changed by Seazn (N70): a source swap (the slate) repeats nothing of the old one

                checkReadyToRelease()
            } else {
                Logger.w(TAG, "Surface not found")
            }
        }
    }

    override fun setTimebase(surface: Surface, timebase: Timebase) {
        executeSafely {
            val surfaceInput = surfaceInputs.find { it.surface == surface }
            if (surfaceInput != null) {
                surfaceInputsToTimeConverterMap[surfaceInput.surfaceTexture] =
                    VideoTimebaseConverter(
                        timebase,
                        TimeUtils.systemTimeProvider
                    )
            } else {
                Logger.w(TAG, "Surface not found")
            }
        }
    }

    override fun addOutputSurface(surfaceOutput: ISurfaceOutput) {
        if (isReleaseRequested.get()) {
            throw IllegalStateException("SurfaceProcessor is released")
        }

        executeSafely {
            if (isReleaseRequested.get()) {
                throw IllegalStateException("SurfaceProcessor is released")
            }
            if (!surfaceOutputs.map { it.targetSurface }.contains(surfaceOutput.targetSurface)) {
                renderer.registerOutputSurface(surfaceOutput.targetSurface)
                surfaceOutputs.add(surfaceOutput)
                // Changed by Seazn (N64): StreamPack adds only encoder surfaces; one the gate never had is the encoder
                // after a reset (review minor 3: a re-add of the same surface opens nothing).
                encoderGate.added(surfaceOutput.targetSurface)
                repeats.forget() // Changed by Seazn (N70): a new encoder gets no repeat of the old one's frame
            } else {
                Logger.w(TAG, "Surface already added")
            }
        }
    }

    private fun removeOutputSurfaceInternal(surfaceOutput: ISurfaceOutput) {
        if (surfaceOutputs.contains(surfaceOutput)) {
            renderer.unregisterOutputSurface(surfaceOutput.targetSurface)
            surfaceOutputs.remove(surfaceOutput)
        } else {
            Logger.w(TAG, "Surface not found")
        }
    }

    override fun removeOutputSurface(surfaceOutput: ISurfaceOutput) {
        if (isReleaseRequested.get()) {
            Logger.w(TAG, "SurfaceProcessor is released")
            return
        }

        executeSafely {
            if (isReleaseRequested.get()) {
                Logger.w(TAG, "SurfaceProcessor is released")
                return@executeSafely
            }
            removeOutputSurfaceInternal(surfaceOutput)
        }
    }

    override fun removeOutputSurface(surface: Surface) {
        if (isReleaseRequested.get()) {
            Logger.w(TAG, "SurfaceProcessor is released")
            return
        }

        executeSafely {
            if (isReleaseRequested.get()) {
                Logger.w(TAG, "SurfaceProcessor is released")
                return@executeSafely
            }
            val surfaceOutput =
                surfaceOutputs.firstOrNull { it.targetSurface == surface }
            if (surfaceOutput != null) {
                removeOutputSurfaceInternal(surfaceOutput)
            } else {
                Logger.w(TAG, "Surface not found")
            }
        }
    }

    private fun removeAllOutputSurfacesInternal() {
        surfaceOutputs.forEach { surfaceOutput ->
            renderer.unregisterOutputSurface(surfaceOutput.targetSurface)
        }
        surfaceOutputs.clear()
    }

    override fun removeAllOutputSurfaces() {
        if (isReleaseRequested.get()) {
            Logger.w(TAG, "SurfaceProcessor is released")
            return
        }

        executeSafely {
            if (isReleaseRequested.get()) {
                Logger.w(TAG, "SurfaceProcessor is released")
                return@executeSafely
            }
            removeAllOutputSurfacesInternal()
        }
    }

    override fun release() {
        if (isReleaseRequested.getAndSet(true)) {
            return
        }
        executeSafely(block = {
            if (!isReleased) {
                isReleased = true

                checkReadyToRelease()
            }
        })
    }

    private fun checkReadyToRelease() {
        if (isReleased && surfaceInputs.isEmpty()) {
            // Once release is called, we can stop sending frame to output surfaces.
            removeAllOutputSurfacesInternal()

            // Changed by Seazn: the viewfinder and the camera's preview target go too, then the overlay, all before
            // the renderer, while its context is current.
            viewfinder.clear()?.let { renderer.unregisterOutputSurface(it) }
            releasePreviewInput()
            stopRepeats()
            lastEncoder = null
            stopOverlay()

            renderer.release()
            glThread.quit()
        }
    }

    /**
     * Takes a snapshot of the current video frame.
     *
     * The snapshot is returned as a [Bitmap].
     *
     * @param rotationDegrees The rotation to apply to the snapshot, in degrees. 0 means no rotation.
     * @return The snapshot as a [Bitmap].
     */
    override suspend fun takeSnapshot(rotationDegrees: Int): Bitmap {
        // Changed by Seazn (N66, review I1): StreamPack calls this on its default dispatcher, now the streamer's looper,
        // where both codecs' events arrive. It suspends until the GL thread completes the snapshot, never blocking that
        // thread in `get()` (StreamPack's waits for the next camera frame there); a cancelled photo cancels the wait.
        val future = snapshot(rotationDegrees)
        return suspendCancellableCoroutine { continuation ->
            continuation.invokeOnCancellation { future.cancel(false) }
            future.addListener({
                val done = try {
                    Result.success(future.get()) // done: the listener runs once the future has completed
                } catch (e: Exception) {
                    Result.failure(e)
                }
                if (continuation.isActive) continuation.resumeWith(done)
            }, DIRECT)
        }
    }

    private fun snapshot(
        @IntRange(from = 0, to = 359) rotationDegrees: Int
    ): ListenableFuture<Bitmap> {
        if (isReleaseRequested.get()) {
            throw IllegalStateException("SurfaceProcessor is released")
        }
        if (isMuted) {
            throw IllegalStateException("Snapshot is not available when video is muted")
        }
        return CallbackToFutureAdapter.getFuture { completer ->
            executeSafely {
                pendingSnapshots.add(PendingSnapshot(rotationDegrees, completer))
            }
        }
    }

    // Executed on GL thread
    override fun onFrameAvailable(surfaceTexture: SurfaceTexture) {
        if (isReleaseRequested.get()) {
            return
        }
        val timeConverter = surfaceInputsToTimeConverterMap[surfaceTexture] ?: return

        surfaceTexture.updateTexImage()
        surfaceTexture.getTransformMatrix(textureMatrix)

        // Changed by Seazn: the overlay's picture, latched and its targets read once for this camera frame.
        val quad = latchedOverlay()
        val frameTargets = if (quad == null) OverlayTargets.NONE else readTargets()

        // Changed by Seazn (N70): the camera arms the repeats, and a frame stamped at or before a repeat already drawn
        // is not drawn into the encoder, whose timestamps only move forward.
        val ptsNs = timeConverter.convertToUptimeNs(surfaceTexture.timestamp)
        val fresh = repeats.camera(SystemClock.uptimeMillis(), ptsNs)
        postRepeat(FrameRepeats.QUIET_MS)

        surfaceOutputs.filterIsInstance<SurfaceOutput>().forEach {
            if (!fresh) return@forEach
            try {
                it.updateTransformMatrix(surfaceOutputMatrix, textureMatrix)
                // Changed by Seazn (N64): never into an encoder surface a stop is flushing.
                if (encoderGate.drawsEncoder(it.isStreaming())) {
                    renderer.render(
                        ptsNs,
                        surfaceOutputMatrix,
                        it.targetSurface,
                        isMuted,
                        // Changed by Seazn: every output StreamPack gives this processor is an encoder's surface, fed by
                        // the camera's stream target; the viewfinder is ours, fed by its preview target (onPreviewFrame).
                        quad.takeIf { frameTargets.drawsOn(OverlayOutput.ENCODER) }
                    )
                }
            } catch (t: Throwable) {
                Logger.e(TAG, "Error while rendering frame", t)
            }
        }

        // Changed by Seazn (sponsor airtime): this frame's facts, and the capture asked for, after the encoder's frames. N70,
        // review 1 m6: a frame not drawn into the encoder (not fresh) is no airtime.
        proofFrame(quad, fresh && quad != null && !isMuted && frameTargets.drawsOn(OverlayOutput.ENCODER) && encoderGate.drawsEncoder(isStreaming()))

        // Surface, size and transform matrix for JPEG Surface if exists
        if (pendingSnapshots.isNotEmpty()) {
            try {
                val bitmapSurface =
                    surfaceOutputs.maxByOrNull { it.targetResolution.width * it.targetResolution.height }
                        ?: throw IllegalStateException(
                            "No output surface available for snapshot"
                        )

                // Execute all pending snapshots.
                takeSnapshot(bitmapSurface.targetResolution, surfaceOutputMatrix.clone())
            } catch (e: RuntimeException) {
                // Propagates error back to the app if failed to take snapshot.
                failAllPendingSnapshots(e)
            }
        }
    }

    /**
     * Takes a snapshot of the current frame and draws it to given JPEG surface.
     *
     * @param snapshotSize The size of the snapshot.
     * @param snapshotTransform The GL transform matrix to apply to the snapshot.
     */
    private fun takeSnapshot(snapshotSize: Size, snapshotTransform: FloatArray) {
        if (pendingSnapshots.isEmpty()) {
            // No pending snapshot requests, do nothing.
            return
        }

        // Write to Bitmap, once for each snapshot request.
        try {
            for (pendingSnapshot in pendingSnapshots) {
                try {
                    // Take a snapshot of the current frame.
                    val bitmap =
                        getBitmap(snapshotSize, snapshotTransform, pendingSnapshot.rotationDegrees)

                    // Complete the snapshot request.
                    pendingSnapshot.completer.set(bitmap)
                } catch (t: Throwable) {
                    // Propagate error back to the app if failed to take snapshot.
                    pendingSnapshot.completer.setException(t)
                }
            }
        } finally {
            pendingSnapshots.clear()
        }
    }

    private fun failAllPendingSnapshots(throwable: Throwable) {
        for (pendingSnapshot in pendingSnapshots) {
            pendingSnapshot.completer.setException(throwable)
        }
    }

    private fun getBitmap(
        size: Size,
        textureTransform: FloatArray,
        rotationDegrees: Int
    ): Bitmap {
        val snapshotTransform = textureTransform.clone()

        // Rotate the output if requested.
        snapshotTransform.preRotate(rotationDegrees.toFloat(), 0.5f, 0.5f)

        // Flip the snapshot. This is for reverting the GL transform added in SurfaceOutputImpl.
        snapshotTransform.preVerticalFlip(0.5f)

        // Update the size based on the rotation degrees.
        val rotatedSize = size.rotate(rotationDegrees)

        // Take a snapshot Bitmap and compress it to JPEG.
        return renderer.snapshot(rotatedSize, snapshotTransform)
    }

    private fun executeSafely(
        block: () -> Unit,
    ) {
        executeSafely(block, {}, {})
    }

    private fun <T> executeSafely(
        block: () -> T, onSuccess: ((T) -> Unit), onError: ((Throwable) -> Unit)
    ) {
        try {
            glHandler.post {
                if (isReleased) {
                    Logger.w(TAG, "SurfaceProcessor is released, block will not be executed")
                    onError(IllegalStateException("SurfaceProcessor is released"))
                } else {
                    try {
                        onSuccess(block())
                    } catch (t: Throwable) {
                        onError(t)
                    }
                }
            }
        } catch (t: Throwable) {
            Logger.e(TAG, "Error while executing block", t)
            onError(t)
        }
    }

    private fun <T : Any> submitSafely(block: () -> T): ListenableFuture<T> {
        return CallbackToFutureAdapter.getFuture {
            executeSafely(block, { result -> it.set(result) }, { t -> it.setException(t) })
        }
    }

    /**
     * Changed by Seazn (GL thread): makes the overlay's texture and hands it to [source]. A failure leaves no overlay
     * and the camera as it was; it is said once, as StreamPack's own lines are (to the session record).
     */
    private fun startOverlay() {
        if (isReleaseRequested.get()) return
        val made =
            try {
                OverlayLayer.create(glHandler)
            } catch (t: Throwable) {
                Logger.w(TAG, "Overlay texture failed", t)
                return
            }
        layer = made
        try {
            source.attach(made.surfaceTexture)
        } catch (t: Throwable) {
            Logger.w(TAG, "Overlay attach failed", t)
        }
        startProofReader()
    }

    /**
     * Changed by Seazn (sponsor airtime; GL thread): the score layer's reader, after the layer. One that fails to start
     * leaves no reader: every capture then times out in the session's policy (unproven). The camera's state is put back
     * either way.
     */
    private fun startProofReader() {
        val reader = OverlayProofReader(proofAnswer)
        try {
            reader.start()
            proofReader = reader
        } catch (t: Throwable) {
            Logger.w(TAG, "Proof reader failed", t)
        } finally {
            resumeCamera()
        }
    }

    /** Changed by Seazn (sponsor airtime; GL thread): whether any StreamPack output (an encoder's surface) is streaming. */
    private fun isStreaming(): Boolean =
        surfaceOutputs.any { it is SurfaceOutput && it.isStreaming() }

    /**
     * Changed by Seazn (sponsor airtime; GL thread): tells the score frames this camera frame's facts, and captures the
     * overlay alone when they hand back a ticket. A throw costs the proof its picture, never the camera's frame; the
     * camera's GL state is put back after a capture whatever it did.
     */
    private fun proofFrame(quad: OverlayLayer?, inVideo: Boolean) {
        val ticket =
            try {
                frames.frame(SystemClock.uptimeMillis(), hasPicture = quad != null, inVideo = inVideo)
            } catch (t: Throwable) {
                onQuadFault(t)
                null
            } ?: return
        val reader = proofReader ?: return
        try {
            reader.capture(ticket, checkNotNull(quad), inVideo)
        } catch (t: Throwable) {
            onQuadFault(t)
        } finally {
            resumeCamera()
        }
    }

    /** Changed by Seazn (sponsor airtime; GL thread): the camera's state back after a draw on the proof's surface. */
    private fun resumeCamera() {
        try {
            renderer.resumeAfterAside()
        } catch (t: Throwable) {
            onQuadFault(t)
        }
    }

    /**
     * Changed by Seazn (GL thread): detaches this processor's texture from [source], which ignores a texture it no
     * longer holds (two processors per streamer, and a camera rebuild makes a new streamer, each releasing on its own GL
     * thread), then frees the texture.
     */
    private fun stopOverlay() {
        val made = layer ?: return
        layer = null
        // Changed by Seazn (sponsor airtime): the proof reader goes before the texture it draws.
        proofReader?.release()
        proofReader = null
        try {
            source.detach(made.surfaceTexture)
        } catch (t: Throwable) {
            Logger.w(TAG, "Overlay detach failed", t)
        }
        try {
            made.release()
        } catch (t: Throwable) {
            Logger.w(TAG, "Overlay release failed", t)
        }
    }

    /**
     * Changed by Seazn (GL thread): the overlay's newest picture, or null when there is none to draw: no texture, no
     * picture yet (a source that never draws), or a latch that threw. Latched whatever the targets, so the source's
     * buffers are always taken back.
     */
    private fun latchedOverlay(): OverlayLayer? {
        val made = layer ?: return null
        try {
            made.latch()
        } catch (t: Throwable) {
            onQuadFault(t)
            return null
        }
        return made.takeIf { it.hasPicture }
    }

    /** Changed by Seazn: the caller's targets for this frame; a throw is none, never a lost camera frame. */
    private fun readTargets(): OverlayTargets =
        try {
            targets()
        } catch (t: Throwable) {
            onQuadFault(t)
            OverlayTargets.NONE
        }

    /**
     * Changed by Seazn: the surface the camera's preview target draws into, an input of this processor's own. It is
     * the size of StreamPack's stream input, so a preview frame takes the encoder output's transform and the viewfinder
     * shows the encoded picture. Made once, resized to the stream input at each ask (a camera switch makes a new stream
     * input); its frames are drawn on the viewfinder only. Not on the GL thread; bounded by [GL_WAIT_MS].
     */
    override fun previewInput(): Surface {
        check(!isReleaseRequested.get()) { "SurfaceProcessor is released" }
        return submitSafely {
            check(!isReleaseRequested.get()) { "SurfaceProcessor is released" }
            val size = checkNotNull(streamInputSize) { "No stream input yet" }
            val input = previewInput ?: makePreviewInput().also { previewInput = it }
            input.surfaceTexture.setDefaultBufferSize(size.width, size.height)
            input.surface
        }.get(GL_WAIT_MS, TimeUnit.MILLISECONDS)
    }

    /**
     * Changed by Seazn (N64): stops the encoder's draws and confirms it on this processor's GL thread, waiting at most
     * [EncoderGate.CONFIRM_MS]; never confirmed while the thread is stuck. Review minor 8: asked only before the
     * streamer's release (the adapter's, on the processor the streamer holds then), never after, so no released
     * processor is asked; one would read unconfirmed (a post once its GL thread has quit is not queued), never confirmed.
     */
    override fun shutEncoder(): GateConfirm = encoderGate.shut { glHandler.post(it) }

    /** Changed by Seazn (N64, review minor 1): StreamPack's own stop, when the endpoint closes. */
    override fun closeEncoder() = encoderGate.close { glHandler.post(it) }

    /** Changed by Seazn: fix round 1, ruling 2; the factory's [OverlayProcessorFactory.routesViewfinder]. */
    override fun routesViewfinder(): Boolean = routes()

    /**
     * Changed by Seazn: the viewfinder's surface is on screen; drawn from the next preview frame. Returns the show's
     * token once the GL thread has it, or [ViewfinderOutput.NO_TOKEN] after [GL_WAIT_MS] (the show still lands, and
     * the next show or the release lets it go).
     */
    override fun showViewfinder(surface: Surface): Long =
        try {
            submitSafely { addViewfinder(surface) }.get(GL_WAIT_MS, TimeUnit.MILLISECONDS)
        } catch (t: Throwable) {
            Logger.w(TAG, "Viewfinder show unconfirmed", t)
            ViewfinderOutput.NO_TOKEN
        }

    /**
     * Changed by Seazn: the show [token] named is going. Returns once the GL thread has let it go, or after
     * [GL_WAIT_MS] (the surface's own callback is waiting): a draw to a gone surface then fails and is skipped. A token
     * that is not the current show's (an old camera wrapper's, after a switch) lets nothing go.
     */
    override fun hideViewfinder(token: Long): Boolean =
        try {
            submitSafely {
                viewfinder.hide(token)?.let { renderer.unregisterOutputSurface(it) }
                true
            }
                .get(GL_WAIT_MS, TimeUnit.MILLISECONDS)
        } catch (t: Throwable) {
            Logger.w(TAG, "Viewfinder hide unconfirmed", t)
            false
        }

    /** Changed by Seazn (GL thread): [surface] becomes the viewfinder; a different one held is let go first. */
    private fun addViewfinder(surface: Surface): Long {
        check(!isReleaseRequested.get()) { "SurfaceProcessor is released" }
        val shown = viewfinder.show(surface)
        shown.release?.let { renderer.unregisterOutputSurface(it) }
        if (shown.register) {
            renderer.registerOutputSurface(surface, isViewfinder = true) // its EGL surface is made at its first draw
            viewfinderRetry.drawn()
        }
        return shown.token
    }

    /** Changed by Seazn (GL thread). */
    private fun makePreviewInput(): SurfaceInput {
        val surfaceTexture = SurfaceTexture(renderer.textureName)
        surfaceTexture.setOnFrameAvailableListener({ onPreviewFrame(it) }, glHandler)
        return SurfaceInput(Surface(surfaceTexture), surfaceTexture)
    }

    /** Changed by Seazn (GL thread): at release, after the camera's last frame could matter. */
    private fun releasePreviewInput() {
        val input = previewInput ?: return
        previewInput = null
        input.surfaceTexture.setOnFrameAvailableListener(null)
        input.surfaceTexture.release()
        input.surface.release()
    }

    /**
     * Changed by Seazn (GL thread): a frame of the camera's preview target, drawn on the viewfinder alone with the
     * transform of StreamPack's largest output (the encoder's surface, the snapshot's pick too), whether that output
     * streams or not: before air the viewfinder is the only draw. The frame is always taken, so the camera's buffers come
     * back. With no StreamPack output (an encoder reset after a stop) the last one's transform stands; no viewfinder, or
     * no output yet, is no draw.
     * A draw that throws or leaves no EGL surface is the viewfinder's alone: the encoder's frames come from the stream
     * target, a separate input, and never wait for it.
     */
    private fun onPreviewFrame(surfaceTexture: SurfaceTexture) {
        if (isReleaseRequested.get()) return
        try {
            surfaceTexture.updateTexImage()
            surfaceTexture.getTransformMatrix(previewTextureMatrix)
        } catch (t: Throwable) {
            if (viewfinderRetry.failed()) Logger.w(TAG, "Viewfinder frame failed", t)
            return
        }
        val target = viewfinder.surface ?: return
        if (viewfinderRetry.skip()) return
        val encoder = surfaceOutputs.filterIsInstance<SurfaceOutput>()
            .maxByOrNull { it.targetResolution.width * it.targetResolution.height }
            ?.also { lastEncoder = it } ?: lastEncoder ?: return
        val quad = latchedOverlay()
        val frameTargets = if (quad == null) OverlayTargets.NONE else readTargets()
        val failure =
            try {
                encoder.updateTransformMatrix(viewfinderMatrix, previewTextureMatrix)
                renderer.render(
                    0L, // not used: the viewfinder takes no presentation time
                    viewfinderMatrix,
                    target,
                    isMuted,
                    quad.takeIf { frameTargets.drawsOn(OverlayOutput.PREVIEW) }
                )
                if (renderer.hasOutputSurface(target)) null else IllegalStateException("No EGL surface")
            } catch (t: Throwable) {
                // Fix round 1, finding 5: the failed draw's GL errors never reach the next encoder frame's check.
                try {
                    renderer.drainGlErrors()
                } catch (_: Throwable) {
                }
                t
            }
        if (failure == null) {
            viewfinderRetry.drawn()
        } else if (viewfinderRetry.failed()) {
            Logger.w(TAG, "Viewfinder draw failed", failure)
        }
    }

    /**
     * Changed by Seazn (N70; GL thread): the repeats' tick. Nothing is repeated while no encoder streams through the gate
     * (a stop flushing, none yet): the repeats forget, and the next camera frame arms them again.
     */
    private fun onRepeatTick() {
        repeatPosted = false
        if (isReleaseRequested.get()) return
        if (!encoderGate.drawsEncoder(isStreaming())) {
            repeats.forget()
            return
        }
        when (val tick = repeats.tick(SystemClock.uptimeMillis())) {
            FrameRepeats.Tick.Idle -> Unit
            is FrameRepeats.Tick.Wait -> postRepeat(tick.inMs)
            is FrameRepeats.Tick.Repeat -> {
                drawRepeat(tick.ptsNs)
                postRepeat(tick.nextInMs)
            }
        }
    }

    /** Changed by Seazn (N70; GL thread): one tick at a time, on this GL thread's handler, never the codecs' looper. */
    private fun postRepeat(inMs: Long) {
        if (!repeatPosted) repeatPosted = glHandler.postDelayed(repeatTick, inMs)
    }

    /** Changed by Seazn (N70; GL thread): at release, no tick left to run. */
    private fun stopRepeats() {
        glHandler.removeCallbacks(repeatTick)
        repeatPosted = false
        repeats.forget()
    }

    /**
     * Changed by Seazn (N70; GL thread): the last frame again, stamped [ptsNs], into each encoder output exactly as a
     * camera frame is drawn: through the gate, with the score when the targets name the encoder, the overlay latched so
     * the score stays current. The texture is the one both camera inputs latch into, the same camera at the same size.
     * Never the viewfinder, never the proof's frame facts (R3-2). Counted once when it reached a streaming encoder.
     */
    private fun drawRepeat(ptsNs: Long) {
        val quad = latchedOverlay()
        val frameTargets = if (quad == null) OverlayTargets.NONE else readTargets()
        var drawn = false
        surfaceOutputs.filterIsInstance<SurfaceOutput>().forEach {
            try {
                if (encoderGate.drawsEncoder(it.isStreaming())) {
                    it.updateTransformMatrix(surfaceOutputMatrix, textureMatrix)
                    renderer.render(ptsNs, surfaceOutputMatrix, it.targetSurface, isMuted, quad.takeIf { frameTargets.drawsOn(OverlayOutput.ENCODER) })
                    drawn = true
                }
            } catch (t: Throwable) {
                if (!repeatFaultSaid) Logger.e(TAG, "Error while repeating frame", t)
                repeatFaultSaid = true
            }
        }
        if (drawn) {
            repeatFaultSaid = false
            repeated()
        }
    }

    /** Changed by Seazn (GL thread): the quad is dropped for this frame; only the run's first throw is said. */
    private fun onQuadFault(t: Throwable) {
        if (faults.onThrow()) Logger.w(TAG, "Overlay quad failed", t)
    }

    companion object {
        private const val TAG = "OverlayProcessor"

        // Changed by Seazn: how long a caller off the GL thread waits for it (the preview input, the viewfinder's hide).
        private const val GL_WAIT_MS = 500L

        // Changed by Seazn (N66, fix round 2 N1): the input surface's wait, a backstop for the build, not a fail-fast.
        private const val INPUT_BACKSTOP_MS = 5_000L

        /** Runs a future's listener on the thread that completes it (the GL thread), which only resumes a coroutine. */
        private val DIRECT = Executor { it.run() }
    }

    private data class SurfaceInput(val surface: Surface, val surfaceTexture: SurfaceTexture)

    private data class PendingSnapshot(
        @IntRange(from = 0, to = 359)
        val rotationDegrees: Int,
        val completer: CallbackToFutureAdapter.Completer<Bitmap>
    )
}
