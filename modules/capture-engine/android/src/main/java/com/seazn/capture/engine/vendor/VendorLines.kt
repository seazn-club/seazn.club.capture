package com.seazn.capture.engine.vendor

/**
 * The one rule both vendor loggers follow (CD30, C6 m-4): StreamPack's (`VendorLogger`) and komuxer's,
 * its RTMPS client's (`KomuxerVendorLogger`), each replaced so nothing reaches logcat, in any build.
 * Warnings and errors go to the session record as `vendor-log` lines, where `message` is a text key and
 * so masked by value; the throwable is its class name only, because a vendor message can quote a URL
 * holding a stream key, and komuxer's own logger writes `Throwable.getMessage`. Each adapter drops the
 * rest (info, verbose, debug).
 *
 * Device session 4, F-S4-1: StreamPack 3.2.1 has no public word that the camera device was lost; its
 * `CameraUtils.openCamera` logs it, and only it (the sources): `onDisconnected` warns "Camera $id has been
 * disconnected", `onError` errs "Camera $id is in error $error". Each is told to [cameraLost] with the camera's
 * id, after its line. A busy error, another app's take, is no loss: N45, it is told to [busyOpen], because StreamPack
 * can swallow the open it failed (a start's or a reopen's: "Error to add target stream", and it carries on).
 *
 * Imports nothing, so core's tests run it into a real record.
 */
class VendorLines(
  private val cameraLost: (id: String) -> Unit = {},
  private val busyOpen: (id: String) -> Unit = {},
  /** The monotonic clock in ms, for [REPEAT_WINDOW_MS]. */
  private val nowMs: () -> Long = { System.nanoTime() / 1_000_000 },
  private val line: (level: String, fields: Map<String, Any?>) -> Unit,
) {
  /** One run of identical lines: its line, when it was last written, and those held since. */
  private class Run(val level: String, val fields: Map<String, Any?>, var writtenAtMs: Long, var held: Int)

  private val runs = HashMap<String, Run>()

  /**
   * Re-review m2: a stop or a release says every run's held lines now, as one line with the `count` they stand for (none
   * for one), so a run's count is its broadcast's, never a later one's. Review 2 m3: then every run is forgotten, so the
   * next broadcast's first line of each is written at once. N76 review M1: a stop's flush comes after the machine's
   * `ended`, so the capture hands its own [write], which names the broadcast's sid; the default is the plain line.
   */
  fun flush(write: (level: String, fields: Map<String, Any?>) -> Unit = line) {
    val said = synchronized(this) {
      val held = runs.values.filter { it.held > 0 }.map { run -> run.level to if (run.held > 1) run.fields + ("count" to run.held) else run.fields }
      runs.clear() // review 2 m3: the next broadcast's first line is written at its time
      held
    }
    said.forEach { (level, fields) -> write(level, fields) }
  }

  /** Re-review m5: the runs kept, for the bound's test. */
  @Synchronized
  internal fun trackedRuns(): Int = runs.size

  fun e(tag: String, message: String, tr: Throwable?) = forward("error", tag, message, tr)

  fun w(tag: String, message: String, tr: Throwable?) = forward("warn", tag, message, tr)

  private fun forward(level: String, tag: String, message: String, tr: Throwable?) {
    val error = tr?.javaClass?.name
    val fields = mapOf("tag" to plainTag(tag), "message" to message, "error" to error)
    admit(listOf(level, tag, message, error).joinToString("\u0000"), level, fields)?.let { count ->
      line(level, if (count > 1) fields + ("count" to count) else fields)
    }
    if (tag == CAMERA_UTILS) camera(message)
  }

  /**
   * N71 review 1 M1: a run of identical lines (level, tag, message, throwable class) is written once per
   * [REPEAT_WINDOW_MS]: the first at once, the rest held, and the first after the window with `count`, the lines it
   * stands for, itself included. Null holds this one. Lines held at a run's end are said by the next stop's or
   * release's [flush] (re-review m2).
   */
  @Synchronized
  private fun admit(key: String, level: String, fields: Map<String, Any?>): Int? {
    val now = nowMs()
    val run = runs[key]
    if (run != null && now - run.writtenAtMs < REPEAT_WINDOW_MS) {
      run.held += 1
      return null
    }
    val count = (run?.held ?: 0) + 1
    runs[key] = Run(level, fields, now, 0)
    if (runs.size > MAX_RUNS) runs.entries.removeAll { it.key != key && now - it.value.writtenAtMs >= REPEAT_WINDOW_MS && it.value.held == 0 }
    return count
  }

  /**
   * R-SAV6 (stg, 2026-11-26): StreamPack's audio encoder tags its lines `AudioEncoder(<hashCode>)` (javap of 3.2.1,
   * `MediaCodecEncoder.<init>`: "VideoEncoder" for video, the hash for audio), which is no plain word, so the record's
   * scrub masked it whole. It is written `AudioEncoder:<hashCode>`. Only that literal shape is rewritten (review of #79),
   * StreamPack's own construction with nothing of ours in it; any other tag, `Word(123)` included, goes as it came, and
   * the scrub, unchanged, still judges what is written.
   */
  private fun plainTag(tag: String): String = AUDIO_ENCODER_TAG.matchEntire(tag)?.let { "AudioEncoder:${it.groupValues[1]}" } ?: tag

  private fun camera(message: String) {
    DISCONNECTED.matchEntire(message)?.let { return cameraLost(it.groupValues[1]) }
    val error = IN_ERROR.matchEntire(message) ?: return
    val id = error.groupValues[1]
    if (error.groupValues[2].toIntOrNull() in BUSY_ERRORS) busyOpen(id) else cameraLost(id)
  }

  private companion object {
    /**
     * The StreamPack whose `CameraUtils.openCamera` lines [DISCONNECTED] and [IN_ERROR] were read from (re-review 3
     * m1). A bump re-reads them and moves this; GlueRulesTest holds it to build.gradle's strict pin.
     */
    const val STREAMPACK = "3.2.1"
    const val CAMERA_UTILS = "CameraUtils"
    const val REPEAT_WINDOW_MS = 10_000L

    /** Runs kept before ended ones with nothing held are forgotten: a vendor's distinct lines are few. */
    const val MAX_RUNS = 64
    val DISCONNECTED = Regex("Camera (\\S+) has been disconnected")
    val IN_ERROR = Regex("Camera (\\S+) is in error (\\d+)")

    /** StreamPack's `AudioEncoder(<hashCode>)`, literally. ASCII digits spelled out, as the scrub's plain word is. */
    val AUDIO_ENCODER_TAG = Regex("AudioEncoder\\((-?[0-9]{1,10})\\)")

    /** `CameraDevice.StateCallback`'s ERROR_CAMERA_IN_USE and ERROR_MAX_CAMERAS_IN_USE (javap, android-36's android.jar). */
    val BUSY_ERRORS = setOf(1, 2)
  }
}
