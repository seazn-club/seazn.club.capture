package com.seazn.capture.engine.vendor

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.SessionRecord
import com.seazn.capture.engine.core.SrtTarget
import com.seazn.capture.engine.core.Vendored
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.json.JSONObject

/**
 * C6 m-4: the vendor loggers' one rule, written as komuxer's RTMPS client logs (its message quotes the
 * throwable's), into a real [SessionRecord] that holds the stream key, as the engine's does once a
 * session's answer arrives, and wired as EngineHost wires it. Every value is made up.
 */
class VendorLinesTest {
  private val key = "live-made-up-7f3a9c"

  private fun recorded(log: (VendorLines, IOException) -> Unit): List<String> {
    val lines = mutableListOf<String>()
    val record = SessionRecord { lines += it }.apply { protect(listOf(key)) }
    val vendor = VendorLines { level, fields -> record.append(0, RecordEntry("vendor-log", fields.toList(), level)) }
    log(vendor, IOException("publish refused for rtmps://live.example/app/$key"))
    return lines
  }

  @Test
  fun `C6 m-4 a vendor's error and warning reach the record with the key masked, and the throwable by its class alone`() {
    val lines =
      recorded { vendor, failure ->
        vendor.e("RtmpClient", "connect failed: ${failure.message}", failure)
        vendor.w("RtmpClient", "retrying after: ${failure.message}", failure)
      }
    assertEquals(listOf("error", "warn"), lines.map { JSONObject(it).getString("level") }, "each call, once, at its level")
    for (line in lines) {
      val written = JSONObject(line)
      assertFalse(key in line, line)
      assertFalse("publish refused" in written.getString("error"), "the throwable's message is never written: $line")
      assertEquals("vendor-log", written.getString("kind"))
      assertEquals("RtmpClient", written.getString("tag"))
      assertEquals("java.io.IOException", written.getString("error"))
      assertTrue(written.getString("message").endsWith("rtmps://live.example/app/***"), "the key is masked where it stands: $line")
    }
  }

  /**
   * R-SAV6 (stg, 2026-11-26): "Failed to get input buffer" came out with `tag: "***"`. StreamPack 3.2.1's audio encoder
   * tags its lines `AudioEncoder(<hashCode>)` (javap, `MediaCodecEncoder.<init>`), and the parentheses are no plain word,
   * so the scrub masked the tag whole. It is written `AudioEncoder:<hashCode>`; the scrub is unchanged.
   */
  @Test
  fun `StreamPack's audio encoder tag survives as a plain word, its instance kept`() {
    val lines =
      recorded { vendor, _ ->
        vendor.w("AudioEncoder(204331718)", "Failed to get input buffer: IllegalStateException", null)
        vendor.w("AudioEncoder(-1517293)", "Failed to get input buffer: IllegalStateException", null)
      }
    assertEquals(listOf("AudioEncoder:204331718", "AudioEncoder:-1517293"), lines.map { JSONObject(it).getString("tag") })
  }

  @Test
  fun `any other tag is written as it came, and the scrub still masks one that names a secret or is no plain word`() {
    val lines =
      recorded { vendor, _ ->
        vendor.w("VideoEncoder", "m", null)
        vendor.w("AudioEncoder($key)", "m", null)
        vendor.w("Audio Encoder(12)", "m", null)
        vendor.w("AudioEncoder(12)x", "m", null)
      }
    assertEquals(listOf("VideoEncoder", "***", "***", "***"), lines.map { JSONObject(it).getString("tag") })
  }

  @Test
  fun `review of #79 - only AudioEncoder is rewritten - another Word(123) is still masked`() {
    val lines =
      recorded { vendor, _ ->
        vendor.w("VideoEncoder(123)", "m", null)
        vendor.w("Word(123)", "m", null)
        vendor.w("audioencoder(123)", "m", null)
      }
    assertEquals(listOf("***", "***", "***"), lines.map { JSONObject(it).getString("tag") })
  }

  /**
   * F-S4-1: StreamPack 3.2.1 has no public word that the camera device was lost; its `CameraUtils.openCamera`
   * logs it, and only it: `onDisconnected` warns "Camera $id has been disconnected", `onError` errs
   * "Camera $id is in error $error" (the sources). A busy error (1, 2: another app's take) is no loss: N45, it is
   * told apart, as a busy open, since StreamPack can swallow the open it failed (the capture reads it on air only).
   * Any other is a loss. Every line still reaches the record.
   */
  @Test
  fun `F-S4-1 StreamPack's camera loss lines name the camera lost, N45 its busy errors the camera busy, and nothing else does`() {
    val lost = mutableListOf<String>()
    val busy = mutableListOf<String>()
    val written = mutableListOf<String>()
    val vendor = VendorLines(lost::add, busy::add) { _, fields -> written += fields["message"].toString() }
    val rows =
      listOf(
        Triple("w", "Camera 0 has been disconnected", "lost 0"),
        Triple("e", "Camera 1 is in error 4", "lost 1"),
        Triple("e", "Camera 0 is in error 5", "lost 0"),
        Triple("e", "Camera 2 is in error 3", "lost 2"),
        Triple("e", "Camera 0 is in error 1", "busy 0"), // ERROR_CAMERA_IN_USE: another app's hold
        Triple("e", "Camera 3 is in error 2", "busy 3"), // ERROR_MAX_CAMERAS_IN_USE
        Triple("w", "Camera is not streaming", null),
        Triple("e", "Camera capture session closed for camera 0 and outputs []", null),
      )
    var checked = 0
    for ((level, message, expected) in rows) {
      lost.clear()
      busy.clear()
      if (level == "w") vendor.w("CameraUtils", message, null) else vendor.e("CameraUtils", message, null)
      assertEquals(listOfNotNull(expected), lost.map { "lost $it" } + busy.map { "busy $it" }, message)
      checked += 1
    }
    lost.clear()
    busy.clear()
    vendor.w("CameraSource", "Camera 0 has been disconnected", null)
    vendor.e("CameraController", "Camera 0 is in error 2", null)
    assertEquals(emptyList<String>(), lost + busy, "another tag's line is neither")
    assertEquals(rows.size + 2, written.size, "every line reaches the record")
    assertEquals(rows.size, checked, "the sweep's own count")
  }

  /**
   * N71 review 1 M1: a dry mic queue makes StreamPack's audio encoder log the same line ~23 times a second. The first of
   * a run is written; identical ones (level, tag, message, throwable class) within 10 s of it are held; the next one
   * after that is written with `count`, the lines it stands for, itself included, and starts the next 10 s.
   */
  @Test
  fun `re-review m2 a stop or a release says the lines held, each run once, with the count it stands for`() {
    var now = 0L
    val written = mutableListOf<Pair<String, Map<String, Any?>>>()
    val vendor = VendorLines(nowMs = { now }) { level, fields -> written += level to fields }
    repeat(4) { vendor.e("AudioEncoder(1)", "dry", null) }
    vendor.w("Other", "once", IllegalStateException())
    repeat(2) { vendor.w("Third", "twice", null) }
    assertEquals(3, written.size, "each run's first")
    now = 1_000
    vendor.flush()
    assertEquals(5, written.size, "the two runs that held lines, nothing for the run that held none")
    val flushed = written.drop(3).toMap()
    assertEquals(mapOf("tag" to "AudioEncoder:1", "message" to "dry", "error" to null, "count" to 3), flushed["error"], "3 held: the line stands for them")
    assertEquals(mapOf("tag" to "Third", "message" to "twice", "error" to null), flushed["warn"], "1 held: one line, no count")
    vendor.flush()
    assertEquals(5, written.size, "a second flush says nothing new")
    // Review 2 m3: a flush forgets the runs, so the next broadcast's first line is written at its time, alone.
    now = 1_200
    vendor.e("AudioEncoder(1)", "dry", null)
    assertEquals(6, written.size, "the next broadcast's first line, at once")
    assertEquals(null, written.last().second["count"], "standing for itself")
    vendor.e("AudioEncoder(1)", "dry", null)
    assertEquals(6, written.size, "its repeats are held again")
  }

  @Test
  fun `N76 M1 a flush handed a writer says the held runs through it alone, and the plain line hears none`() {
    val plain = mutableListOf<Map<String, Any?>>()
    val ended = mutableListOf<Pair<String, Map<String, Any?>>>()
    val vendor = VendorLines(nowMs = { 0L }) { _, fields -> plain += fields }
    repeat(3) { vendor.w("AudioEncoder(1)", "dry", null) }
    assertEquals(1, plain.size, "the run's first, written at its time")
    vendor.flush { level, fields -> ended += level to fields }
    assertEquals(1, plain.size, "the held lines are the broadcast's, through its writer")
    val expected: List<Pair<String, Map<String, Any?>>> = listOf("warn" to mapOf("tag" to "AudioEncoder:1", "message" to "dry", "error" to null, "count" to 2))
    assertEquals(expected, ended)
  }

  @Test
  fun `re-review m5 the runs kept are bounded once their windows end`() {
    var now = 0L
    val vendor = VendorLines(nowMs = { now }) { _, _ -> }
    for (i in 0 until 1_000) {
      now = i * 11_000L
      vendor.e("T", "line $i", null)
    }
    assertTrue(vendor.trackedRuns() <= 65, "ended runs with nothing held are forgotten: ${vendor.trackedRuns()}")
    for (i in 0 until 200) {
      vendor.e("T", "burst $i", null)
      vendor.e("T", "burst $i", null)
    }
    assertTrue(vendor.trackedRuns() > 200, "runs still holding lines are kept until said")
    vendor.flush()
    now += 11_000
    vendor.e("T", "after", null)
    assertTrue(vendor.trackedRuns() <= 65, "a flush says them, and they go: ${vendor.trackedRuns()}")
  }

  @Test
  fun `N71 M1 identical lines within 10 s are one line, then one with their count`() {
    var now = 0L
    val lines = mutableListOf<String>()
    val record = SessionRecord { lines += it }
    val vendor = VendorLines(nowMs = { now }) { level, fields -> record.append(0, RecordEntry("vendor-log", fields.toList(), level)) }
    val dry = "Failed to get input buffer: java.lang.IllegalStateException: No microphone audio within two reads"
    for (step in 0 until 230) {
      now = step * 43L // 9.89 s of takes
      vendor.e("AudioEncoder(204331718)", dry, null)
    }
    assertEquals(1, lines.size, "the first, alone")
    assertTrue(JSONObject(lines.single()).isNull("count"), "a line that stands for itself carries no count")
    now = 10_000
    vendor.e("AudioEncoder(204331718)", dry, null)
    assertEquals(2, lines.size)
    assertEquals(230, JSONObject(lines.last()).getInt("count"), "229 held and itself")
    assertEquals(dry, JSONObject(lines.last()).getString("message"))
    now = 10_043
    vendor.e("AudioEncoder(204331718)", dry, null)
    assertEquals(2, lines.size, "the next 10 s counts from that line")
  }

  @Test
  fun `N71 M1 another level, tag, message or throwable is a run of its own`() {
    val written = mutableListOf<Map<String, Any?>>()
    val vendor = VendorLines(nowMs = { 0L }) { _, fields -> written += fields }
    vendor.e("T", "m", null)
    vendor.w("T", "m", null)
    vendor.e("U", "m", null)
    vendor.e("T", "n", null)
    vendor.e("T", "m", IllegalStateException())
    vendor.e("T", "m", null)
    assertEquals(5, written.size, "the last repeats the first within 10 s: held")
  }

  @Test
  fun `N71 M1 many distinct lines never forget a run still in its window`() {
    val written = mutableListOf<Map<String, Any?>>()
    val vendor = VendorLines(nowMs = { 0L }) { _, fields -> written += fields }
    for (i in 0 until 70) vendor.e("T", "line $i", null)
    vendor.e("T", "line 69", null)
    vendor.e("T", "line 0", null)
    assertEquals(70, written.size, "both repeats held: only ended runs with nothing held are forgotten")
  }

  @Test
  fun `N71 M1 a held camera line still names the camera lost`() {
    val lost = mutableListOf<String>()
    val written = mutableListOf<String>()
    val vendor = VendorLines(lost::add, {}, nowMs = { 0L }) { _, fields -> written += fields["message"].toString() }
    vendor.w("CameraUtils", "Camera 0 has been disconnected", null)
    vendor.w("CameraUtils", "Camera 0 has been disconnected", null)
    assertEquals(listOf("0", "0"), lost, "every loss is told, written or held")
    assertEquals(1, written.size)
  }

  @Test
  fun `C6 m-4 a call with no throwable writes no error`() {
    val lines = recorded { vendor, _ -> vendor.w("RtmpClient", "slow ack", null) }
    assertEquals(1, lines.size)
    assertTrue(JSONObject(lines.single()).isNull("error"), lines.single())
  }

  /**
   * Batch 11, Q4 of the web's record design: SRT's stream id and passphrase quoted in a vendor's message, written
   * into a record that holds them as the engine does once a session's answer arrives (Engine.kt: the descriptor's
   * secrets, its stream id kept out of URLs only), are masked where they stand, in either spelling of `streamid`.
   * What the record writes then trips no S3, the contract's own pattern (contracts/capture-record.v1.json), which
   * the same words unmasked do. Every value is made up.
   */
  @Test
  fun `Q4 a vendor message quoting SRT's stream id and passphrase is masked in place and trips no S3`() {
    val streamId = "0123456789abcdef0123456789abcdef"
    val passphrase = "made-up-passphrase-77"
    val lines = mutableListOf<String>()
    val record = SessionRecord { lines += it }
    record.protect(listOf(passphrase, streamId), notInUrls = listOf(streamId))
    val vendor = VendorLines { level, fields -> record.append(0, RecordEntry("vendor-log", fields.toList(), level)) }
    vendor.e("SrtSink", "handshake rejected: srt://h:1?streamid=$streamId&passphrase=$passphrase", null)
    vendor.w("SrtSink", "streamId=$streamId refused (streamid $streamId)", null)
    val messages = lines.map { JSONObject(it).getString("message") }
    val masked =
      listOf("handshake rejected: srt://h:1?streamid=***&passphrase=***", "streamId=*** refused (streamid ***)")
    assertEquals(masked, messages)
    val defs = JSONObject(Vendored.text("capture-record.v1.json")).getJSONObject("\$defs")
    val s3 = Regex(defs.getJSONObject("secretS3").getString("pattern"))
    for (line in lines) {
      assertFalse(streamId in line || passphrase in line, line)
      assertFalse(s3.containsMatchIn(JSONObject(line).getString("message")), line)
    }
    assertTrue(s3.containsMatchIn("streamId=$streamId refused"), "unmasked, S3 sees it: the rule is live")
  }

  /**
   * Batch 11, Q4's second minor: `SrtTarget.toString()` prints `streamId=<32 chars>`, which S3 reads as a pair. No
   * writer formats a target into text (the batch 11 answers list every text-key writer), and a target handed to the
   * record as a value is masked whole, never written as its toString.
   */
  @Test
  fun `Q4 a target handed to the record as a value is masked whole, never its toString`() {
    val lines = mutableListOf<String>()
    val target = SrtTarget("srt://h:1", "0123456789abcdef0123456789abcdef", "made-up-passphrase-77", 120)
    assertTrue("streamId=<32 chars>" in target.toString(), "the form the web's S3 would refuse")
    SessionRecord { lines += it }.append(0, RecordEntry("engine-error", listOf("message" to target)))
    assertEquals("***", JSONObject(lines.single()).getString("message"), lines.single())
  }
}
