package com.seazn.capture.engine.adapter

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N76: the keyframe asks and the end-of-broadcast lines are wired where JVM tests cannot run them (StreamPack and the
 * activity are Android), so their places are read from the sources. What the run asks and when is CaptureRunKeyFrameTest's;
 * the sid an end line carries is BridgeCoreEndLineTest's; the lines' words are KeyFramesTest's, SrtDrainTest's and
 * MicQueueJoinTest's. The inert seam (AGENTS §13) is what this guards: each rule reaches the phone.
 */
class KeyFrameGuardTest {
  private val glue = File(System.getProperty("capture.glue") ?: error("capture.glue is not set: run through Gradle"))

  private fun source(path: String) = File(glue, "main/java/com/seazn/capture/engine/$path").readText()

  /** The body of the function whose declaration starts with [head], up to its closing brace at [indent]. */
  private fun body(text: String, head: String, indent: String): String {
    val from = text.indexOf(head)
    assertTrue(from >= 0, "no `$head`")
    val to = text.indexOf("\n$indent}\n", from)
    assertTrue(to > from, "no end for `$head`")
    return text.substring(from, to)
  }

  private val adapter = source("capture/StreamerAdapter.kt")

  @Test
  fun `the ask is StreamPack's requestKeyFrame on the held encoder, its mark read first, and a refusal is no keyframe`() {
    val ask = body(adapter, "override fun askKeyFrame(): Long?", "    ")
    assertTrue("val encoder = current.value?.videoEncoder ?: return null" in ask, ask)
    val mark = ask.indexOf("val mark = keyFrames.value")
    val asked = ask.indexOf("encoder.requestKeyFrame()")
    assertTrue(mark in 0 until asked, "the count before the ask, so its own keyframe is past the mark: $ask")
    assertTrue(Regex("""try \{\s+encoder\.requestKeyFrame\(\)\s+mark\s+\} catch \(e: Exception\) \{\s+null\s+\}""").containsMatchIn(ask), "never thrown on the run's queue: $ask")
    val written = body(adapter, "override suspend fun keyFrameWritten(mark: Long)", "    ")
    assertTrue("keyFrames.first { KeyFrames.past(it, mark) }" in written, "review M3: core's rule, KeyFramesTest's: $written")
  }

  @Test
  fun `each video keyframe is counted once it was written past the endpoint`() {
    assertTrue("private val keyFrames = MutableStateFlow(0L)" in adapter)
    assertTrue("CaptureEndpointFactory(tally, sink, RtmpDispatcher.create(), clock, SERVICE, encoder) { keyFrames.update { it + 1 } }" in adapter)
    assertTrue("return CountingEndpoint(RoutingEndpoint(srt, rtmpEndpoint), tally, clock, encoder, keyFrameWritten)" in source("endpoints/CaptureEndpointFactory.kt"))
    val write = body(source("endpoints/CountingEndpoint.kt"), "override suspend fun write(", "  ")
    val key = write.indexOf("val key = video && frame.isKeyFrame")
    val wrote = write.indexOf("tapThenWrite(")
    val told = write.indexOf("if (key) keyFrameWritten()")
    assertTrue(key in 0 until wrote && wrote < told, "read before the write closes the frame, told after it returned: $write")
  }

  @Test
  fun `the drain's outcome is one line about the broadcast, after the close`() {
    val sink = source("srt/SeaznSrtSink.kt")
    val drained = body(sink, "private suspend fun drainThenClose(", "  ")
    val close = drained.indexOf("held.close()")
    val said = drained.indexOf("endLine(outcome.entry())")
    assertTrue(close in 0 until said, drained)
    assertFalse("not drained" in drained, "the vendor-log line the release build never showed is gone: $drained")
    val closing = body(sink, "override suspend fun close()", "  ")
    assertTrue(closing.indexOf("val said = drainLine") in 0 until closing.indexOf("drainNext = false"), "the Stop's writer, read with its flag: $closing")
    assertTrue("drains.launch { drainThenClose(checkNotNull(held), said) }" in closing, closing)
    val set = body(sink, "fun drainNextClose(on: Boolean, endLine: (RecordEntry) -> Unit = {})", "  ")
    assertTrue("drainLine = endLine" in set, set)
    val stop = body(adapter, "private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit)", "    ")
    assertTrue("sink.drainNextClose(drain, end)" in stop, "the drain says its outcome through the Stop's writer: $stop")
  }

  @Test
  fun `review M1 M2 a stop's and a release's held vendor lines and mic flush go through the writer taken as it began`() {
    assertTrue("override suspend fun stop(drain: Boolean, end: (RecordEntry) -> Unit): StopGate = ending.within(end) { stopStreamer(drain, end) }" in adapter, "the whole stop, StreamPack's mic flush inside it, within the Stop's writer")
    assertTrue("flushVendor(end)" in body(adapter, "private suspend fun stopStreamer(drain: Boolean, end: (RecordEntry) -> Unit)", "    "))
    val release = body(adapter, "override suspend fun release()", "    ")
    assertTrue(Regex("""val end = calls\.endWriter\(\)[^\n]*\n\s+ending\.within\(end\) \{ releaseStreamer\(end\) \}""").containsMatchIn(release), release)
    assertTrue("flushVendor(end)" in body(adapter, "private suspend fun releaseStreamer(end: (RecordEntry) -> Unit)", "    "))
    assertTrue("private fun flushVendor(end: (RecordEntry) -> Unit) = vendorFlush { level, fields -> end(RecordEntry(\"vendor-log\", fields.toList(), level)) }" in adapter)
    assertTrue("private val ending = EndingLines(calls)" in adapter, "review N1: no writer kept past its stop (EndingLinesTest)")
    assertFalse(Regex("""var ending\b""").containsMatchIn(adapter), "no second, sticky writer")
    assertTrue("said.forEach { (level, fields) -> write(level, fields) }" in source("vendor/VendorLines.kt"))
  }

  @Test
  fun `a stop's mic lines are lines about the broadcast`() {
    val mic = source("capture/ClockedMicSource.kt")
    val flush = body(mic, "private fun flushGaps()", "  ")
    assertTrue("clock.flush(SystemClock.elapsedRealtime())?.let { endLine(gapEntry(it)) }" in flush, flush)
    assertTrue("queue?.joinFlush()?.let { endLine(it.entry(TAG)) }" in flush, flush)
    assertEquals(1, Regex("""\bflushGaps\(\)""").findAll(body(mic, "override suspend fun stopStream()", "  ")).count(), "a stop flushes")
    assertEquals(1, Regex("""\bflushGaps\(\)""").findAll(body(mic, "override fun release()", "  ")).count(), "a release flushes")
    assertTrue("ClockedMicSource.Factory(calls.line, ending::write)" in adapter)
  }

  @Test
  fun `every transition reaches the capture beside the machine, and the end lines reach BridgeCore`() {
    val receiver = body(source("watch/TransitionWatch.kt"), "override fun onReceive(", "    ")
    assertTrue(Regex("""report\(Input\.Transitioned\(transition\)\)\s+heard\(transition\)""").containsMatchIn(receiver), receiver)
    val host = source("EngineHost.kt")
    assertTrue("TransitionWatch(app, report, toCore, capture::transitioned).start()" in host)
    assertTrue("held.capture.transitioned(transition)" in body(host, "fun focus(gained: Boolean)", "  "))
    assertTrue("endSid = { core().endSid() }," in host)
    assertTrue("sidLine = { entry, sid -> core().endLine(entry, sid) }," in host)
    assertTrue("override fun transitioned(transition: Transition) = run.transitioned(transition)" in adapter)
  }
}
