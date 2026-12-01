package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.ScoreLayerPicture
import com.seazn.capture.engine.core.ScoreLayerReader

/**
 * Sponsor airtime: the score-layer reader, played. It answers each capture through the core, as the glue's reader does
 * from its own thread: a picture ([Mode.PICTURE]), no picture ([Mode.NONE]), or nothing until the test answers
 * ([Mode.HELD], [answer]). [inVideoMs] is the running in-video total it reports; [throwOnRead] makes every read throw.
 */
class FakeScoreLayer(private val core: () -> BridgeCore) : ScoreLayerReader {
  enum class Mode { PICTURE, NONE, HELD }

  var mode = Mode.PICTURE
  var throwOnRead: Throwable? = null
  @Volatile var inVideoMs = 0L
  val asked = mutableListOf<Long>()

  override fun read(ticket: Long) {
    asked += ticket
    throwOnRead?.let { throw it }
    when (mode) {
      Mode.PICTURE -> answer(ticket, picture = true)
      Mode.NONE -> answer(ticket, picture = false)
      Mode.HELD -> Unit
    }
  }

  override fun inVideoTotalMs(): Long = inVideoMs

  /** The reader's answer to [ticket]: the made-up picture, or none; in the video, timed at 1 ms. */
  fun answer(ticket: Long, picture: Boolean = true) =
    core().scoreLayerPicture(ticket, if (picture) checkNotNull(ScoreLayerPicture.ofScoreLayer(JPEG, 320, 180)) else null, inVideo = true, glMs = if (picture) 1L else null)

  companion object {
    /** A made-up JPEG: the start-of-image marker, then bytes that are no picture of anything. */
    val JPEG: ByteArray = byteArrayOf(0xFF.toByte(), 0xD8.toByte()) + ByteArray(30) { (it * 7).toByte() } + byteArrayOf(0xFF.toByte(), 0xD9.toByte())
  }
}
