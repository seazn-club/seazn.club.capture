package com.seazn.capture.engine.core

/**
 * A sponsor proof's picture: the score layer alone, as a JPEG (sponsor airtime spec §6.4, §7.2; decisions 2 and 4). It
 * is made only from the overlay texture, never a camera pixel, the screen or this app's UI, so its one factory
 * [ofScoreLayer] is called from `OverlayProofReader.kt` alone (Task 5's source test) and the constructor is private.
 *
 * It lives in memory only. [toString] prints the size and the dimensions, never a byte, so a picture interpolated into
 * a log, an error or a record line says nothing of what it shows.
 */
class ScoreLayerPicture private constructor(val jpeg: ByteArray, val width: Int, val height: Int) {
  override fun toString(): String = "ScoreLayerPicture(${jpeg.size} bytes, ${width}x$height)"

  companion object {
    /** capture-sponsor-proof.v1's bounds: at most 64 KiB decoded and 640 × 360. */
    const val MAX_BYTES = 65_536
    const val MAX_WIDTH = 640
    const val MAX_HEIGHT = 360

    /**
     * The picture, a copy of [jpeg]'s bytes, or null when it breaks a bound the server holds it to: empty or over
     * [MAX_BYTES], a side of 0 or past [MAX_WIDTH] × [MAX_HEIGHT], or bytes that do not start with JPEG's `FF D8`.
     */
    internal fun ofScoreLayer(jpeg: ByteArray, width: Int, height: Int): ScoreLayerPicture? {
      if (jpeg.size !in SOI.size..MAX_BYTES) return null
      if (width !in 1..MAX_WIDTH || height !in 1..MAX_HEIGHT) return null
      if (jpeg[0] != SOI[0] || jpeg[1] != SOI[1]) return null
      return ScoreLayerPicture(jpeg.copyOf(), width, height)
    }

    /** JPEG's start-of-image marker. */
    private val SOI = byteArrayOf(0xFF.toByte(), 0xD8.toByte())
  }
}
