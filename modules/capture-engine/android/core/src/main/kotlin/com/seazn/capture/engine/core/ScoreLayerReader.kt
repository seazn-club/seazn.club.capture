package com.seazn.capture.engine.core

/**
 * Sponsor airtime (spec §6.4.2): the score layer, as the session's proof needs it. A port: core never names GL. Android's
 * adapter is the pairing's overlay (`PairingOverlay`, over its [ScoreFrames]), whose proof reader answers each capture
 * through `BridgeCore.scoreLayerPicture`; the JVM host's reads nothing; core tests fake it.
 */
interface ScoreLayerReader {
  /**
   * Scheduler thread: capture the score layer alone on the next camera frame that has its picture, and answer [ticket]
   * once, picture or none. Must return at once; an answer that never comes is the policy's to time out.
   */
  fun read(ticket: Long)

  /** Any thread: the running total of time the score was in the video ([ScoreFrames.inVideoTotalMs]). */
  fun inVideoTotalMs(): Long
}
