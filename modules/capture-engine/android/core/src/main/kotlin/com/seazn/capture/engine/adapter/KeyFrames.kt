package com.seazn.capture.engine.adapter

import com.seazn.capture.engine.core.Encode
import com.seazn.capture.engine.core.RecordEntry
import com.seazn.capture.engine.core.Transition
import com.seazn.capture.engine.core.Wire

/** N76: why the capture asked the video encoder for a keyframe. */
enum class KeyFrameCause(override val wire: String) : Wire {
  /** A broadcast's Stop or End, before the stop (and N75's drain): its last GOP ends at a keyframe of its own. */
  STOP("stop"),

  /** The activity lost the foreground, or the screen went off: a starvation of 0.3–2 s is likely to follow. */
  FOCUS_LOST("focus-lost"),

  /**
   * Review N76 M4: [KeyFrames.RESUME_AFTER_MS] after a lost focus or a screen going off, still on air: the starvation
   * comes 0.3–2 s after the edge, inside the GOP the edge's keyframe began, so a phone that stays locked gets one past it.
   */
  AFTER_LOSS("after-loss"),

  /** The activity or the screen came back, [KeyFrames.RESUME_AFTER_MS] later, once its starvation is over. */
  RESUME("resume"),
}

/** N76: what came of an ask: its keyframe written past the endpoint, none within the bound, or no encoder to ask. */
enum class KeyFrameState(override val wire: String) : Wire {
  WRITTEN("written"),
  UNSEEN("unseen"),
  REFUSED("refused"),
}

/**
 * N76 (R-60ES, 2026-12-04): the phone delivered every byte, yet Cloudflare's recording lost about 7.4 s at a lock, 6.1 s at
 * Home, and its last 1.5 and 3.2 s at two Stops, each about the GOP that held the disruption plus the next, or the last,
 * incomplete one. The hypothesis, unproven until the device check: Cloudflare keeps whole GOPs only. So the capture asks
 * the encoder for a keyframe at each edge, to make the GOP a disruption spoils, and the last, short.
 *
 * A Stop's ask is waited for, at most [STOP_WAIT_MS], before the stop; an edge's is never waited for, only watched for
 * one GOP ([EDGE_WAIT_MS]) for its line. A lost focus or a screen going off asks at once; a return asks [RESUME_AFTER_MS]
 * later, past the starvation (the brief's "or a short bound": no reading says when the pipeline has caught up). Edge asks
 * are at least [MIN_GAP_MS] apart ([KeyFrameSpacing]), so a flapping focus cannot storm the encoder with keyframes. A
 * reconnect asks for none: its new codec session starts on one (N51).
 */
object KeyFrames {
  /** The brief's bound on a Stop's wait for its keyframe: the capture's queue waits, the machine's Stop never does. */
  const val STOP_WAIT_MS = 300L

  /** How long an edge's keyframe is watched for its line: one GOP, past which a natural keyframe would have come too. */
  const val EDGE_WAIT_MS = Encode.GOP_MS

  /** A return's ask comes this long after it: stall fix C's starvation lasts 0.3–2 s on OxygenOS. */
  const val RESUME_AFTER_MS = 2_000L

  /** The least time between two edge asks (the brief's "e.g. ≥1 s apart"). */
  const val MIN_GAP_MS = 1_000L

  /**
   * The asks a [transition] makes, each a cause and how long after it. A loss asks at once and again past its starvation
   * (review M4), a return once past it; every one is an edge ask, so [KeyFrameSpacing] keeps them a second apart.
   */
  fun asks(transition: Transition): List<Pair<KeyFrameCause, Long>> =
    when (transition) {
      Transition.FOCUS_LOST, Transition.SCREEN_OFF -> listOf(KeyFrameCause.FOCUS_LOST to 0L, KeyFrameCause.AFTER_LOSS to RESUME_AFTER_MS)
      Transition.FOCUS_GAINED, Transition.SCREEN_ON -> listOf(KeyFrameCause.RESUME to RESUME_AFTER_MS)
    }

  /**
   * Review N76 M3: whether the keyframes written past the endpoint, [count], include one after an ask whose [mark] was
   * the count before it. Only a later one: the ask's own, or a natural one written after it (N76's device-check note).
   */
  fun past(count: Long, mark: Long): Boolean = count > mark

  /** `keyframe {cause, state, ms}`: words and a count, nothing else. [ms] from the ask to its end. */
  fun entry(cause: KeyFrameCause, state: KeyFrameState, ms: Long): RecordEntry =
    RecordEntry("keyframe", listOf("cause" to cause.wire, "state" to state.wire, "ms" to ms))
}

/** N76: edge asks at least [KeyFrames.MIN_GAP_MS] apart; a refused one moves nothing. One caller at a time. */
class KeyFrameSpacing {
  private var lastMs: Long? = null

  /** Whether an ask at [nowMs] goes; one that goes is the next one's mark. */
  fun admits(nowMs: Long): Boolean {
    val last = lastMs
    if (last != null && nowMs - last < KeyFrames.MIN_GAP_MS) return false
    lastMs = nowMs
    return true
  }
}
