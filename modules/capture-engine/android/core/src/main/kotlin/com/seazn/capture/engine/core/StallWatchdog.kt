package com.seazn.capture.engine.core

enum class StallCause(override val wire: String) : Wire {
  NO_FIRST_FRAME("no-first-frame"),
  NO_VIDEO("no-video"),
  BELOW_FLOOR("below-floor"),
}

sealed interface StallVerdict {
  data object None : StallVerdict

  /**
   * The camera is taken (F-P5-10): video may stop, and nothing is rebuilt, because a rebuild buys
   * nothing. Informational only: production acts on [Rebuild] alone, and the Projection reads the
   * hold from the camera state, not from this verdict.
   */
  data object Held : StallVerdict

  data class Rebuild(val cause: StallCause, val msSinceAdvance: Long, val videoFps: Double?, val audioFps: Double?) :
    StallVerdict
}

data class FrameReading(val atMs: Long, val video: Long, val audio: Long)

/**
 * One attempt's view of the encoded frame counters (F-P5-4, F-P5-6, F-P5-9, F-P5-10). It decides two
 * things: whether video is advancing, which is the LIVE gate, and when the pipeline must be rebuilt.
 * It rebuilds nothing itself; the machine does, as a new attempt with a new watchdog.
 */
data class StallWatchdog(
  val startedAtMs: Long,
  val lastVideo: Long? = null,
  /** When an encoded video frame last arrived. Only a frame sets it: it is the LIVE gate. */
  val lastAdvanceAtMs: Long? = null,
  /** Our own reopen or switch, which starts the zero test's clock without opening the gate (F-P5-10). */
  val stallFromMs: Long? = null,
  /** Readings since the first frame, pruned to one window. */
  val readings: List<FrameReading> = emptyList(),
  val videoFps: Double? = null,
  val audioFps: Double? = null,
  /**
   * Review minor 9: since when a transition's window has waived the floor for readings under it, in a row; null with no
   * row. The row ends at a reading at the floors or one judged outside every window ([frames]).
   */
  val floorWaivedSinceMs: Long? = null,
) {
  /** S1: the last window judged met both floors ([BelowFloorRebuilds] starts its count again). */
  val ratedHealthy: Boolean
    get() = (videoFps ?: -1.0) >= VIDEO_FLOOR_FPS && (audioFps ?: -1.0) >= AUDIO_FLOOR_FPS

  /** The LIVE gate: an encoded video frame arrived within the last [STALL_MS]. */
  fun advancing(nowMs: Long): Boolean = lastAdvanceAtMs?.let { nowMs - it < STALL_MS } ?: false

  /**
   * Cumulative counts for this attempt. The rate floor is judged here, on a reading where video
   * advanced, so a picture that stops dead reaches the zero test in [tick] rather than reading as
   * starved on its way there. A camera that is taken is never judged.
   *
   * @param micSilenced the system has silenced the microphone (F-P5-8). No rate floor is judged
   *   then: P5's call starved video as well as audio (9.7 and 15.2 a second), and a rebuild cannot
   *   end the call. The rates are still taken, for Diagnostics, and a picture that stops dead is
   *   still rebuilt by the zero test in [tick].
   * @param shed the phone's thermal shed step (CD20), any step. No rate floor is judged then either:
   *   session 8 rebuilt 54 times in 19 min at thermal 3 and 4 (20:13:50 to 20:33:09), audio under its
   *   floor in all 54 (3.8 to 19.8 a second) and video under its own once (9.8; up to 24.7), because
   *   the phone throttles its own encoders for heat, which no rebuild cools (our shed lowers no rate
   *   of its own). As for the mic: the rates are still taken, and the zero test
   *   still rebuilds a picture that truly stops.
   * @param transitionAtMs when the session's last [Transition] came (a lock, a wake, a focus change; null for none). N64
   *   (c), the controller's ruling (2026-12-01): no rate floor is judged within [Transitions.TRANSITION_QUIET_MS] of it,
   *   the window [LaggingCeiling] and the held restarts use. R-0ZXK's lock starved the camera (a 2,118 ms frame gap,
   *   then 8.3 fps) and a below-floor rebuild 2.6 s after it began the wedge N64 names; a restart then starts its new
   *   encoder on a starved phone (N56). As for the mic and the shed, the rates are still taken. Only the floor is
   *   waived: a full stop of frames is the zero test in [tick] (no new video frame for [STALL_MS], or none at all for
   *   [FIRST_FRAME_GRACE_MS]), which no transition reaches, so a picture that stops dead inside the window is still
   *   rebuilt 3 s after its last frame. The cost: a picture that stays under the floor is rebuilt up to 10 s later.
   *   Review minor 9: transitions under 10 s apart (a phone locked and woken again and again) would keep every reading
   *   inside a window, so the waiver holds [Transitions.HOLD_LIMIT_MS] in a row at most, the limit the held restarts
   *   have (review M3): counted from the first reading it waived ([floorWaivedSinceMs]), after which each reading under
   *   the floor is judged while the row lasts. A reading at the floors, or one judged outside every window, ends the row.
   *   A mic or shed waiver has no such limit, as before.
   */
  fun frames(
    video: Long,
    audio: Long,
    nowMs: Long,
    cameraTaken: Boolean,
    micSilenced: Boolean,
    shed: ShedStep? = null,
    transitionAtMs: Long? = null,
  ): Pair<StallWatchdog, StallVerdict> {
    val previous = lastVideo
    if (previous == null || video < previous) return copy(lastVideo = video, readings = emptyList()) to StallVerdict.None
    val reading = FrameReading(nowMs, video, audio)
    // An audio counter that went backwards restarts the window at this reading, as video's does, and
    // any video advance in it still counts. Kept readings would rate the restart as negative audio.
    val kept = if (audio < (readings.lastOrNull()?.audio ?: audio)) emptyList() else readings
    if (video == previous) {
      val flat = if (lastAdvanceAtMs == null) kept else pruned(kept + reading, nowMs)
      return copy(readings = flat) to StallVerdict.None
    }
    val advanced = copy(lastVideo = video, lastAdvanceAtMs = nowMs, readings = pruned(kept + reading, nowMs))
    if (cameraTaken) return advanced.copy(readings = emptyList(), videoFps = null, audioFps = null) to StallVerdict.None
    return advanced.judgeRate(nowMs, floorWaived = micSilenced || shed != null, transitionAtMs)
  }

  /** The time-based rules: the first-frame grace and the zero test, which a reopen restarts. */
  fun tick(nowMs: Long, cameraTaken: Boolean): Pair<StallWatchdog, StallVerdict> {
    val stallFrom = lastAdvanceAtMs ?: stallFromMs
    val silentMs = nowMs - (stallFrom ?: startedAtMs)
    val limit = if (stallFrom == null) FIRST_FRAME_GRACE_MS else STALL_MS
    return when {
      silentMs < limit -> this to StallVerdict.None
      cameraTaken -> copy(readings = emptyList(), videoFps = null, audioFps = null) to StallVerdict.Held
      stallFrom == null -> this to StallVerdict.Rebuild(StallCause.NO_FIRST_FRAME, silentMs, null, null)
      else -> this to StallVerdict.Rebuild(StallCause.NO_VIDEO, silentMs, videoFps, audioFps)
    }
  }

  /**
   * Our own camera reopen finished, or our own switch began. The zero test counts [STALL_MS] from
   * [fromMs]: the reopen itself, or for a switch the tap when a frame came within [FRAME_SAMPLE_MS]
   * of it (B7 N3), and otherwise the last frame before it (B6 fix 2). Neither is a new frame:
   * [advancing] stays false until one arrives, and the rate window starts at it.
   */
  fun rebaselined(fromMs: Long): StallWatchdog =
    copy(
      lastVideo = null,
      lastAdvanceAtMs = null,
      stallFromMs = fromMs,
      readings = emptyList(),
      videoFps = null,
      audioFps = null,
    )

  /** [floorWaived]: the mic's or the shed's, unbounded; a transition at [transitionAtMs] waives for one row at most. */
  private fun judgeRate(nowMs: Long, floorWaived: Boolean, transitionAtMs: Long?): Pair<StallWatchdog, StallVerdict> {
    val base = readings.firstOrNull()?.takeIf { it.atMs <= nowMs - WINDOW_MS } ?: return this to StallVerdict.None
    val last = readings.last()
    val seconds = (last.atMs - base.atMs) / 1_000.0
    val video = oneDecimal((last.video - base.video) / seconds)
    val audio = oneDecimal((last.audio - base.audio) / seconds)
    val rated = copy(videoFps = video, audioFps = audio)
    if (video >= VIDEO_FLOOR_FPS && audio >= AUDIO_FLOOR_FPS) return rated.copy(floorWaivedSinceMs = null) to StallVerdict.None
    if (floorWaived) return rated to StallVerdict.None
    val starved = StallVerdict.Rebuild(StallCause.BELOW_FLOOR, 0, video, audio)
    if (!Transitions.quiet(transitionAtMs, nowMs)) return rated.copy(floorWaivedSinceMs = null) to starved
    val row = rated.copy(floorWaivedSinceMs = floorWaivedSinceMs ?: nowMs)
    return row to if (nowMs - row.floorWaivedSinceMs!! < Transitions.HOLD_LIMIT_MS) StallVerdict.None else starved
  }

  /** Keeps the newest reading and the latest one at least [WINDOW_MS] older, which a rate is taken over. */
  private fun pruned(all: List<FrameReading>, nowMs: Long): List<FrameReading> {
    val windowStart = nowMs - WINDOW_MS
    val baseIndex = all.indexOfLast { it.atMs <= windowStart }
    return if (baseIndex <= 0) all else all.drop(baseIndex)
  }

  /** Truncated, not rounded: a rate shown is under a floor exactly when the rate judged was. */
  private fun oneDecimal(value: Double): Double = Math.floor(value * 10) / 10.0

  companion object {
    /** 90 missing frames at 30 fps. F-P5-6's counter was flat for 11 minutes: no near miss. */
    const val STALL_MS = 3_000L

    /** The encoders start after the endpoint opens (P5: "video-stalled 5.0 s after publishing"). */
    const val FIRST_FRAME_GRACE_MS = 5_000L

    /** F-P5-9's rolling window. */
    const val WINDOW_MS = 3_000L

    /**
     * One sample at the rate frame readings come, twice a second ([Input.Frames] says at least). A
     * frame within this long of now means frames were still advancing (B7 N3). At two readings a
     * second it is the latest reading's frame; at a faster rate it may be one reading older.
     */
    const val FRAME_SAMPLE_MS = 500L

    /** F-P5-9: "fewer than 10 video frames/s or 20 audio frames/s over 3 s". */
    const val VIDEO_FLOOR_FPS = 10.0
    const val AUDIO_FLOOR_FPS = 20.0
  }
}

/**
 * S1: the session's below-floor rebuilds in a row. Each rebuild opened a fresh hold, so the 60 s hold never bounded a
 * picture that stayed under the floor: session 8 rebuilt 54 times in 19 min (before the shed waiver), a reconnect every
 * ~21 s, and a slow but continuous picture became a broken one. The first [FREE_REBUILDS] in a row go at once, as before;
 * each one after waits [waitMs] from the last, and the picture publishes meanwhile. One window that meets both floors
 * starts the count again ([StallWatchdog.ratedHealthy]). The waivers (a shed, a silenced mic) stand: they judge no floor.
 */
data class BelowFloorRebuilds(val count: Int = 0, val lastAtMs: Long? = null) {
  /** Whether a below-floor verdict may rebuild now. */
  fun mayRebuild(nowMs: Long): Boolean = lastAtMs?.let { nowMs - it >= waitMs(count + 1) } ?: true

  fun rebuilt(nowMs: Long): BelowFloorRebuilds = BelowFloorRebuilds(count + 1, nowMs)

  companion object {
    /** A rebuild fixes a pipeline that stalled once; three in a row did not. */
    const val FREE_REBUILDS = 3

    /** Then 30 s, doubling to [MAX_WAIT_MS]: session 8's 19 min would have rebuilt about 8 times, not 54. */
    const val FIRST_WAIT_MS = 30_000L
    const val MAX_WAIT_MS = 240_000L

    /** 30 s doubled three times is 240 s; the cap also keeps the shift from overflowing. */
    private const val MAX_DOUBLINGS = 3

    /** The wait after the rebuild before it for rebuild [rebuild] in a row (1 for the first): 0 three times, then 30 s on. */
    fun waitMs(rebuild: Int): Long {
      if (rebuild <= FREE_REBUILDS) return 0
      val doublings = (rebuild - FREE_REBUILDS - 1).coerceAtMost(MAX_DOUBLINGS)
      return minOf(FIRST_WAIT_MS shl doublings, MAX_WAIT_MS)
    }
  }
}

/**
 * N64 (a), review minor 6: the session's whole rebuilds ([Command.Rebuild.whole]) in a row with no frame between, and
 * when the last went. Before a broadcast's first frame there is no hold ([Transports.outageFor]), so a streamer that never
 * gave a first frame was released and built afresh at every stall, a first-frame grace and a connect apart (about 6 s),
 * for as long as the operator waited, the preview going with each release. The first goes at once: R-0ZXK's stuck GL
 * thread needs one new streamer. Each after it waits [waitMs] from the last, S1's ladder, and the stalls between are cheap
 * rebuilds, as before N64. A frame starts the count again. On air the hold bounds them too.
 */
data class WholeRebuilds(val count: Int = 0, val lastAtMs: Long? = null) {
  /** Whether a stall rebuild after one for no first frame may be whole now. */
  fun mayRebuild(nowMs: Long): Boolean = lastAtMs?.let { nowMs - it >= waitMs(count + 1) } ?: true

  fun rebuilt(nowMs: Long): WholeRebuilds = WholeRebuilds(count + 1, nowMs)

  companion object {
    /** A whole rebuild that did not bring a frame is no likelier to at once: one free, not [BelowFloorRebuilds]' three. */
    private const val FREE_REBUILDS = 1

    /** The wait after the last for whole rebuild [rebuild] in a row (1 for the first): none, then 30, 60, 120 and 240 s on. */
    fun waitMs(rebuild: Int): Long {
      if (rebuild <= FREE_REBUILDS) return 0
      val doublings = (rebuild - FREE_REBUILDS - 1).coerceAtMost(3)
      return minOf(BelowFloorRebuilds.FIRST_WAIT_MS shl doublings, BelowFloorRebuilds.MAX_WAIT_MS)
    }
  }
}
