package com.seazn.capture.engine.capture

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaRecorder
import android.os.Process
import android.os.SystemClock
import com.seazn.capture.engine.adapter.AudioClock
import com.seazn.capture.engine.adapter.MicPlan
import com.seazn.capture.engine.adapter.MicQueue
import com.seazn.capture.engine.adapter.MicRead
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
 * the stamp and, since N71, the thread it is read on. StreamPack stamps each buffer with the NEWEST frame's time, so a
 * backlog of unread audio moves every later stamp (R-RE1N); this stamps each buffer with its FIRST sample's time on the
 * same monotonic clock and gives silence for audio the mic lost ([AudioClock]). Otherwise StreamPack's
 * (`AudioRecordSource.kt`, 3.2.1): CAMCORDER, the same failures on `configure` and `startStream`, and no effects: match
 * sound is the ground's sound (spec 2026-11-24-capture-tuning §3.1), and speech processing is ours on [sessionId].
 *
 * N71 (R-489H): the mic is read on a thread of its own ([MicReader], urgent-audio priority) into [MicQueue], with a
 * recording of 500 ms ([MicPlan]), never on the audio encoder's input path: at a lock the muxer and the encoder stalled
 * and the mic, read there, went 2.8 s unread and lost its audio. `fillAudioFrame`, called by StreamPack's
 * `CallbackAudioPort` on the audio encoder's dispatcher once per `onInputBufferAvailable`, only takes, waiting two reads
 * at most; with nothing queued it throws, as StreamPack's own source does for a failed read, so the encoder queues an
 * empty buffer (MediaCodecEncoder.kt, 3.2.1) and no frame reaches the meter, whose "no buffer" is "no mic" (PeakMeter).
 * Its words are AudioRecord's error, when the reader met one, or [NO_AUDIO].
 *
 * `configure`, `startStream`, `stopStream` and `release` run on StreamPack's default dispatcher, the codecs' looper
 * (N66), so a stop waits on the reader at most [MicPlan.JOIN_MS], after `AudioRecord.stop` woke its read. A start and a
 * stop clear the queue, which refuses any later put from the reader it replaced. A stop and a release report the gaps
 * held for the minute ([AudioClock.flush], review M3), the queue's drops among them. The recording is released once.
 */
@OptIn(InternalStreamPackApi::class)
@SuppressLint("MissingPermission") // CD37: the capture opens only after CAMERA and RECORD_AUDIO are granted
class ClockedMicSource private constructor(private val line: (RecordEntry) -> Unit) : IAudioSourceInternal {
  @Volatile private var record: AudioRecord? = null
  @Volatile private var clock: AudioClock? = null
  @Volatile private var plan: MicPlan? = null
  @Volatile private var queue: MicQueue? = null
  @Volatile private var reader: MicReader? = null

  /** The recording's session while one is configured, else null: MicWatch's, N8's and speech processing's. */
  @Volatile var sessionId: Int? = null
    private set

  private val streaming = MutableStateFlow(false)
  override val isStreamingFlow: StateFlow<Boolean> = streaming.asStateFlow()

  override val minBufferSize: Int
    get() = plan?.readBytes ?: throw IllegalStateException("Audio source is not initialized")

  override suspend fun configure(config: AudioSourceConfig) {
    record?.let {
      if (it.recordingState == AudioRecord.RECORDSTATE_RECORDING) throw IllegalStateException("Audio source is already running")
      release()
    }
    val size = AudioRecord.getMinBufferSize(config.sampleRate, config.channelConfig, config.byteFormat)
    if (size <= 0) throw IllegalArgumentException(errorWord(size))
    val format = AudioFormat.Builder().setEncoding(config.byteFormat).setSampleRate(config.sampleRate).setChannelMask(config.channelConfig).build()
    val frameBytes = format.frameSizeInBytes
    val plan = MicPlan(config.sampleRate, frameBytes, size)
    val made = AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(plan.recordBufferBytes).setAudioSource(MediaRecorder.AudioSource.CAMCORDER).build()
    record = made // held even when it failed, as StreamPack's: release() frees it
    this.plan = plan
    if (made.state != AudioRecord.STATE_INITIALIZED) throw IllegalArgumentException("Failed to initialized audio source with config: $config")
    // The buffer the platform granted, which may differ from the one asked for: the most backlog the mic holds.
    clock = AudioClock(config.sampleRate, frameBytes, made.bufferSizeInFrames * frameBytes)
    queue = MicQueue(plan.readBytes, plan.queueSlots, frameBytes, config.sampleRate)
    sessionId = made.audioSessionId
  }

  override suspend fun startStream() {
    val held = requireNotNull(record)
    if (held.recordingState == AudioRecord.RECORDSTATE_RECORDING) return
    val plan = checkNotNull(plan) { "Audio source is not initialized" }
    val clock = checkNotNull(clock) { "Audio source is not initialized" }
    val queue = checkNotNull(queue) { "Audio source is not initialized" }
    val epoch = queue.clear()
    clock.restart() // AudioRecord.start counts its frames from zero again (AOSP AudioRecord.cpp, start())
    held.startRecording()
    reader = MicReader(held, plan, clock, queue, epoch).also { it.start() }
    streaming.tryEmit(true)
  }

  override suspend fun stopStream() {
    val held = record ?: return
    val reading = reader
    if (reading == null && held.recordingState != AudioRecord.RECORDSTATE_RECORDING) return
    reader = null
    reading?.finish()
    held.stop() // wakes a read in flight with what it has
    reading?.join(MicPlan.JOIN_MS)
    queue?.clear()
    flushGaps()
    streaming.tryEmit(false)
  }

  override fun release() {
    streaming.tryEmit(false)
    sessionId = null
    val held = record
    val reading = reader
    reader = null
    reading?.finish()
    if (reading != null && held != null) held.stop() // a reader runs only on a started recording, which can stop
    reading?.join(MicPlan.JOIN_MS)
    queue?.clear()
    flushGaps()
    held ?: return
    record = null
    held.release()
  }

  /** The oldest queued buffer, waiting two reads at most; none is AudioRecord's error, or [NO_AUDIO]. */
  override fun fillAudioFrame(buffer: ByteBuffer): Long {
    val reading = reader ?: throw IllegalStateException("Audio source is not recording")
    val plan = checkNotNull(plan) { "Audio source is not initialized" }
    val queue = checkNotNull(queue) { "Audio source is not initialized" }
    val clock = checkNotNull(clock) { "Audio source is not initialized" }
    clock.countLost(queue.takeOverflows())
    clock.gapReport(SystemClock.elapsedRealtime())?.let(::reportGaps)
    return queue.take(buffer, plan.waitNanos) ?: throw reading.failure?.let { IllegalArgumentException(errorWord(it)) } ?: IllegalStateException(NO_AUDIO)
  }

  private fun flushGaps() {
    val clock = clock ?: return
    queue?.let { clock.countLost(it.takeOverflows()) }
    clock.flush(SystemClock.elapsedRealtime())?.let(::reportGaps)
  }

  private fun reportGaps(report: AudioClock.GapReport) =
    line(RecordEntry("audio-gap", listOf("ms" to report.filledMs, "count" to report.count, "lost" to report.lost, "dropped" to report.dropped)))

  /**
   * N71: reads [held] until [finish], one AAC frame a read, stamps each read when it lands and puts it in [queue] under
   * [epoch]. Its own flag says when to stop ([MicRead]), never the recording's state; a read that answers nothing or an
   * error pauses one read, and an error is kept for the encoder's next empty take. Nothing here takes a lock but the
   * clock's and the queue's, each held for a copy, and nothing allocates but the clock's answer.
   */
  private class MicReader(
    private val held: AudioRecord,
    private val plan: MicPlan,
    private val clock: AudioClock,
    private val queue: MicQueue,
    private val epoch: Long,
  ) : Thread(THREAD_NAME) {
    @Volatile private var reading = true

    /** AudioRecord's last error, until a read gives bytes again. */
    @Volatile var failure: Int? = null
      private set

    /** The stop: the flag falls first, so the read `AudioRecord.stop` wakes ends the reader; a pause is woken too. */
    fun finish() {
      reading = false
      interrupt()
    }

    override fun run() {
      Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
      val pcm = ByteBuffer.allocateDirect(plan.readBytes)
      val timestamp = AudioTimestamp()
      try {
        while (true) {
          pcm.clear()
          val length = held.read(pcm, plan.readBytes)
          when (val read = MicRead.of(length, reading)) {
            MicRead.Stop -> return
            MicRead.Idle -> sleep(plan.pauseMs)
            is MicRead.Failed -> {
              failure = read.code
              sleep(plan.pauseMs)
            }
            MicRead.Data -> {
              failure = null
              val stamp = if (held.getTimestamp(timestamp, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) AudioClock.Stamp(timestamp.nanoTime, timestamp.framePosition) else null
              queue.put(epoch, clock.next(length, stamp), pcm, length)
            }
          }
        }
      } catch (stopped: InterruptedException) {
        return // finish() woke a pause: the stop
      }
    }
  }

  /** Our source for every streamer; one of ours already set is kept (`AudioInput.setSource` skips an equal source). */
  class Factory(private val line: (RecordEntry) -> Unit) : IAudioSource.Factory {
    override suspend fun create(context: Context): IAudioSourceInternal = ClockedMicSource(line)

    override fun isSourceEquals(source: IAudioSourceInternal?): Boolean = source is ClockedMicSource
  }

  private companion object {
    const val THREAD_NAME = "seazn-mic"

    /** The encoder's take found nothing within its wait and the reader met no error: a stall, or a mic going quiet. */
    const val NO_AUDIO = "No microphone audio within two reads"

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
