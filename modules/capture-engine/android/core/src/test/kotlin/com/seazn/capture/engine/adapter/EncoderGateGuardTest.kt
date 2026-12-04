package com.seazn.capture.engine.adapter

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N64 (b): the encoder gate is wired where JVM tests cannot run it (the processor and the adapter are Android), so its
 * places are read from the sources: the processor draws a camera frame into an encoder output only through the gate,
 * the viewfinder's draw never reads it, a new encoder surface opens it, and its confirm is a post on the processor's own
 * GL thread; the adapter shuts it before a stream that is streaming is stopped, in a stop and in a release, and only
 * then. What the gate does is [com.seazn.capture.engine.core.EncoderGateTest]'s.
 */
class EncoderGateGuardTest {
  private val glue = File(System.getProperty("capture.glue") ?: error("capture.glue is not set: run through Gradle"))
  private val processor = File(glue, "main/java/com/seazn/capture/engine/overlay/OverlayProcessor.kt").readText()
  private val adapter = File(glue, "main/java/com/seazn/capture/engine/capture/StreamerAdapter.kt").readText()

  /** The body of the function whose declaration starts with [head], up to its closing brace at [indent]. */
  private fun body(text: String, head: String, indent: String): String {
    val from = text.indexOf(head)
    assertTrue(from >= 0, "no `$head`")
    val to = text.indexOf("\n$indent}\n", from)
    assertTrue(to > from, "no end for `$head`")
    return text.substring(from, to)
  }

  private fun processorFun(head: String) = body(processor, head, "    ")

  private fun partsFun(head: String) = body(adapter, head, "    ")

  @Test
  fun `a camera frame goes into an encoder output only through the gate, the proof's in-video fact too`() {
    val frame = processorFun("override fun onFrameAvailable(")
    assertTrue("if (encoderGate.drawsEncoder(it.isStreaming())) {" in frame, "the encoder's draw is gated")
    assertFalse("if (it.isStreaming()) {" in frame, "no ungated draw is left")
    assertEquals(1, Regex("""renderer\.render\(""").findAll(frame).count(), "one draw, the gated one")
    assertTrue("encoderGate.drawsEncoder(isStreaming())" in frame, "the score is in the video only while the gate is open")
  }

  @Test
  fun `the viewfinder's draw never reads the gate, and the proof reader goes on`() {
    val preview = processorFun("private fun onPreviewFrame(")
    assertTrue("renderer.render(" in preview, "the viewfinder still draws")
    assertFalse("encoderGate" in preview, "the operator's picture is never gated")
    val frame = processorFun("override fun onFrameAvailable(")
    assertTrue("proofFrame(quad," in frame, "the proof reader is still told each frame")
  }

  @Test
  fun `a new encoder surface opens the gate, after it is registered - by its surface, so a re-add opens nothing`() {
    val add = processorFun("override fun addOutputSurface(")
    val registered = add.indexOf("surfaceOutputs.add(surfaceOutput)")
    val opened = add.indexOf("encoderGate.added(surfaceOutput.targetSurface)")
    assertTrue(registered >= 0 && opened > registered, "opened once the new surface is the processor's")
    assertTrue(add.indexOf("Surface already added") > opened, "a surface already held opens nothing")
  }

  @Test
  fun `the confirm is a post on the processor's own GL thread`() {
    val shut = processorFun("override fun shutEncoder(")
    assertTrue("encoderGate.shut { glHandler.post(it) }" in shut)
  }

  /**
   * Review minor 8: the adapter asks only the processor its streamer holds, before that streamer's release, so no answer
   * for a released processor is needed; a guard that called one confirmed would say so of a GL thread stuck before its
   * release ran (the release is a post on that thread).
   */
  @Test
  fun `the shut never answers confirmed without the GL thread's word`() {
    val line = processor.lines().single { "override fun shutEncoder(" in it }
    assertEquals("    override fun shutEncoder(): GateConfirm = encoderGate.shut { glHandler.post(it) }", line)
  }

  @Test
  fun `the adapter shuts the gate before it stops a stream, in a stop and in a release, and only while it streams`() {
    for (head in listOf("private suspend fun stopStreamer(", "private suspend fun releaseStreamer(")) {
      val part = partsFun(head)
      val shut = part.indexOf("gateEncoder(held)")
      val stop = part.indexOf("held.stopStream()")
      assertTrue(shut >= 0 && stop > shut, "$head: the gate before the stop")
    }
    val gate = partsFun("private fun gateEncoder(")
    val streaming = gate.indexOf("if (!held.isStreamingFlow.value) return null")
    val asked = gate.indexOf("shutEncoder()")
    assertTrue(streaming >= 0 && asked > streaming, "a stream not streaming resets no encoder and adds no surface: never shut")
    assertTrue("held.videoInput.processor as? EncoderGated" in gate, "the processor the streamer holds now")
  }

  /**
   * Review minor 1 and its re-review: StreamPack's own stop when the endpoint closes is gated too, closed at once,
   * unconfirmed, only while the stream streams, through the processor the streamer holds. Nothing reopens it but the
   * reset's new surface (`EncoderGate.added`). The streamer's `isStreamingFlow` is the pipeline's
   * (`SingleStreamerImpl.kt:111`), which drops when the camera input stops (`onStopStream`, `StreamerPipeline`'s
   * `stopStreamInputsIfNeededUnsafe`), before the encoder's flush (`EncodingPipelineOutput.stopStreamUnsafe`:
   * `onStopStream`, then `stopStreamElements`): an opener on it reopened the gate through the window it covers, and over
   * a stop of ours that overlapped it.
   */
  @Test
  fun `an endpoint that closes on its own closes the gate, and only the reset's new surface opens it`() {
    val closed = partsFun("override suspend fun endpointClosed(")
    val heard = closed.indexOf("held.endpoint.isOpenFlow.first { open -> !open }")
    assertTrue(heard >= 0 && closed.indexOf("shutOnSelfStop(held)") > heard, "once the close is heard")
    val self = partsFun("private fun shutOnSelfStop(")
    val streaming = self.indexOf("if (!held.isStreamingFlow.value) return")
    val gated = self.indexOf("held.videoInput.processor as? EncoderGated ?: return")
    val shut = self.indexOf("gated.closeEncoder()")
    assertTrue(streaming >= 0 && gated > streaming && shut > gated, "only a stream that streams, through its own processor: $self")
    assertEquals(1, Regex("""isStreamingFlow""").findAll(self).count(), "the streaming flag read once, before the close, never awaited: $self")
    assertFalse("openEncoder" in self || "scope.launch" in self, "no opener: the reset's new surface opens it: $self")
    assertFalse("shutEncoder()" in self, "nothing waits for a confirm")
    assertTrue("override fun closeEncoder() = encoderGate.close { glHandler.post(it) }" in processor, "its marker on the GL thread")
    assertFalse("openEncoder" in processor, "the processor has no opener either")
  }

  /** Review minor 2: the stop's answer is the confirm read after the stop and the close, so a slow GL thread is not stuck. */
  @Test
  fun `the stop reads the confirm after the stop and the close, not at its bound`() {
    val stop = partsFun("private suspend fun stopStreamer(")
    val closed = stop.indexOf("quietly(\"close\") { held.close() }")
    val read = stop.indexOf("return StopGate.of(gate)")
    assertTrue(closed >= 0 && read > closed, "read once the close is done")
    val shut = "val gate = gateEncoder(held)"
    assertEquals(1, Regex("""\bgate\b""").findAll(stop.substring(stop.indexOf(shut) + shut.length)).count(), "read once, there")
  }
}
