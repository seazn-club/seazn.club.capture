package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * N71: the microphone's audio between its own reader and the audio encoder. R-489H: with the mic read on the encoder's
 * input path, a muxer and encoder stalled at a lock left the mic unread for 2.8 s and its audio was lost; now the
 * reader puts every read here and the encoder takes, so a stall downstream waits in this queue instead.
 *
 * A ring of [slots] chunks of [slotBytes], made once (no allocation on either thread after that). [put] takes what
 * [AudioClock] said of a read: a gap's silence first, then the read, each at its own stamp (N66 review M7, which was
 * `SilenceQueue`'s). A full ring drops its OLDEST chunk (the newest audio is the live picture's), and each run of drops
 * until the next take is one gap left unfilled ([takeOverflows]). [take] waits at most its wait for a chunk and gives
 * out one, cut to the room at a whole frame, the rest stamped later by the frames given out. [clear] (a start, a stop)
 * empties the ring and moves the [epoch], so a put from a reader it replaced is refused. Pure: `ByteBuffer` is the
 * JVM's.
 */
class MicQueue(private val slotBytes: Int, slots: Int, private val bytesPerFrame: Int, private val sampleRate: Int) {
  private class Slot(val bytes: ByteArray) {
    var offset = 0
    var length = 0
    var ptsUs = 0L
  }

  private val ring = Array(slots) { Slot(ByteArray(slotBytes)) }
  private val lock = ReentrantLock()
  private val filled = lock.newCondition()
  private var head = 0
  private var size = 0
  private var epoch = 0L
  private var dropping = false
  private var overflows = 0

  /** The ring's epoch now: a reader started now puts under it. */
  fun epoch(): Long = lock.withLock { epoch }

  /** A read of [length] bytes from [pcm]'s position, as [next] stamps it; false, and nothing queued, for an old [epoch]. */
  fun put(epoch: Long, next: AudioClock.Next, pcm: ByteBuffer, length: Int): Boolean =
    lock.withLock {
      if (epoch != this.epoch) return false
      when (next) {
        is AudioClock.Next.Real -> add(pcm, length, next.ptsUs)
        is AudioClock.Next.SilenceFirst -> {
          next.silentPtsUs.forEach { add(null, next.silentBytes, it) }
          add(pcm, length, next.ptsUs)
        }
      }
      filled.signalAll()
      true
    }

  /**
   * The oldest chunk, written into [into] from its position, cut to its room at a whole frame; the position is left at
   * the start and the limit at the end. Its stamp, or null when none came within [waitNanos] or the room holds no frame.
   */
  fun take(into: ByteBuffer, waitNanos: Long): Long? =
    lock.withLock {
      var left = waitNanos
      while (size == 0) {
        if (left <= 0) return null
        left = filled.awaitNanos(left)
      }
      val slot = ring[head]
      val room = into.remaining() - into.remaining() % bytesPerFrame
      val given = minOf(slot.length, room)
      if (given <= 0) return null
      val start = into.position()
      into.put(slot.bytes, slot.offset, given)
      into.limit(start + given)
      into.position(start)
      val ptsUs = slot.ptsUs
      if (given == slot.length) {
        head = (head + 1) % ring.size
        size -= 1
      } else {
        slot.offset += given
        slot.length -= given
        slot.ptsUs += (given / bytesPerFrame).toLong() * 1_000_000L / sampleRate
      }
      dropping = false
      ptsUs
    }

  /** The runs of drops since the last call: each a gap left unfilled. */
  fun takeOverflows(): Int = lock.withLock { overflows.also { overflows = 0 } }

  /** Empties the ring and moves the epoch, which it answers: a start's (its reader puts under it) or a stop's. */
  fun clear(): Long =
    lock.withLock {
      head = 0
      size = 0
      dropping = false
      epoch += 1
      epoch
    }

  /** One chunk at the ring's end: [pcm]'s bytes, or silence when null; the oldest goes when the ring is full. */
  private fun add(pcm: ByteBuffer?, length: Int, ptsUs: Long) {
    if (size == ring.size) {
      head = (head + 1) % ring.size
      size -= 1
      if (!dropping) overflows += 1
      dropping = true
    }
    val slot = ring[(head + size) % ring.size]
    val kept = minOf(length, slotBytes)
    if (pcm == null) slot.bytes.fill(0, 0, kept) else pcm.duplicate().get(slot.bytes, 0, kept)
    slot.offset = 0
    slot.length = kept
    slot.ptsUs = ptsUs
    size += 1
  }
}
