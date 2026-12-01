package com.seazn.capture.engine.overlay

/**
 * N64 (b): a surface processor whose draws into the encoder's surface can be stopped before StreamPack flushes the
 * encoder ([com.seazn.capture.engine.core.EncoderGate]). The capture asks it before a stop of a stream that is
 * streaming; the next encoder surface StreamPack adds to the processor draws again. The viewfinder and the proof reader
 * never stop.
 */
interface EncoderGated {
  /**
   * Stops the encoder's draws and confirms it on the GL thread. False when the GL thread did not confirm it within
   * [com.seazn.capture.engine.core.EncoderGate.CONFIRM_MS]: it is stuck. Off the GL thread only; blocks for that long at
   * most.
   */
  fun shutEncoder(): Boolean
}
