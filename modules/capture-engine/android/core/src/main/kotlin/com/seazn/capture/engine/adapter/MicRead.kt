package com.seazn.capture.engine.adapter

/**
 * N71: what the microphone's own reader does with one `AudioRecord.read` answer. A stop is asked by the reader's own
 * flag, never `AudioRecord.getRecordingState`, which waits on the stop's lock (R-489H: 73 ms at a stop); and a stop
 * wins over whatever the read returned, because `AudioRecord.stop` wakes a blocked read with 0 or a part, which is no
 * error (R-489H: "Unknown audio record error: 0" around a reconnect).
 */
sealed interface MicRead {
  /** Bytes: stamp and queue them. */
  data object Data : MicRead

  /** Nothing, while reading: no error; pause and read again. */
  data object Idle : MicRead

  /** AudioRecord's error [code]: said to the encoder's next empty take; pause and read again. */
  data class Failed(val code: Int) : MicRead

  /** The stop: end the reader. */
  data object Stop : MicRead

  companion object {
    fun of(length: Int, reading: Boolean): MicRead =
      when {
        !reading -> Stop
        length > 0 -> Data
        length == 0 -> Idle
        else -> Failed(length)
      }
  }
}
