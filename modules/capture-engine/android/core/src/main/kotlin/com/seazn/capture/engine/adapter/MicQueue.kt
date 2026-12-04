package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry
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
 * until the next take is one gap left unfilled ([takeOverflows]). [take] waits at most its wait for a chunk (the first
 * take after a [clear], its start wait: review 1 I3) and gives out the oldest, cut to the room at a whole frame, the
 * rest stamped later by the frames given out; a room under one frame is a wrong buffer, never "no audio" (review 1 M4),
 * and throws. N74 (R-ZEE5): with a backlog, a take goes on into the room with every chunk that follows on in time from
 * the first (its stamp where the chunks before it end, within [joinToleranceUs]) and answers the first's stamp, so a
 * starved encoder's round trip carries several reads; a chunk that does not follow on (a gap, a drop) starts the next.
 * The takes are counted for a `vendor-log` line a minute ([joinReport]). [clear] (a start, a stop) empties the ring and
 * moves the [epoch], so a put from a reader it replaced is
 * refused, and wakes a take still waiting, which gives nothing (re-review m4). Pure: `ByteBuffer` is the JVM's.
 */
class MicQueue(
  private val slotBytes: Int,
  slots: Int,
  private val bytesPerFrame: Int,
  private val sampleRate: Int,
  /** N74: how far a chunk's stamp may sit from where the chunks before it in a take end, and still follow on. */
  private val joinToleranceUs: Long = JOIN_TOLERANCE_US,
) {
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

  /** No take has waited since the last clear: the next one is a start's. */
  private var starting = true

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
   * the start and the limit at the end. Its stamp, or null when none came within [waitNanos], or [startWaitNanos] for
   * the first take after a clear. A room under one frame throws `IllegalArgumentException`.
   */
  fun take(into: ByteBuffer, waitNanos: Long, startWaitNanos: Long = 0): Long? =
    lock.withLock {
      require(into.remaining() >= bytesPerFrame) { "Input buffer under one frame: ${into.remaining()} bytes" }
      var left = if (starting) maxOf(waitNanos, startWaitNanos) else waitNanos
      starting = false
      val began = epoch
      while (size == 0 || epoch != began) {
        if (left <= 0 || epoch != began) return null // re-review m4: a clear ends a take begun before it
        left = filled.awaitNanos(left)
      }
      val room = into.remaining() - into.remaining() % bytesPerFrame
      val start = into.position()
      val ptsUs = ring[head].ptsUs
      var given = 0
      var reads = 0
      while (size > 0 && given < room && (given == 0 || followsOn(ring[head].ptsUs, ptsUs, given))) {
        given += giveHead(into, room - given)
        reads += 1
      }
      count(reads, if (size > 0 && given < room) kotlin.math.abs(ring[head].ptsUs - (ptsUs + usOf(given))) else null)
      into.limit(start + given)
      into.position(start)
      dropping = false
      ptsUs
    }

  /** N74: whether a chunk stamped [ptsUs] starts where [given] bytes from [firstUs] end, within [joinToleranceUs]. */
  private fun followsOn(ptsUs: Long, firstUs: Long, given: Int): Boolean =
    kotlin.math.abs(ptsUs - (firstUs + usOf(given))) <= joinToleranceUs

  /** The head chunk into [into], up to [room] bytes: a whole chunk leaves the ring, a part is cut and stamped later. */
  private fun giveHead(into: ByteBuffer, room: Int): Int {
    val slot = ring[head]
    val given = minOf(slot.length, room)
    into.put(slot.bytes, slot.offset, given)
    if (given == slot.length) {
      head = (head + 1) % ring.size
      size -= 1
    } else {
      slot.offset += given
      slot.length -= given
      slot.ptsUs += usOf(given)
    }
    return given
  }

  private fun usOf(bytes: Int): Long = (bytes / bytesPerFrame).toLong() * 1_000_000L / sampleRate

  /** The runs of drops since the last call: each a gap left unfilled. */
  fun takeOverflows(): Int = lock.withLock { overflows.also { overflows = 0 } }

  /** Empties the ring and moves the epoch, which it answers: a start's (its reader puts under it) or a stop's. */
  fun clear(): Long =
    lock.withLock {
      head = 0
      size = 0
      dropping = false
      starting = true
      epoch += 1
      filled.signalAll() // re-review m4: a take waiting now gives nothing at once, so a stop never waits behind it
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

  /**
   * N74 (review I2): since the last report, the [takes], the [reads] they carried and the [most] in one, and the chunks
   * that did not follow on: within [NEAR_MISS_US] of their place ([refusedNear], a stamp's jitter past AudioClock's
   * follow-on) or further ([refusedGap], a gap); [worstMissUs] the furthest.
   */
  data class JoinReport(val takes: Int, val reads: Int, val most: Int, val refusedNear: Int, val refusedGap: Int, val worstMissUs: Long) {
    /** The `vendor-log` line's words, read the same on every phone: the mean with a dot, whatever the locale (re-review m-A). */
    fun line(): String =
      "Audio takes: $takes takes, $reads reads, mean ${String.format(java.util.Locale.ROOT, "%.1f", reads.toDouble() / takes)}, most $most; " +
        "refused near $refusedNear, gap $refusedGap, worst miss $worstMissUs us"

    /**
     * N76 (C): the stop's report as the record line the minute's would be (VendorLines' `vendor-log`, warn, [tag]), built
     * here so its glue writer hands it to `CoreCalls.endLine`, which gives it the broadcast's sid: it comes after `ended`.
     */
    fun entry(tag: String): RecordEntry = RecordEntry("vendor-log", listOf("tag" to tag, "message" to line(), "error" to null), "warn")
  }

  private var takes = 0
  private var reads = 0
  private var most = 0
  private var refusedNear = 0
  private var refusedGap = 0
  private var worstMissUs = 0L
  private var minuteFromMs: Long? = null

  /** One take of [given] reads; [missUs], how far the chunk it stopped at sat from its place, or null. */
  private fun count(given: Int, missUs: Long?) {
    takes += 1
    reads += given
    most = maxOf(most, given)
    if (missUs == null) return
    if (missUs <= NEAR_MISS_US) refusedNear += 1 else refusedGap += 1
    worstMissUs = maxOf(worstMissUs, missUs)
  }

  /** At most one report a minute, the first call starting it; none for a minute with no take. */
  fun joinReport(nowMs: Long): JoinReport? =
    lock.withLock {
      val from = minuteFromMs ?: run { minuteFromMs = nowMs; return null }
      if (nowMs - from < REPORT_EVERY_MS) return null
      minuteFromMs = nowMs
      held()
    }

  /** What is counted, at once: a stop says it. The next report's minute starts at its first call. */
  fun joinFlush(): JoinReport? = lock.withLock { held().also { minuteFromMs = null } }

  private fun held(): JoinReport? {
    if (takes == 0) return null
    val report = JoinReport(takes, reads, most, refusedNear, refusedGap, worstMissUs)
    takes = 0
    reads = 0
    most = 0
    refusedNear = 0
    refusedGap = 0
    worstMissUs = 0
    return report
  }

  companion object {
    /**
     * N74: 2 ms, the builder's (the controller's ruling left it open). A chunk that follows on is restamped by
     * the encoder from the take's first stamp, so its audio moves by at most this. AudioClock continues every read
     * whose own stamp is within its [AudioClock.FOLLOW_ON_US] of the previous end (review I1), so what reaches here
     * follows on to a microsecond's rounding (a gap's silence, a cut chunk); a chunk further off is a gap, or a
     * stamp that jittered past AudioClock's bound, and starts the next take.
     */
    const val JOIN_TOLERANCE_US = 2_000L

    /** N74 (review I2): a miss up to this is counted as jitter, past it as a gap (AudioClock fills from 30 ms). */
    const val NEAR_MISS_US = 10_000L

    private const val REPORT_EVERY_MS = 60_000L
  }
}
