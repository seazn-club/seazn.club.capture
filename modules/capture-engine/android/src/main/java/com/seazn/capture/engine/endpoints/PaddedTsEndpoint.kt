package com.seazn.capture.engine.endpoints

import android.media.MediaFormat
import com.seazn.capture.engine.adapter.TsPad
import io.github.thibaultbee.streampack.core.elements.data.Frame
import io.github.thibaultbee.streampack.core.elements.data.copy
import io.github.thibaultbee.streampack.core.elements.endpoints.IEndpointInternal
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi

/**
 * N57: SRT's frames reach StreamPack 3.2.1's TsMuxer at least [TsPad.MIN_BYTES] long, so none fits a single TS packet,
 * whose stuffing 3.2.1 writes over the PES header (TS.kt:103–123). It wraps the SRT path only (TsMuxer and our sink):
 * RTMPS's FLV has no such packets. A small non-key H.264 frame gets a filler NAL after it, a small AAC frame fill
 * elements ahead of it ([TsPad]); every other frame passes as it came.
 *
 * A padded frame goes on as the muxer's own kind of copy (3.2.1's `Frame.copy`, pooled, the same timestamps, key flag,
 * extra and format, over the padded bytes), which TsMuxer closes as it closes every frame (`frame.use`, TsMuxer.kt:83).
 * The frame the encoder gave is then closed here, once, whatever the write threw: its close is what hands MediaCodec its
 * buffer back, and nothing downstream sees it. [padded] hears the stream and the bytes added, for `ts-pad`.
 */
@OptIn(InternalStreamPackApi::class)
class PaddedTsEndpoint(private val inner: IEndpointInternal, private val padded: (video: Boolean, added: Int) -> Unit) :
  IEndpointInternal by inner {
  override suspend fun write(frame: Frame, streamPid: Int) {
    val video = frame.format.getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_VIDEO_AVC
    val audio = frame.format.getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC
    val bigger =
      (if (video) TsPad.h264(frame.rawBuffer, frame.isKeyFrame) else if (audio) TsPad.aac(frame.rawBuffer) else null)
        ?: return inner.write(frame, streamPid)
    val added = bigger.remaining() - frame.rawBuffer.remaining()
    try {
      inner.write(frame.copy(rawBuffer = bigger), streamPid)
    } finally {
      frame.close()
    }
    padded(video, added)
  }
}
