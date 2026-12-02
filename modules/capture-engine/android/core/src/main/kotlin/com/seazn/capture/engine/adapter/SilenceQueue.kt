package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer

/**
 * N66, review M7: the order a gap's buffers are given out in. The read that found the gap is held back; the first
 * silent buffer goes out in its place, then the rest of the silence, then the real read, each at its own stamp
 * ([AudioClock.Next.SilenceFirst]). A start or a stop clears what is held, so no buffer of one recording reaches the
 * next. Pure: `ByteBuffer` is the JVM's. Synchronized: the audio encoder's thread takes, the start and stop clear.
 */
class SilenceQueue {
  /** A buffer to give out without a read: [bytes], or silence when null, of [length] bytes, stamped [ptsUs]. */
  class Held(private val bytes: ByteArray?, private val length: Int, private val ptsUs: Long) {
    /** Written from the buffer's position, cut to the room left; the position is left at the start. The stamp. */
    fun into(buffer: ByteBuffer): Long {
      val start = buffer.position()
      val size = minOf(length, buffer.capacity() - start)
      buffer.limit(start + size)
      buffer.put(bytes ?: ByteArray(size), 0, size)
      buffer.position(start)
      return ptsUs
    }
  }

  private val queue = ArrayDeque<Held>()

  /** The gap's first silent buffer, to give out in place of [real]; the rest of the silence and [real] queue behind. */
  @Synchronized
  fun afterGap(gap: AudioClock.Next.SilenceFirst, real: ByteArray): Held {
    gap.silentPtsUs.drop(1).forEach { queue.addLast(Held(null, gap.silentBytes, it)) }
    queue.addLast(Held(real, real.size, gap.ptsUs))
    return Held(null, gap.silentBytes, gap.silentPtsUs.first())
  }

  /** The next held buffer, or null: then the next buffer is a read. */
  @Synchronized fun take(): Held? = queue.removeFirstOrNull()

  @Synchronized fun clear() = queue.clear()
}
