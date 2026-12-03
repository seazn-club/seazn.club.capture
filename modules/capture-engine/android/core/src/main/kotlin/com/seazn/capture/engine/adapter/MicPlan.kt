package com.seazn.capture.engine.adapter

/**
 * N71: the sizes of the microphone's own reading, for a recording of [sampleRate] frames a second of [bytesPerFrame]
 * bytes, whose platform minimum (`AudioRecord.getMinBufferSize`) is [minBufferBytes]. The controller's numbers, each
 * with its reason:
 *
 * - A read is [READ_FRAMES], 1 024 frames, one AAC frame (21.3 ms at 48 kHz): every queued chunk is that size, the
 *   silence for a gap too ([AudioClock]'s normal read), so a slot always holds one.
 * - The recording holds [RECORD_BUFFER_MS], 500 ms, or the minimum when that is more. It is the mic's own backlog while
 *   the reader does not run; at the R-489H lock every core was busy for seconds, and a reader at urgent-audio priority
 *   late by under 500 ms loses nothing. It costs 96 KB at 48 kHz stereo and adds no latency: a blocking read returns
 *   as soon as its 1 024 frames are there.
 * - The queue holds [QUEUE_MS], 4 s, rounded up to whole reads (768 KB at 48 kHz stereo, made once at configure). The
 *   worst encoder-side stall R-489H measured left the mic unread 2.8 s, which the queue now holds instead; and a gap's
 *   silence, up to 2 s ([AudioClock]), goes in at once on top of what is queued.
 * - A take waits two reads ([waitNanos], 42.7 ms at 48 kHz), or the platform's minimum buffer when that is longer: the
 *   next read is due within one, two reads are what one of StreamPack's 2 048-frame blocking reads cost the encoder's
 *   thread before (N66), and a HAL that delivers in longer periods or bursts asks a minimum of a period or more, so a
 *   healthy mic on it never runs the queue dry between deliveries (review 1 M2), but no more than [MAX_WAIT_MS] of it
 *   (re-review m3).
 * - The first take after a start waits up to [START_WAIT_MS], 500 ms (the recording's size), or until the first read
 *   lands, which AudioRecord's start makes 40 to 200 ms late: so a start hands the encoder no empty buffer (review 1 I3).
 * - A read that answers nothing or an error pauses one read ([pauseMs]) before the next, so a stopped or dead
 *   recording never spins the reader.
 */
class MicPlan(private val sampleRate: Int, bytesPerFrame: Int, minBufferBytes: Int) {
  val readBytes: Int = READ_FRAMES * bytesPerFrame

  val recordBufferBytes: Int = maxOf(minBufferBytes, (sampleRate.toLong() * RECORD_BUFFER_MS / 1_000).toInt() * bytesPerFrame)

  val queueSlots: Int = ((sampleRate.toLong() * QUEUE_MS / 1_000 + READ_FRAMES - 1) / READ_FRAMES).toInt()

  val waitNanos: Long =
    maxOf(2L * READ_FRAMES * 1_000_000_000L / sampleRate, minOf((minBufferBytes / bytesPerFrame).toLong() * 1_000_000_000L / sampleRate, MAX_WAIT_MS * 1_000_000L))

  val startWaitNanos: Long = START_WAIT_MS * 1_000_000L

  val pauseMs: Long = READ_FRAMES * 1_000L / sampleRate

  companion object {
    const val READ_FRAMES = 1_024

    /**
     * N74 (R-ZEE5): the audio codec's input buffer asked for, in reads. StreamPack 3.2.1 asks for none (`max-input-size`
     * 0), so Codec2's AAC encoder gives its own, one AAC frame (`C2SoftAacEnc`: 1 024 × 2 bytes × channels), and a
     * starved device admitted one read per round trip, 0–18 a second against 47. CCodec takes an audio client's larger
     * size; the encoder splits a buffer into frames itself. With 8 a round trip can carry 170.7 ms at 48 kHz, so 6 round
     * trips a second keep up; with no backlog a take still gives one read ([MicQueue.take]).
     */
    const val INPUT_READS = 8

    /** The `max-input-size` asked of the audio codec for frames of [bytesPerFrame] (N74). */
    fun inputBytes(bytesPerFrame: Int): Int = READ_FRAMES * bytesPerFrame * INPUT_READS
    const val RECORD_BUFFER_MS = 500L
    const val QUEUE_MS = 4_000L
    const val START_WAIT_MS = 500L

    /**
     * Re-review m3: the most of the platform's minimum a steady take waits, since it holds the encoder's thread and
     * StreamPack's processing mutex. A HAL asking more than 100 ms is waited 100 ms; two reads always.
     */
    const val MAX_WAIT_MS = 100L

    /** The longest a stop or a release waits for the reader to end, after `AudioRecord.stop` woke its read (RootEncoder's 200). */
    const val JOIN_MS = 200L

    /**
     * The longest a start waits for a stopped reader still in its read (review 1 I1): on the codecs' looper, but only
     * after a stop whose join timed out; the start fails rather than put a second reader on the recording.
     */
    const val START_JOIN_MS = 1_000L
  }
}
