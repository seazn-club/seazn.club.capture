package com.seazn.capture.engine.adapter

import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** N71: the three calls the mic's reader makes on its recording (`AudioRecord` in the glue). */
interface MicRecording {
  /** A blocking read of up to [size] bytes into [pcm] from its position: the bytes read, 0, or AudioRecord's error. */
  fun read(pcm: ByteBuffer, size: Int): Int

  /** `getTimestamp(TIMEBASE_MONOTONIC)` just after a read, or null when it failed. */
  fun stamp(): AudioClock.Stamp?

  fun release()
}

/**
 * N71: the microphone's reader, run on a thread of its own (the glue's `seazn-mic`). It asks its flag before every read
 * and after it ([MicRead]: a read the stop wakes is the stop); stamps each read with [clock] as it lands and puts it in
 * [queue] under [epoch]; pauses one read after an empty read or an error, keeping the error ([failedCode]) until bytes
 * come; and ends on anything thrown, keeping it ([thrown]), so nothing on its thread ever reaches the process's handler
 * (review 1 I2: getTimestamp on a freed recording throws).
 *
 * Its recording's last call is its own (review 1 I1): a release while it still runs hands it the free ([freesOnExit]),
 * which it makes after its last read; once it has ended the free is its caller's. [finish] wakes a pause; the read in
 * flight is the caller's to wake (`AudioRecord.stop`). Per read it allocates the clock's answer, its stamp and the
 * queue's view of [pcm] (review 1 M3), nothing else.
 */
class MicReading(
  private val recording: MicRecording,
  private val plan: MicPlan,
  private val clock: AudioClock,
  private val queue: MicQueue,
  private val epoch: Long,
) : Runnable {
  @Volatile private var reading = true
  private val stopped = CountDownLatch(1)
  private val ended = CountDownLatch(1)
  private val pcm = ByteBuffer.allocateDirect(plan.readBytes)
  private var freeOnExit = false // under this reader's own monitor, with [exited]

  /** AudioRecord's last error, until a read gives bytes again. */
  @Volatile var failedCode: Int? = null
    private set

  /** What ended the reader, when something was thrown. */
  @Volatile var thrown: Throwable? = null
    private set

  @get:Synchronized
  var exited = false
    private set

  /** The stop: the flag falls, so the read in flight ends the reader, and a pause is woken. */
  fun finish() {
    reading = false
    stopped.countDown()
  }

  /** Whether the reader ended within [ms]. */
  fun awaitExit(ms: Long): Boolean = ended.await(ms, TimeUnit.MILLISECONDS)

  /** A release's question: true when the reader still runs and so frees the recording itself as it ends; false when the caller frees it. */
  @Synchronized
  fun freesOnExit(): Boolean {
    if (exited) return false
    freeOnExit = true
    return true
  }

  override fun run() {
    try {
      while (reading) {
        pcm.clear()
        val length = recording.read(pcm, plan.readBytes)
        when (val read = MicRead.of(length, reading)) {
          MicRead.Stop -> break
          MicRead.Idle -> pause()
          is MicRead.Failed -> {
            failedCode = read.code
            pause()
          }
          MicRead.Data -> {
            failedCode = null
            queue.put(epoch, clock.next(length, recording.stamp()), pcm, length)
          }
        }
      }
    } catch (interrupted: InterruptedException) {
      // nothing of ours interrupts it: an interrupt is a stop
    } catch (t: Throwable) {
      thrown = t
    } finally {
      exit()
    }
  }

  private fun pause() {
    stopped.await(plan.pauseMs, TimeUnit.MILLISECONDS)
  }

  @Synchronized
  private fun exit() {
    exited = true
    if (freeOnExit) runCatching { recording.release() }
    ended.countDown()
  }
}

/**
 * N71, review 1 I1: one source's readers, so two never read one recording. A stopped reader is kept until it has ended:
 * a start may go only once it has ([mayStart]), and at a release the recording is freed by its caller only when no reader
 * still runs, else by the reader itself as it ends ([callerFrees]).
 *
 * Re-review m7: a reader that ended on a throw is replaced once a start ([restart], from the encoder's take), and a
 * second throw stands until the next start. Re-review m8: the source's control thread (start, stop, release) and the
 * encoder's (a restart) both reach it, so every change is under this object's monitor; [mayStart]'s wait is outside it,
 * so the encoder's read of [current] never waits on a start.
 */
class MicReaders {
  /** The reader of the recording now, which the encoder's takes ask about its failure. */
  @Volatile var current: MicReading? = null
    private set

  private var stopped: MicReading? = null

  /** A reader has been restarted since the last start: a second throw stands. */
  private var restarted = false

  /** Whether a new reader may start, waiting up to [waitMs] for a stopped one still in its read. */
  fun mayStart(waitMs: Long): Boolean {
    val last =
      synchronized(this) {
        if (current != null) return false
        stopped ?: return true
      }
    if (!last.awaitExit(waitMs)) return false
    synchronized(this) { if (stopped === last) stopped = null }
    return true
  }

  @Synchronized
  fun start(reading: MicReading) {
    check(mayStart(0)) { "A microphone reader is still running" }
    current = reading
    restarted = false
  }

  /**
   * Re-review m7: the current reader ended on a throw and none has been restarted since the start: [make]'s reader
   * replaces it, answered for the caller to run. Null otherwise (none, still running, stopped, ended clean, or restarted
   * once already), and the failure stands.
   */
  @Synchronized
  fun restart(make: () -> MicReading): MicReading? {
    val ended = current ?: return null
    if (restarted || ended.thrown == null) return null // thrown is set only as its run ends
    restarted = true
    return make().also { current = it }
  }

  /** Tells the current reader to stop and keeps it until it ends; it, or null when none ran. */
  @Synchronized
  fun stop(): MicReading? {
    val running = current ?: return null
    running.finish()
    current = null
    stopped = running
    return running
  }

  /** At a release: stops any reader, and answers whether the caller frees the recording (no reader still runs). */
  @Synchronized
  fun callerFrees(): Boolean {
    stop()
    val last = stopped ?: return true
    stopped = null
    return !last.freesOnExit()
  }
}
