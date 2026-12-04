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
import com.seazn.capture.engine.adapter.MicReaders
import com.seazn.capture.engine.adapter.MicReading
import com.seazn.capture.engine.adapter.MicRecording
import com.seazn.capture.engine.core.RecordEntry
import io.github.thibaultbee.streampack.core.elements.sources.audio.AudioSourceConfig
import io.github.thibaultbee.streampack.core.elements.sources.audio.IAudioSource
import io.github.thibaultbee.streampack.core.elements.sources.audio.IAudioSourceInternal
import io.github.thibaultbee.streampack.core.logger.Logger
import io.github.thibaultbee.streampack.core.utils.InternalStreamPackApi
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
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
 * N71 (R-489H): the mic is read on a thread of its own (`seazn-mic`, urgent-audio priority, running core's [MicReading])
 * into [MicQueue], with a recording of 500 ms ([MicPlan]), never on the audio encoder's input path: at a lock the muxer
 * and the encoder stalled and the mic, read there, went 2.8 s unread and lost its audio. `fillAudioFrame`, called by
 * StreamPack's `CallbackAudioPort` on the audio encoder's dispatcher once per `onInputBufferAvailable`, only takes,
 * waiting [MicPlan.waitNanos] (the first take after a start, up to 500 ms: review 1 I3); with nothing queued it throws,
 * as StreamPack's own source does for a failed read, so the encoder queues an empty buffer (MediaCodecEncoder.kt, 3.2.1)
 * and no frame reaches the meter, whose "no buffer" is "no mic" (PeakMeter). Its words are what ended the reader, else
 * AudioRecord's error, else [NO_AUDIO].
 *
 * `configure`, `startStream`, `stopStream` and `release` run on StreamPack's default dispatcher, the codecs' looper
 * (N66). A stop waits on the reader at most [MicPlan.JOIN_MS], after `AudioRecord.stop` woke its read, and says a
 * timeout as a `vendor-log` line. Never two readers on one recording, and nothing reads a freed one ([MicReaders],
 * review 1 I1): a start waits for a stopped reader still in its read, at most [MicPlan.START_JOIN_MS], and fails rather
 * than start a second; a release frees the recording only once its reader has ended, else the reader frees it as it
 * ends. A stop and a release report the gaps held for the minute ([AudioClock.flush], review M3), the queue's drops
 * among them.
 */
@OptIn(InternalStreamPackApi::class)
@SuppressLint("MissingPermission") // CD37: the capture opens only after CAMERA and RECORD_AUDIO are granted
class ClockedMicSource private constructor(
  private val line: (RecordEntry) -> Unit,
  /** N76 (C): a line about the broadcast, past its `ended` (`CoreCalls.endLine`): what a stop or a release flushes. */
  private val endLine: (RecordEntry) -> Unit,
) : IAudioSourceInternal {
  @Volatile private var record: AudioRecord? = null
  @Volatile private var clock: AudioClock? = null
  @Volatile private var plan: MicPlan? = null
  @Volatile private var queue: MicQueue? = null
  private val readers = MicReaders()

  /** The first take after a start says the codec's input buffer (review N74 I2); the encoder's thread clears it. */
  @Volatile private var capacityToSay = false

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
    if (!readers.mayStart(MicPlan.START_JOIN_MS)) throw IllegalStateException("The previous microphone reader is still reading")
    val epoch = queue.clear()
    capacityToSay = true
    clock.restart() // AudioRecord.start counts its frames from zero again (AOSP AudioRecord.cpp, start())
    held.startRecording()
    val reading = MicReading(Recording(held), plan, clock, queue, epoch)
    readers.start(reading)
    Thread({ readAtAudioPriority(reading) }, THREAD_NAME).start()
    streaming.tryEmit(true)
  }

  override suspend fun stopStream() {
    val held = record ?: return
    val stopping = readers.stop()
    if (stopping == null && held.recordingState != AudioRecord.RECORDSTATE_RECORDING) return
    held.stop() // wakes a read in flight with what it has
    if (stopping != null) awaitReader(stopping)
    queue?.clear()
    flushGaps()
    streaming.tryEmit(false)
  }

  override fun release() {
    streaming.tryEmit(false)
    sessionId = null
    val held = record
    val stopping = readers.stop()
    if (stopping != null && held != null) held.stop() // a reader runs only on a started recording, which can stop
    if (stopping != null) awaitReader(stopping)
    queue?.clear()
    flushGaps()
    held ?: return
    record = null
    if (readers.callerFrees()) held.release() // else the reader frees it after its last read
  }

  /** The oldest queued buffer, waiting [MicPlan.waitNanos]; none is what ended the reader, its error, or [NO_AUDIO]. */
  override fun fillAudioFrame(buffer: ByteBuffer): Long {
    val reading = readers.current ?: throw IllegalStateException("Audio source is not recording")
    val plan = checkNotNull(plan) { "Audio source is not initialized" }
    val queue = checkNotNull(queue) { "Audio source is not initialized" }
    val clock = checkNotNull(clock) { "Audio source is not initialized" }
    clock.countLost(queue.takeOverflows())
    clock.gapReport(SystemClock.elapsedRealtime())?.let(::reportGaps)
    queue.joinReport(SystemClock.elapsedRealtime())?.let(::reportJoins)
    if (capacityToSay) {
      capacityToSay = false // review N74 I2: once a start, what the codec granted against what was asked
      Logger.w(TAG, "Audio input buffer: ${buffer.capacity()} bytes, asked ${plan.readBytes * MicPlan.INPUT_READS}")
    }
    queue.take(buffer, plan.waitNanos, plan.startWaitNanos)?.let { return it }
    reading.thrown?.let {
      restartOnce(it)
      throw IllegalStateException("The microphone reader ended: ${it.javaClass.name}")
    }
    throw reading.failedCode?.let { IllegalArgumentException(errorWord(it)) } ?: IllegalStateException(NO_AUDIO)
  }

  /**
   * Re-review m7: a reader that ended on [thrown] is replaced once a start ([MicReaders.restart]), on the same recording
   * and queue epoch, and the restart is said as a `vendor-log` line; a second throw stands until the next start. A stop or
   * a release first leaves no reader to replace, so nothing reads a stopped or freed recording.
   */
  private fun restartOnce(thrown: Throwable) {
    val held = record ?: return
    val plan = plan ?: return
    val clock = clock ?: return
    val queue = queue ?: return
    val again = readers.restart { MicReading(Recording(held), plan, clock, queue, queue.epoch()) } ?: return
    Thread({ readAtAudioPriority(again) }, THREAD_NAME).start()
    Logger.w(TAG, "The microphone reader ended on ${thrown.javaClass.name}; restarted once")
  }

  /** The stop's bounded wait for the reader; a timeout is said, and the reader is kept until it ends ([MicReaders]). */
  private fun awaitReader(stopping: MicReading) {
    if (!stopping.awaitExit(MicPlan.JOIN_MS)) Logger.w(TAG, "The microphone reader still reads after ${MicPlan.JOIN_MS} ms")
  }

  /**
   * N76 (C): a stop's or a release's lines come after the machine's `ended` (its Stop is immediate), so they are lines
   * about the broadcast ([endLine]), which BridgeCore writes with its sid: R-60ES's Send record had no takes line at
   * either Stop, its window having closed at `ended`.
   */
  private fun flushGaps() {
    val clock = clock ?: return
    queue?.let { clock.countLost(it.takeOverflows()) }
    clock.flush(SystemClock.elapsedRealtime())?.let { endLine(gapEntry(it)) }
    queue?.joinFlush()?.let { endLine(it.entry(TAG)) }
  }

  /** Review N74 I2: counts only, a line a minute at most; a stop's is [flushGaps]'s. */
  private fun reportJoins(report: MicQueue.JoinReport) = Logger.w(TAG, report.line())

  private fun reportGaps(report: AudioClock.GapReport) = line(gapEntry(report))

  private fun gapEntry(report: AudioClock.GapReport) =
    RecordEntry("audio-gap", listOf("ms" to report.filledMs, "count" to report.count, "lost" to report.lost, "dropped" to report.dropped))

  /** The reader's three calls on [held]. Only [MicReading] calls them, on `seazn-mic`, and its last is its own. */
  private class Recording(private val held: AudioRecord) : MicRecording {
    private val timestamp = AudioTimestamp() // seazn-mic's alone

    override fun read(pcm: ByteBuffer, size: Int): Int = held.read(pcm, size)

    override fun stamp(): AudioClock.Stamp? =
      if (held.getTimestamp(timestamp, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) AudioClock.Stamp(timestamp.nanoTime, timestamp.framePosition) else null

    override fun release() = held.release()
  }

  /** Our source for every streamer; one of ours already set is kept (`AudioInput.setSource` skips an equal source). */
  class Factory(private val line: (RecordEntry) -> Unit, private val endLine: (RecordEntry) -> Unit) : IAudioSource.Factory {
    override suspend fun create(context: Context): IAudioSourceInternal = ClockedMicSource(line, endLine)

    override fun isSourceEquals(source: IAudioSourceInternal?): Boolean = source is ClockedMicSource
  }

  private companion object {
    const val TAG = "ClockedMicSource"
    const val THREAD_NAME = "seazn-mic"

    /** The encoder's take found nothing within its wait and the reader met no error: a stall, or a mic going quiet. */
    const val NO_AUDIO = "No microphone audio within the take's wait"

    /** One refused priority is said once a process: the reader still reads, at the thread's own priority. */
    val priorityRefusalSaid = AtomicBoolean(false)

    /**
     * `seazn-mic`'s body (review 1 I2): urgent-audio priority when the platform grants it, never fatal when it does not,
     * then [MicReading], which catches what its loop throws.
     */
    fun readAtAudioPriority(reading: MicReading) {
      try {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
      } catch (e: Exception) {
        if (priorityRefusalSaid.compareAndSet(false, true)) Logger.w(TAG, "Urgent audio priority refused", e)
      }
      reading.run()
    }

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
