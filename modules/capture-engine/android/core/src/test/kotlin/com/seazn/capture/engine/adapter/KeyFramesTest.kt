package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Transition
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * N76: the keyframes the capture asks for at a broadcast's edges, and their record line. The numbers are the brief's
 * (2026-12-04): a Stop waits at most 300 ms for its keyframe, a lock or Home asks at once, a return asks once the
 * transition's starvation (0.3–2 s, stall fix C) is over, and edge asks are at least 1 s apart.
 */
class KeyFramesTest {
  @Test
  fun `a lost focus or a screen going off asks at once and 2 s later, a return asks 2 s later, as resume`() {
    val loss = listOf(KeyFrameCause.FOCUS_LOST to 0L, KeyFrameCause.AFTER_LOSS to 2_000L)
    assertEquals(loss, KeyFrames.asks(Transition.FOCUS_LOST))
    assertEquals(loss, KeyFrames.asks(Transition.SCREEN_OFF))
    assertEquals(listOf(KeyFrameCause.RESUME to 2_000L), KeyFrames.asks(Transition.FOCUS_GAINED))
    assertEquals(listOf(KeyFrameCause.RESUME to 2_000L), KeyFrames.asks(Transition.SCREEN_ON))
    assertEquals("after-loss", KeyFrameCause.AFTER_LOSS.wire)
  }

  @Test
  fun `M3 an ask is answered only by a keyframe written after its mark, never the count it was made at`() {
    assertFalse(KeyFrames.past(count = 7, mark = 7), "the count at the ask: nothing written since")
    assertFalse(KeyFrames.past(count = 6, mark = 7))
    assertTrue(KeyFrames.past(count = 8, mark = 7), "one written since")
  }

  @Test
  fun `the bounds - a Stop's wait 300 ms, an edge's watched for one GOP`() {
    assertEquals(300L, KeyFrames.STOP_WAIT_MS)
    assertEquals(3_000L, KeyFrames.EDGE_WAIT_MS)
    assertEquals(1_000L, KeyFrames.MIN_GAP_MS)
  }

  @Test
  fun `edge asks are 1 s apart - one at 999 ms is refused and moves nothing, one at 1 000 ms goes`() {
    val spacing = KeyFrameSpacing()
    assertTrue(spacing.admits(10_000), "the first goes")
    assertFalse(spacing.admits(10_999), "under 1 s")
    assertTrue(spacing.admits(11_000), "1 s after the last that went, not the last refused")
    assertFalse(spacing.admits(11_500))
    assertTrue(spacing.admits(12_000))
  }

  @Test
  fun `a flapping focus asks once a second at most`() {
    val spacing = KeyFrameSpacing()
    val went = (0 until 20).count { spacing.admits(it * 100L) }
    assertEquals(2, went, "20 transitions in 2 s: at 0 and 1 000 ms")
  }

  @Test
  fun `the line - cause, what came of the ask and how long it took, counts and words only`() {
    assertEquals(
      RecordEntry("keyframe", listOf("cause" to "stop", "state" to "written", "ms" to 41L)),
      KeyFrames.entry(KeyFrameCause.STOP, KeyFrameState.WRITTEN, 41),
    )
    assertEquals(
      RecordEntry("keyframe", listOf("cause" to "focus-lost", "state" to "unseen", "ms" to 3_000L)),
      KeyFrames.entry(KeyFrameCause.FOCUS_LOST, KeyFrameState.UNSEEN, 3_000),
    )
    assertEquals(
      RecordEntry("keyframe", listOf("cause" to "resume", "state" to "refused", "ms" to 0L)),
      KeyFrames.entry(KeyFrameCause.RESUME, KeyFrameState.REFUSED, 0),
    )
  }
}
