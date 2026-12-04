package com.seazn.capture.engine.adapter

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * RootEncoder copy, item 3 (N70): the repeats are wired where JVM tests cannot run them (the processor is Android), so
 * their places are read from the sources. The processor ticks on its own GL thread's handler, never the codecs' looper
 * (N66); a repeat goes into an encoder output only through the N64 gate, never onto the viewfinder or into the proof's
 * frame facts; each one drawn is counted in the frame tally the stall watch reads; and the repeats forget at a source
 * swap, a new encoder, a shut gate and the release. What the repeats do is [com.seazn.capture.engine.core.FrameRepeatsTest]'s,
 * what the tally reads [FrameTallyTest]'s. Whether a repeat reaches viewers as a held picture is device-only.
 */
class FrameRepeatsGuardTest {
  private val glue = File(System.getProperty("capture.glue") ?: error("capture.glue is not set: run through Gradle"))
  private val processor = File(glue, "main/java/com/seazn/capture/engine/overlay/OverlayProcessor.kt").readText()
  private val factory = File(glue, "main/java/com/seazn/capture/engine/overlay/OverlayProcessorFactory.kt").readText()

  /** The body of the processor's function whose declaration starts with [head], up to its closing brace. */
  private fun processorFun(head: String): String {
    val from = processor.indexOf(head)
    assertTrue(from >= 0, "no `$head`")
    val to = processor.indexOf("\n    }\n", from)
    assertTrue(to > from, "no end for `$head`")
    return processor.substring(from, to)
  }

  @Test
  fun `a camera frame arms the repeats, and one stamped behind a repeat is not drawn into the encoder`() {
    val frame = processorFun("override fun onFrameAvailable(")
    assertTrue("val fresh = repeats.camera(SystemClock.uptimeMillis(), ptsNs)" in frame)
    assertTrue("if (!fresh) return@forEach" in frame, "the encoder's timestamps only move forward")
    assertTrue("postRepeat(FrameRepeats.QUIET_MS)" in frame, "the quiet wait starts at each camera frame")
    assertTrue(Regex("""renderer\.render\(\s*ptsNs,""").containsMatchIn(frame), "the camera's draw is stamped as the repeats judged it")
    // Review 1, m6: a frame not drawn into the encoder is no airtime.
    val proof = frame.substringAfter("proofFrame(quad,").substringBefore("\n")
    assertTrue("fresh &&" in proof, "in video only when fresh: $proof")
  }

  @Test
  fun `the tick runs on the GL thread's handler, one at a time, and stops at the release`() {
    val post = processorFun("private fun postRepeat(")
    assertTrue("if (!repeatPosted) repeatPosted = glHandler.postDelayed(repeatTick, inMs)" in post)
    assertEquals(1, Regex("""postDelayed\(""").findAll(processor).count(), "the tick is the only delayed post")
    val stop = processorFun("private fun stopRepeats(")
    assertTrue("glHandler.removeCallbacks(repeatTick)" in stop && "repeats.forget()" in stop)
    val release = processorFun("private fun checkReadyToRelease(")
    assertTrue(release.indexOf("stopRepeats()") in 0 until release.indexOf("renderer.release()"), "before the renderer goes")
  }

  @Test
  fun `a repeat goes into an encoder output only through the gate, never the viewfinder or the proof`() {
    val repeat = processorFun("private fun drawRepeat(")
    assertTrue("if (encoderGate.drawsEncoder(it.isStreaming())) {" in repeat, "the repeat's draw is gated")
    assertEquals(1, Regex("""renderer\.render\(""").findAll(repeat).count(), "one draw, the gated one")
    assertTrue("renderer.render(ptsNs, surfaceOutputMatrix, it.targetSurface," in repeat, "into the encoder's surface, stamped")
    assertFalse("proofFrame" in repeat || "frames." in repeat, "R3-2: no airtime from a held picture")
    assertFalse("viewfinder" in repeat, "R3-3: the operator sees the camera's real state")
    assertFalse("repeats" in processorFun("private fun onPreviewFrame("), "the viewfinder's draw knows nothing of repeats")
  }

  @Test
  fun `each repeat drawn is counted once for the stall watch, and the tally is the processor's`() {
    val repeat = processorFun("private fun drawRepeat(")
    assertTrue(Regex("""if \(drawn\) \{\s*repeatFaultSaid = false\s*repeated\(\)""").containsMatchIn(repeat), "counted once, when drawn")
    assertEquals(1, Regex("""repeated\(\)""").findAll(processor).count(), "and nowhere else")
    assertTrue("private val repeated: () -> Unit," in factory && "      repeated,\n    )" in factory, "the factory hands it over")
  }

  @Test
  fun `the repeats forget at a source swap, a new encoder, a shut gate and the release`() {
    assertTrue("repeats.forget()" in processorFun("override fun removeInputSurface("), "a source swap: the slate")
    val add = processorFun("override fun addOutputSurface(")
    assertTrue(add.indexOf("repeats.forget()") > add.indexOf("encoderGate.added(surfaceOutput.targetSurface)"), "a new encoder")
    assertTrue(add.indexOf("Surface already added") > add.indexOf("repeats.forget()"), "a re-add forgets nothing")
    val tick = processorFun("private fun onRepeatTick(")
    assertTrue(Regex("""if \(!encoderGate\.drawsEncoder\(isStreaming\(\)\)\) \{\s*repeats\.forget\(\)\s*return""").containsMatchIn(tick), "a shut gate")
    assertTrue("if (isReleaseRequested.get()) return" in tick, "a released processor ticks nothing")
  }
}
