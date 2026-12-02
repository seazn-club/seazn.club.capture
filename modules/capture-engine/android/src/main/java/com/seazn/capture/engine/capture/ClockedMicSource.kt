package com.seazn.capture.engine.capture

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaRecorder
import android.os.SystemClock
import com.seazn.capture.engine.adapter.AudioClock
import com.seazn.capture.engine.core.RecordEntry
import io.github.thibaultbee.streampack.core.elements.sources.audio.AudioSourceConfig
import io.github.thibaultbee.streampack.core.elements.sources.audio.IAudioSource
import io.github.thibaultbee.streampack.core.elements.sources.audio.IAudioSourceInternal
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi
import java.nio.ByteBuffer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * N66 (focus-edge A/V design, 2026-12-02): the broadcast's microphone, StreamPack 3.2.1's `MicrophoneSource` in all but
 * the stamp. StreamPack stamps each buffer with the NEWEST frame's time, so a backlog of unread audio moves every later
 * stamp (R-RE1N: audio 145 ms ahead of video after a focus edge); this stamps each buffer with its FIRST sample's time on
 * the same monotonic clock and gives silence for audio the mic lost ([AudioClock]). Everything else is StreamPack's
 * (`AudioRecordSource.kt`, 3.2.1): CAMCORDER, the platform's minimum buffer, the same failures on the same calls (a
 * refused or busy mic fails `configure`, `startStream` or the read, as before), and no effects: match sound is the
 * ground's sound (spec 2026-11-24-capture-tuning §3.1), and speech processing is ours on [sessionId] (`SpeechEffects`).
 *
 * `configure`, `startStream`, `stopStream` and `release` run on StreamPack's default dispatcher, `fillAudioFrame` on its
 * audio read thread; the silence queue is shared under [lock]. The recording is released once: `release` drops it.
 */
@OptIn(InternalStreamPackApi::class)
@SuppressLint("MissingPermission") // CD37: the capture opens only after CAMERA and RECORD_AUDIO are granted
class ClockedMicSource private constructor(private val line: (RecordEntry) -> Unit) : IAudioSourceInternal {
  @Volatile private var record: AudioRecord? = null
  @Volatile private var clock: AudioClock? = null
  @Volatile private var bufferSize: Int? = null

  /** The recording's session while one is configured, else null: MicWatch's, N8's and speech processing's. */
  @Volatile var sessionId: Int? = null
    private set

  private val streaming = MutableStateFlow(false)
  override val isStreamingFlow: StateFlow<Boolean> = streaming.asStateFlow()

  private val timestamp = AudioTimestamp() // the read thread's alone
  private val lock = Any()
  private val queued = ArrayDeque<Queued>()

  override val minBufferSize: Int
    get() = bufferSize ?: throw IllegalStateException("Audio source is not initialized")

  override suspend fun configure(config: AudioSourceConfig) {
    record?.let {
      if (it.recordingState == AudioRecord.RECORDSTATE_RECORDING) throw IllegalStateException("Audio source is already running")
      release()
    }
    val size = AudioRecord.getMinBufferSize(config.sampleRate, config.channelConfig, config.byteFormat)
    if (size <= 0) throw IllegalArgumentException(errorWord(size))
    val format = AudioFormat.Builder().setEncoding(config.byteFormat).setSampleRate(config.sampleRate).setChannelMask(config.channelConfig).build()
    val made = AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(size).setAudioSource(MediaRecorder.AudioSource.CAMCORDER).build()
    record = made // held even when it failed, as StreamPack's: release() frees it
    bufferSize = size
    clock = AudioClock(config.sampleRate, format.frameSizeInBytes)
    if (made.state != AudioRecord.STATE_INITIALIZED) throw IllegalArgumentException("Failed to initialized audio source with config: $config")
    sessionId = made.audioSessionId
  }

  override suspend fun startStream() {
    val held = requireNotNull(record)
    if (held.recordingState == AudioRecord.RECORDSTATE_RECORDING) return
    synchronized(lock) { queued.clear() }
    clock?.restart() // AudioRecord.start counts its frames from zero again (AOSP AudioRecord.cpp, start())
    held.startRecording()
    streaming.tryEmit(true)
  }

  override suspend fun stopStream() {
    val held = record ?: return
    if (held.recordingState != AudioRecord.RECORDSTATE_RECORDING) return
    held.stop()
    synchronized(lock) { queued.clear() }
    streaming.tryEmit(false)
  }

  override fun release() {
    streaming.tryEmit(false)
    sessionId = null
    synchronized(lock) { queued.clear() }
    val held = record ?: return
    record = null
    held.release()
  }

  /** A queued buffer first (silence for a gap, then the real one it held back); else a read, stamped by [AudioClock]. */
  override fun fillAudioFrame(buffer: ByteBuffer): Long {
    synchronized(lock) { queued.removeFirstOrNull() }?.let { return it.into(buffer) }
    val held = requireNotNull(record) { "Audio source is not initialized" }
    if (held.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw IllegalStateException("Audio source is not recording")
    val start = buffer.position()
    val length = held.read(buffer, buffer.remaining())
    if (length <= 0) throw IllegalArgumentException(errorWord(length))
    buffer.limit(start + length) // the read's bytes only, which the clock's duration counts
    val stamp = if (held.getTimestamp(timestamp, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) AudioClock.Stamp(timestamp.nanoTime, timestamp.framePosition) else null
    val clock = checkNotNull(clock) { "Audio source is not initialized" }
    val next = clock.next(length, stamp)
    clock.gapReport(SystemClock.elapsedRealtime())?.let { line(RecordEntry("audio-gap", listOf("ms" to it.filledMs, "count" to it.count, "lost" to it.lost))) }
    return when (next) {
      is AudioClock.Next.Real -> next.ptsUs
      is AudioClock.Next.SilenceFirst -> silenceFirst(buffer, start, length, next)
    }
  }

  /** The real read is held back behind the gap's silence: this buffer becomes the first silent one. */
  private fun silenceFirst(buffer: ByteBuffer, start: Int, length: Int, next: AudioClock.Next.SilenceFirst): Long {
    val real = ByteArray(length).also { buffer.duplicate().get(it) }
    synchronized(lock) {
      next.silentPtsUs.drop(1).forEach { queued.addLast(Queued(null, length, it)) }
      queued.addLast(Queued(real, length, next.ptsUs))
    }
    buffer.position(start)
    return Queued(null, length, next.silentPtsUs.first()).into(buffer)
  }

  /** A buffer to give out without a read: [bytes], or silence when null, of [length] bytes, stamped [ptsUs]. */
  private class Queued(private val bytes: ByteArray?, private val length: Int, private val ptsUs: Long) {
    fun into(buffer: ByteBuffer): Long {
      val start = buffer.position()
      val size = minOf(length, buffer.capacity() - start)
      buffer.limit(start + size)
      buffer.put(bytes ?: ByteArray(size), 0, size)
      buffer.position(start)
      return ptsUs
    }
  }

  /** Our source for every streamer; one of ours already set is kept (`AudioInput.setSource` skips an equal source). */
  class Factory(private val line: (RecordEntry) -> Unit) : IAudioSource.Factory {
    override suspend fun create(context: Context): IAudioSourceInternal = ClockedMicSource(line)

    override fun isSourceEquals(source: IAudioSourceInternal?): Boolean = source is ClockedMicSource
  }

  private companion object {
    /** StreamPack's words for AudioRecord's error codes (`AudioRecordSource.audioRecordErrorToString`, 3.2.1). */
    fun errorWord(code: Int): String =
      when (code) {
        AudioRecord.ERROR_INVALID_OPERATION -> "AudioRecord returns an invalid operation error"
        AudioRecord.ERROR_BAD_VALUE -> "AudioRecord returns a bad value error"
        AudioRecord.ERROR_DEAD_OBJECT -> "AudioRecord returns a dead object error"
        else -> "Unknown audio record error: $code"
      }
  }
}
