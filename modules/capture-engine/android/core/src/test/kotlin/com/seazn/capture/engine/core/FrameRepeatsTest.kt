package com.seazn.capture.engine.core

import com.seazn.capture.engine.core.FrameRepeats.Tick
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * RootEncoder copy, item 3 (owner, 2026-12-02), from RootEncoder's `ForceRenderer`: when the camera goes quiet the
 * processor draws the last frame again, so the encoder keeps a steady picture through a hiccup. The rule is ours: a
 * repeat is due 100 ms after the last camera frame, then every 33 ms, for at most 3 s (the stall watch's STALL_MS), each
 * stamped one 33 ms interval past the last stamp drawn, and a camera frame stamped at or before a drawn stamp is not
 * drawn into the encoder. Every number is worked by hand.
 */
class FrameRepeatsTest {
  private val second = 1_000_000_000L

  @Test
  fun `nothing to repeat before a camera frame`() {
    val repeats = FrameRepeats()
    assertEquals(Tick.Idle, repeats.tick(0))
    assertEquals(Tick.Idle, repeats.tick(5_000))
  }

  @Test
  fun `a repeat is due 100 ms after the last camera frame, then every 33 ms, each 33 ms past the last stamp`() {
    val repeats = FrameRepeats()
    assertTrue(repeats.camera(nowMs = 0, ptsNs = second))
    assertEquals(Tick.Wait(50), repeats.tick(50))
    assertEquals(Tick.Repeat(second + 33_000_000, 33), repeats.tick(100))
    assertEquals(Tick.Wait(13), repeats.tick(120))
    assertEquals(Tick.Repeat(second + 66_000_000, 33), repeats.tick(133))
  }

  @Test
  fun `a second tick at the same moment repeats nothing more`() {
    val repeats = FrameRepeats()
    repeats.camera(0, second)
    assertEquals(Tick.Repeat(second + 33_000_000, 33), repeats.tick(100))
    assertEquals(Tick.Wait(33), repeats.tick(100))
  }

  @Test
  fun `a camera frame ends the repeats and starts the quiet wait again`() {
    val repeats = FrameRepeats()
    repeats.camera(0, second)
    repeats.tick(100)
    assertTrue(repeats.camera(200, second + 200_000_000))
    assertEquals(Tick.Wait(50), repeats.tick(250))
    assertEquals(Tick.Repeat(second + 233_000_000, 33), repeats.tick(300))
  }

  @Test
  fun `a camera frame stamped at or before a drawn repeat is not drawn into the encoder, and still counts as the camera`() {
    val repeats = FrameRepeats()
    repeats.camera(0, second)
    repeats.tick(100)
    repeats.tick(133) // stamped second + 66 ms
    assertFalse(repeats.camera(150, second + 50_000_000), "before the last repeat's stamp")
    assertFalse(repeats.camera(160, second + 66_000_000), "at it")
    // The camera is back: no repeat until 100 ms after 160, and the stamp is still the repeat's.
    assertEquals(Tick.Wait(90), repeats.tick(170))
    assertEquals(Tick.Repeat(second + 99_000_000, 33), repeats.tick(260))
    assertTrue(repeats.camera(270, second + 99_000_001), "past it")
  }

  @Test
  fun `repeats stop 3 s after the last camera frame - 88 of them, at 100 ms, 133 ms, … 2_971 ms`() {
    // 100 + 33k ≤ 2_999 for k = 0 to 87 (100 + 33 × 87 = 2_971): 88. At 3_000 the stall watch has the camera.
    val repeats = FrameRepeats()
    repeats.camera(0, second)
    val at = (0L..5_000L).filter { repeats.tick(it) is Tick.Repeat }
    assertEquals(88, at.size)
    assertEquals(100L, at.first())
    assertEquals(2_971L, at.last())
    assertEquals(Tick.Idle, repeats.tick(3_000))
  }

  @Test
  fun `the last moment to repeat is 2_999 ms and 3_000 ms is past it`() {
    val first = FrameRepeats()
    first.camera(0, second)
    assertEquals(Tick.Repeat(second + 33_000_000, 33), first.tick(2_999))
    val late = FrameRepeats()
    late.camera(0, second)
    assertEquals(Tick.Idle, late.tick(3_000))
  }

  @Test
  fun `forgetting leaves nothing to repeat and no stamp to stay past`() {
    val repeats = FrameRepeats()
    repeats.camera(0, second)
    repeats.tick(100)
    repeats.forget()
    assertEquals(Tick.Idle, repeats.tick(133))
    // A new encoder, or the slate's source: its frames start where they start.
    assertTrue(repeats.camera(200, 5_000_000))
    assertEquals(Tick.Repeat(38_000_000, 33), repeats.tick(300))
  }

  /**
   * Review 1, m5: the tick runs in a GL handler's Runnable, where a throw ends the process on air. In any order of camera
   * frames, ticks and forgets, nothing throws, and the stamps drawn (a fresh camera frame's or a repeat's) only move
   * forward between forgets.
   */
  @Test
  fun `in any order of calls nothing throws, and the stamps drawn only move forward`() {
    val repeats = FrameRepeats()
    var seed = 7L
    fun next(bound: Int): Int {
      seed = seed * 6_364_136_223_846_793_005L + 1_442_695_040_888_963_407L
      return ((seed ushr 33) % bound).toInt()
    }
    var now = 0L
    var last: Long? = null
    repeat(20_000) {
      now += next(60)
      when (next(10)) {
        0 -> {
          repeats.forget()
          last = null
        }
        1, 2, 3 -> {
          val pts = now * 1_000_000 - next(200) * 1_000_000L
          if (repeats.camera(now, pts)) {
            last?.let { assertTrue(pts > it, "a camera stamp behind $it was drawn") }
            last = pts
          }
        }
        else ->
          (repeats.tick(now) as? Tick.Repeat)?.let { repeat ->
            last?.let { assertTrue(repeat.ptsNs > it, "a repeat behind $it") }
            last = repeat.ptsNs
          }
      }
    }
  }
}
