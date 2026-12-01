package com.seazn.capture.engine.overlay

import com.seazn.capture.engine.core.GateConfirm

/**
 * N64 (b): a surface processor whose draws into the encoder's surface can be stopped before StreamPack flushes the
 * encoder ([com.seazn.capture.engine.core.EncoderGate]). The capture asks it before a stop of a stream that is
 * streaming; the next encoder surface StreamPack adds to the processor draws again. The viewfinder and the proof reader
 * never stop.
 */
interface EncoderGated {
  /**
   * Stops the encoder's draws and confirms it on the GL thread, waiting for the confirm at most
   * [com.seazn.capture.engine.core.EncoderGate.CONFIRM_MS]; its answer is read when the capture needs it ([GateConfirm],
   * review minor 2). Off the GL thread only.
   */
  fun shutEncoder(): GateConfirm

  /** Review minor 1: stops the encoder's draws, confirming nothing, for a stop StreamPack makes on its own. */
  fun closeEncoder()

  /** Review minor 1: the encoder may be drawn into again, once StreamPack's own stop is over. */
  fun openEncoder()
}
