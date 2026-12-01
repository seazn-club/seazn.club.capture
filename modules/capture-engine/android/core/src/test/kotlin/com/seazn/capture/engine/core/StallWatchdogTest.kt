package com.seazn.capture.engine.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class StallWatchdogTest {
  /** A reading every 500 ms with the given increments; ticks after each one. Returns the first rebuild or held verdict. */
  private class Drive(var dog: StallWatchdog = StallWatchdog(startedAtMs = 0), val micSilenced: Boolean = false) {
    var video = 0L
    var audio = 0L
    var t = 0L
    val verdicts = mutableListOf<Pair<Long, StallVerdict>>()

    fun step(videoAdd: Long, audioAdd: Long, cameraTaken: Boolean = false) {
      t += 500
      video += videoAdd
      audio += audioAdd
      val (afterFrames, frameVerdict) = dog.frames(video, audio, t, cameraTaken, micSilenced)
      val (afterTick, tickVerdict) = afterFrames.tick(t, cameraTaken)
      dog = afterTick
      for (verdict in listOf(frameVerdict, tickVerdict)) if (verdict != StallVerdict.None) verdicts += t to verdict
    }

    fun steps(count: Int, videoAdd: Long, audioAdd: Long, cameraTaken: Boolean = false) =
      repeat(count) { step(videoAdd, audioAdd, cameraTaken) }
  }

  private fun healthy(mic: Boolean = false): Drive =
    Drive(micSilenced = mic).apply { dog = dog.frames(0, 0, 0, false, mic).first; steps(10, 15, 23) }

  @Test
  fun `F-P5-6 no video frame for 3 s is a rebuild, while audio still flows`() {
    val drive = healthy()
    drive.steps(5, 0, 23)
    assertTrue(drive.verdicts.isEmpty(), "2.5 s without video is not yet a stall")
    drive.step(0, 23)
    val (at, verdict) = drive.verdicts.single()
    assertEquals(8_000L, at)
    assertIs<StallVerdict.Rebuild>(verdict)
    assertEquals(StallCause.NO_VIDEO, verdict.cause)
    assertEquals(3_000L, verdict.msSinceAdvance)
  }

  @Test
  fun `F-P5-6 the first frame gets a 5 s grace`() {
    val dog = StallWatchdog(startedAtMs = 0)
    assertEquals(StallVerdict.None, dog.tick(4_999, cameraTaken = false).second)
    val verdict = dog.tick(5_000, cameraTaken = false).second
    assertIs<StallVerdict.Rebuild>(verdict)
    assertEquals(StallCause.NO_FIRST_FRAME, verdict.cause)
  }

  @Test
  fun `F-P5-9 a slideshow above zero is a rebuild - 8 fps`() {
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    drive.steps(7, 4, 23)
    val (at, verdict) = drive.verdicts.single()
    assertEquals(3_500L, at, "the first full window after the first frame")
    assertIs<StallVerdict.Rebuild>(verdict)
    assertEquals(StallCause.BELOW_FLOOR, verdict.cause)
    assertEquals(8.0, verdict.videoFps)
  }

  @Test
  fun `F-P5-4 audio at a seventh of its rate is a rebuild though video runs 30 fps`() {
    // F-P5-4: 6.36 audio packets/s against the full AAC rate of 46.88.
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    drive.steps(7, 15, 3)
    val (at, verdict) = drive.verdicts.single()
    assertEquals(3_500L, at)
    assertIs<StallVerdict.Rebuild>(verdict)
    assertEquals(6.0, verdict.audioFps)
    assertEquals(30.0, verdict.videoFps)
  }

  @Test
  fun `F-P5-8 while the mic is silenced no rate floor is judged, and a frozen picture still rebuilds`() {
    // P5, a phone call answered on 2026-09-28 evening: "delivery-starved videoFps=9.7 audioFps=15.2", the
    // mic silenced by the system. Readings 2 s apart make a 4 s window: 39 video and 61 audio frames are
    // 9.75 and 15.25 a second, shown as 9.7 and 15.2.
    fun dip(micSilenced: Boolean): Pair<StallWatchdog, StallVerdict> {
      var dog = StallWatchdog(startedAtMs = 0).frames(0, 0, 0, false, micSilenced).first
      dog = dog.frames(15, 23, 500, false, micSilenced).first
      dog = dog.frames(35, 53, 2_500, false, micSilenced).first
      return dog.frames(15 + 39, 23 + 61, 4_500, false, micSilenced)
    }
    val (silenced, verdict) = dip(micSilenced = true)
    assertEquals(StallVerdict.None, verdict)
    assertEquals(9.7, silenced.videoFps, "Diagnostics still shows the rates")
    assertEquals(15.2, silenced.audioFps)
    assertEquals(StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 9.7, 15.2), dip(micSilenced = false).second)
    // The zero test is not a rate floor: a picture that stops dead is rebuilt, mic or no mic.
    val frozen = healthy(mic = true)
    frozen.steps(6, 0, 23)
    val rebuild = StallVerdict.Rebuild(StallCause.NO_VIDEO, 3_000, 30.0, 46.0)
    assertEquals(listOf<Pair<Long, StallVerdict>>(8_000L to rebuild), frozen.verdicts)
  }

  /**
   * Session 8, item 7: under a thermal shed no rate floor is judged, as for a silenced mic, for every shed step;
   * the rates are still taken, and the zero test still rebuilds a picture that stops dead. The device's own line:
   * video 18.7, audio 19.6 a second, under audio's floor alone.
   */
  @Test
  fun `item 7 under any thermal shed no rate floor is judged, and a frozen picture still rebuilds`() {
    // Readings 1 s apart over a 3 s window: 56 video and 59 audio frames are 18.67 and 19.67 a second, shown 18.6 and 19.6.
    fun throttled(shed: ShedStep?): Pair<StallWatchdog, StallVerdict> {
      var dog = StallWatchdog(startedAtMs = 0).frames(0, 0, 0, false, false, shed).first
      dog = dog.frames(15, 23, 500, false, false, shed).first
      dog = dog.frames(34, 43, 1_500, false, false, shed).first
      dog = dog.frames(52, 62, 2_500, false, false, shed).first
      return dog.frames(15 + 56, 23 + 59, 3_500, false, false, shed)
    }
    val starved = StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 18.6, 19.6)
    assertTrue(starved.audioFps!! < StallWatchdog.AUDIO_FLOOR_FPS && starved.videoFps!! >= StallWatchdog.VIDEO_FLOOR_FPS)
    assertEquals(starved, throttled(shed = null).second, "no shed: the floor holds")
    var checked = 0
    for (step in ShedStep.entries) {
      val (dog, verdict) = throttled(step)
      assertEquals(StallVerdict.None, verdict, step.wire)
      assertEquals(starved.videoFps to starved.audioFps, dog.videoFps to dog.audioFps, "Diagnostics still shows the rates")
      // The zero test is not a rate floor: a picture that stops dead is rebuilt, shed or no shed.
      var frozen = dog
      var at = 3_500L
      val verdicts = mutableListOf<StallVerdict>()
      repeat(6) {
        at += 500
        val (afterFrames, frameVerdict) = frozen.frames(15 + 56, 23 + 59 + 23L * (it + 1), at, false, false, step)
        val (afterTick, tickVerdict) = afterFrames.tick(at, false)
        frozen = afterTick
        verdicts += listOf(frameVerdict, tickVerdict).filter { v -> v != StallVerdict.None }
      }
      assertEquals(listOf<StallVerdict>(StallVerdict.Rebuild(StallCause.NO_VIDEO, StallWatchdog.STALL_MS, 18.6, 19.6)), verdicts, step.wire)
      checked += 1
    }
    assertEquals(ShedStep.entries.size, checked)
    assertTrue(checked > 0)
  }

  @Test
  fun `F-P5-9 a short dip that averages above the floors is not a rebuild`() {
    // Video: P5's browser run, "30 fps apart from one second at 12 fps". Audio: a dip to 15 and 18
    // frames/s, chosen here. The worst 3 s windows hold 72 video and 80 audio frames: 24.0 and 26.6 a second.
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    val video = listOf(15L, 15, 15, 6, 6, 15, 15, 15, 15, 15, 15, 15)
    val audio = listOf(23L, 23, 24, 7, 8, 9, 9, 23, 24, 23, 24, 23)
    video.zip(audio).forEach { (v, a) -> drive.step(v, a) }
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
  }

  @Test
  fun `B7 sweep - one frame short of a floor over 3 s is starved - 9_6 video fps, or 19_6 audio frames a second`() {
    // Every 3 s window holds one frame too few: 29 video frames (9.67 a second) with audio at 20, or
    // 59 audio frames (19.67 a second) with video at 10. Truncated to one decimal: 9.6 and 19.6.
    val video = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    repeat(2) { listOf(5L, 5, 5, 5, 5, 4).forEach { video.step(it, 10) } }
    assertEquals(3_500L to StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 9.6, 20.0), video.verdicts.first())
    val audio = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    repeat(2) { listOf(10L, 10, 10, 10, 10, 9).forEach { audio.step(5, it) } }
    assertEquals(3_500L to StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 10.0, 19.6), audio.verdicts.first())
  }

  @Test
  fun `exactly 10 video fps and 20 audio frames a second is not starved`() {
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    drive.steps(12, 5, 10)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(10.0, drive.dog.videoFps)
    assertEquals(20.0, drive.dog.audioFps)
  }

  @Test
  fun `F-P5-10 while the camera is taken it holds and never rebuilds`() {
    val drive = healthy()
    drive.steps(20, 0, 23, cameraTaken = true)
    assertTrue(drive.verdicts.isNotEmpty())
    assertTrue(drive.verdicts.all { it.second == StallVerdict.Held }, "got ${drive.verdicts}")
  }

  @Test
  fun `F-P5-10 a camera held with video stopped shows no rates`() {
    // Held from 3 s after the last frame. The 30.0 and 46.0 from before are not a rate of a camera
    // that is sending nothing, so Diagnostics must not show them, as it does not for a slate.
    val drive = healthy()
    drive.steps(6, 0, 23, cameraTaken = true)
    assertEquals(listOf<Pair<Long, StallVerdict>>(8_000L to StallVerdict.Held), drive.verdicts)
    assertNull(drive.dog.videoFps)
    assertNull(drive.dog.audioFps)
  }

  @Test
  fun `F-P5-10 a slate at a low rate is not judged while the camera is taken`() {
    val drive = healthy()
    drive.steps(12, 1, 23, cameraTaken = true)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
  }

  @Test
  fun `F-P5-10 after our reopen the camera gets a full stall window`() {
    val drive = healthy()
    drive.steps(20, 0, 23, cameraTaken = true)
    drive.verdicts.clear()
    drive.dog = drive.dog.rebaselined(drive.t)
    drive.steps(5, 0, 23)
    assertTrue(drive.verdicts.isEmpty(), "2.5 s after the reopen is inside the window")
    drive.steps(2, 15, 23)
    assertTrue(drive.verdicts.isEmpty())
  }

  @Test
  fun `a counter that goes backwards is a fresh baseline, not an advance`() {
    val drive = healthy()
    val (dog, verdict) = drive.dog.frames(3, 5, drive.t + 500, cameraTaken = false, micSilenced = false)
    assertEquals(StallVerdict.None, verdict)
    assertEquals(3L, dog.lastVideo)
    assertEquals(drive.dog.lastAdvanceAtMs, dog.lastAdvanceAtMs)
  }

  @Test
  fun `the LIVE gate - advancing only within 3 s of the last frame`() {
    val drive = healthy()
    val last = drive.dog.lastAdvanceAtMs!!
    assertTrue(drive.dog.advancing(last + 2_999))
    assertFalse(drive.dog.advancing(last + 3_000))
    assertFalse(StallWatchdog(startedAtMs = 0).advancing(0))
  }

  @Test
  fun `F-P5-6 the LIVE gate - a reopen is not a frame`() {
    val reopened = StallWatchdog(startedAtMs = 0).rebaselined(1_000)
    assertFalse(reopened.advancing(1_000))
    val baseline = reopened.frames(40, 60, 1_500, false, false).first
    assertFalse(baseline.advancing(1_500), "the first reading after a reopen is a baseline")
    // The reopened camera still gets its full 3 s, counted from the reopen.
    assertEquals(StallVerdict.None, baseline.tick(3_999, cameraTaken = false).second)
    assertEquals(StallVerdict.Rebuild(StallCause.NO_VIDEO, 3_000, null, null), baseline.tick(4_000, cameraTaken = false).second)
    // A count that grew across the reopen is a baseline too, not a frame.
    val drive = healthy()
    val after = drive.dog.rebaselined(drive.t).frames(drive.video + 15, drive.audio + 23, drive.t + 500, false, false).first
    assertFalse(after.advancing(drive.t + 500))
  }

  @Test
  fun `the rates shown are the window's, truncated to one decimal`() {
    // Audio 23, 23, 24 frames a half second: every 3 s window holds 140 frames, 46.67 a second.
    // Truncated, that shows 46.6; rounded, it would show 46.7.
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    repeat(4) {
      drive.step(15, 23)
      drive.step(15, 23)
      drive.step(15, 24)
    }
    assertEquals(30.0, drive.dog.videoFps)
    assertEquals(46.6, drive.dog.audioFps)
  }

  // Each test below pins a guard that a mutation of the code above showed no other test kills.

  @Test
  fun `F-P5-4 a slideshow after healthy video is caught within one window`() {
    // F-P5-4: 30.02 fps for 20 minutes, then 3.2–9.1 fps. At 4 frames a half second: 2.5 s in, the
    // window still holds one healthy half second (35 frames, 11.6 a second); 3 s in it holds 24 (8.0).
    val drive = healthy()
    drive.steps(5, 4, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    drive.step(4, 23)
    val (at, verdict) = drive.verdicts.single()
    assertEquals(8_000L, at)
    assertIs<StallVerdict.Rebuild>(verdict)
    assertEquals(8.0, verdict.videoFps)
  }

  @Test
  fun `F-P5-6 a first frame late inside its grace is judged from its own arrival`() {
    // No frame for 4 s, then 30 fps. Readings from the wait would make the window at 4.5 s one frame
    // step in 3 s: 5 fps.
    val drive = Drive().apply { dog = dog.frames(0, 0, 0, false, false).first }
    drive.steps(8, 0, 23)
    drive.steps(8, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(30.0, drive.dog.videoFps)
  }

  @Test
  fun `the window is the last 3 s, a pause inside it included`() {
    // 1.5 s without video, then 15 frames a half second. The 3 s ending at the fourth step after the
    // pause hold those four steps: 60 / 3 = 20.0. Stretched back to the last frame before the pause,
    // it would read 60 / 3.5 = 17.1.
    val drive = healthy()
    drive.steps(3, 0, 23)
    drive.steps(4, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(20.0, drive.dog.videoFps)
  }

  @Test
  fun `after a counter goes backwards the window starts again`() {
    // The video encoder's counter restarts and audio's runs on, so only the video reset clears the
    // window. Readings kept from before would give the window 1 s later a base of 90 frames against a
    // count of 30: −20 fps.
    val drive = healthy()
    drive.video = 0
    drive.steps(8, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(30.0, drive.dog.videoFps)
  }

  @Test
  fun `an audio counter that goes backwards restarts the window, and the video advance still counts`() {
    // The audio encoder restarts on its own. Against the window's base of 115 audio frames, a count
    // of 23 would read (23 - 115) / 3 = −30.7 a second: a rebuild of a healthy pipeline.
    val drive = healthy()
    drive.audio = 0
    drive.step(15, 23)
    assertEquals(drive.t, drive.dog.lastAdvanceAtMs, "15 new video frames are still a frame")
    drive.steps(7, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(46.0, drive.dog.audioFps)
  }

  @Test
  fun `an audio restart is judged against the last reading, not the window's base`() {
    // The count restarts at 100 and reads 123, under the last reading's 230 but over the base's 92.
    // Against the base, the window from 2.5 s would read (123 - 115) / 3 = 2.6 a second: a rebuild.
    val drive = healthy()
    drive.audio = 100
    drive.steps(7, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(46.0, drive.dog.audioFps)
  }

  @Test
  fun `an audio counter that goes backwards on a reading with no new frame restarts the window too`() {
    val drive = healthy()
    drive.audio = 0
    drive.step(0, 23)
    drive.steps(7, 15, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(46.0, drive.dog.audioFps)
  }

  @Test
  fun `F-P5-4 audio that stops dead while video runs is caught within one window`() {
    // A flat audio count is not a restart. From 5 s: windows from 2.5, 3, 3.5 and 4 s end at 230
    // audio frames against bases of 115, 138, 161 and 184, which is 38.3, 30.6, 23.0, then 15.3.
    val drive = healthy()
    drive.steps(4, 15, 0)
    val rebuild = StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 30.0, 15.3)
    assertEquals(listOf<Pair<Long, StallVerdict>>(7_000L to rebuild), drive.verdicts)
  }

  @Test
  fun `F-P5-10 a camera back on its own is judged from its return`() {
    // A slate at 2 frames a second while taken, then the camera again at 30 fps with no reopen.
    val slate = healthy()
    slate.steps(12, 1, 23, cameraTaken = true)
    assertNull(slate.dog.videoFps, "a taken camera's slate has no rate")
    slate.steps(7, 15, 23)
    assertTrue(slate.verdicts.isEmpty(), "got ${slate.verdicts}")
    assertEquals(30.0, slate.dog.videoFps)
    // Video stopped while taken (held), then the camera again at 30 fps with no reopen.
    val stopped = healthy()
    stopped.steps(12, 0, 23, cameraTaken = true)
    stopped.verdicts.clear()
    stopped.steps(7, 15, 23)
    assertTrue(stopped.verdicts.isEmpty(), "got ${stopped.verdicts}")
    assertEquals(30.0, stopped.dog.videoFps)
  }

  /**
   * 8 video and 46 audio frames a second over the 3 s before [at], judged at [at] alone (the first full window), with the
   * last transition at [transitionAtMs]: a baseline 3.5 s before, then a reading every 500 ms of 4 video and 23 audio
   * frames. 24 video and 138 audio frames over 3 s are 8.0 and 46.0 a second.
   */
  private fun slowAt(at: Long, transitionAtMs: Long?): Pair<StallWatchdog, StallVerdict> {
    var dog = StallWatchdog(startedAtMs = 0).frames(0, 0, at - 3_500, false, false, null, transitionAtMs).first
    var verdict: StallVerdict = StallVerdict.None
    for (i in 1..7) {
      val (next, judged) = dog.frames(4L * i, 23L * i, at - 3_500 + 500L * i, false, false, null, transitionAtMs)
      dog = next
      verdict = judged
      if (i < 7) assertEquals(StallVerdict.None, judged, "no full window before $at")
    }
    return dog to verdict
  }

  /**
   * N64 (c): a lock, a wake or a focus change starves the camera for up to 2 s (R-0ZXK: 2,118 ms, then 8.3 fps), and a
   * below-floor rebuild 2.6 s after the lock began the wedge. So no rate floor is judged within 10 s of a transition,
   * LaggingCeiling's window; the rates are still taken.
   */
  @Test
  fun `N64 no rate floor is judged within 10 s of a transition - 9 s after it is waived, 11 s after is a rebuild`() {
    val starved = StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 8.0, 46.0)
    val (waived, inside) = slowAt(at = 19_000, transitionAtMs = 10_000)
    assertEquals(StallVerdict.None, inside, "9 s after the transition")
    assertEquals(8.0 to 46.0, waived.videoFps to waived.audioFps, "Diagnostics still shows the rates")
    assertEquals(starved, slowAt(at = 21_000, transitionAtMs = 10_000).second, "11 s after it")
    assertEquals(starved, slowAt(at = 20_000, transitionAtMs = 10_000).second, "10 s after it: the window is over")
    assertEquals(StallVerdict.None, slowAt(at = 19_999, transitionAtMs = 10_000).second, "a millisecond inside it")
    assertEquals(starved, slowAt(at = 19_000, transitionAtMs = null).second, "no transition: the floor holds, as before")
  }

  /**
   * 8 video and 46 audio frames a second (4 and 23 a reading), a reading every 500 ms from [from] to [to], the last
   * transition at [transitionAt] of each reading's time; [healthyFrom] to [healthyTo] at 30 fps instead (15 a reading).
   * The verdicts that are not None, with their times. A baseline at [from] - 500, so the first full window is at
   * [from] + 3,000.
   */
  private fun waivedRun(
    from: Long,
    to: Long,
    transitionAt: (Long) -> Long?,
    healthyFrom: Long = Long.MAX_VALUE,
    healthyTo: Long = Long.MAX_VALUE,
  ): List<Pair<Long, StallVerdict>> {
    var dog = StallWatchdog(startedAtMs = 0).frames(0, 0, from - 500, false, false, null, transitionAt(from - 500)).first
    var video = 0L
    var audio = 0L
    val verdicts = mutableListOf<Pair<Long, StallVerdict>>()
    var t = from
    while (t <= to) {
      video += if (t in healthyFrom..healthyTo) 15 else 4
      audio += 23
      val (next, verdict) = dog.frames(video, audio, t, false, false, null, transitionAt(t))
      dog = next
      if (verdict != StallVerdict.None) verdicts += t to verdict
      t += 500
    }
    return verdicts
  }

  /**
   * Review minor 9: a transition every 5 s keeps every reading inside a window, so the floor was waived for as long as
   * they came. Like the held restarts (review M3), the waiver holds at most 30 s in a row ([Transitions.HOLD_LIMIT_MS]),
   * counted from the first reading it waived: here the first full window, at 3.5 s, so a reading under the floor at 33.5 s
   * is a rebuild, and every one after it while the row lasts.
   */
  @Test
  fun `N64 transitions every 5 s waive the floor for 30 s in a row at most - the first rebuild is 30 s after the first waived reading`() {
    val verdicts = waivedRun(from = 500, to = 40_000, transitionAt = { it / 5_000 * 5_000 })
    assertEquals(33_500L, verdicts.first().first, "30 s after the first reading waived, at 3.5 s: $verdicts")
    assertEquals(StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, 8.0, 46.0), verdicts.first().second)
    assertEquals((33_500L..40_000L step 500).toList(), verdicts.map { it.first }, "the row ran out: each reading after it is judged")
  }

  /**
   * Review minor 9: the row ends at a reading at the floors, or at one judged outside every window; the next starts its 30
   * s again from its own first waived reading.
   */
  @Test
  fun `N64 the waiver's row ends at the floors and outside every window, and the next row has its own 30 s`() {
    // 30 fps readings from 20 to 23 s: the windows judged from 20 s to 25.5 s hold 35 frames or more, at the floors; the
    // one at 26 s holds 24 (8.0 a second) and starts a new row.
    val healed = waivedRun(from = 500, to = 60_000, transitionAt = { it / 5_000 * 5_000 }, healthyFrom = 20_000, healthyTo = 23_000)
    assertEquals(56_000L, healed.firstOrNull()?.first, "the new row's 30 s from 26 s: $healed")
    // Transitions every 5 s to 15 s, none until 30 s, then every 5 s again: 15 s's window ends at 25 s, and each reading
    // from there is judged, a rebuild, ending the row; the row from 30 s has its own 30 s.
    val gap: (Long) -> Long? = { t -> if (t < 30_000) minOf(t / 5_000 * 5_000, 15_000) else t / 5_000 * 5_000 }
    val again = waivedRun(from = 500, to = 70_000, transitionAt = gap).map { it.first }
    assertEquals((25_000L..29_500L step 500).toList() + (60_000L..70_000L step 500).toList(), again)
  }

  /** N64 (c): only the rate floor is waived. The zero test is the tick's, which no transition reaches. */
  @Test
  fun `N64 a transition never waives a picture that stops dead, nor a first frame that never comes`() {
    val drive = healthy()
    val transitionAtMs = drive.t
    repeat(6) {
      drive.t += 500
      drive.audio += 23
      val (afterFrames, frameVerdict) = drive.dog.frames(drive.video, drive.audio, drive.t, false, false, null, transitionAtMs)
      val (afterTick, tickVerdict) = afterFrames.tick(drive.t, false)
      drive.dog = afterTick
      for (verdict in listOf(frameVerdict, tickVerdict)) if (verdict != StallVerdict.None) drive.verdicts += drive.t to verdict
    }
    val stopped = StallVerdict.Rebuild(StallCause.NO_VIDEO, 3_000, 30.0, 46.0)
    assertEquals(listOf<Pair<Long, StallVerdict>>(transitionAtMs + 3_000 to stopped), drive.verdicts, "3 s after the last frame, inside the window")
    val first = StallWatchdog(startedAtMs = 0).frames(0, 0, 0, false, false, null, transitionAtMs = 0).first
    assertEquals(StallCause.NO_FIRST_FRAME, (first.tick(5_000, cameraTaken = false).second as StallVerdict.Rebuild).cause)
  }

  @Test
  fun `F-P5-10 after our reopen the old rates are gone and the window starts at the first frame`() {
    // The camera is taken for 2 s with video stopped, not yet held, so the old window's rates still show.
    val drive = healthy()
    drive.steps(4, 0, 23, cameraTaken = true)
    assertEquals(30.0, drive.dog.videoFps)
    drive.dog = drive.dog.rebaselined(drive.t)
    assertNull(drive.dog.videoFps)
    assertNull(drive.dog.audioFps)
    // No frame for 2 s after the reopen, then 9 frames a half second from 2.5 s. The first window is
    // judged 3 s after that first frame, at 5.5 s: six steps of 9, 54 / 3 = 18.0. Readings from the
    // wait would start the window 1 s after the reopen and judge it at 4 s: 36 / 3 = 12.0.
    drive.steps(4, 0, 23)
    drive.steps(6, 9, 23)
    assertNull(drive.dog.videoFps, "5 s after the reopen, no window is full yet")
    drive.step(9, 23)
    assertTrue(drive.verdicts.isEmpty(), "got ${drive.verdicts}")
    assertEquals(18.0, drive.dog.videoFps)
  }
}
