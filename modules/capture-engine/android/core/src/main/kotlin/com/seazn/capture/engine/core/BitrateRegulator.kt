package com.seazn.capture.engine.core

/**
 * A target the link failed to carry, and when. [repeats] counts the rates that failed again soon after a low cap's short
 * hold ran out ([BitrateRegulator.lowCapHoldMs]): 0 for a first failure.
 */
data class FailedRate(val bps: Int, val atMs: Long, val repeats: Int = 0)

/** N65: the egress of one clean reading, and when: what the link has shown it carries ([BitrateRegulator.roomCap]). */
data class Carried(val atMs: Long, val egressBps: Long)

/**
 * What the regulator remembers between readings, and across the attempts of one session. N65: [targetBps] is the desired
 * output, what should go out; the encoder is asked [askedBps], the desired output over the measured [ratioPermille].
 */
data class Regulation(
  val targetBps: Int,
  val lastCutAtMs: Long? = null,
  val lastRaiseAtMs: Long? = null,
  /** Where the current clean interval began; null until the next clean reading. */
  val cleanSinceMs: Long? = null,
  val failed: FailedRate? = null,
  /** Egress of the most recent clean readings, oldest first, at most [BitrateRegulator.CLEAN_EGRESS_TICKS]. */
  val cleanEgressBps: List<Long> = emptyList(),
  /** How many of [cleanEgressBps]'s newest entries fall inside the current clean interval. */
  val intervalEgressTicks: Int = 0,
  /** The target at the last clean reading: what a far-end drop restarts at. */
  val healthyTargetBps: Int = targetBps,
  val healthyAtMs: Long? = null,
  /** The last reading where the link itself was failing: loss on SRT, sender drops on RTMPS. */
  val failingAtMs: Long? = null,
  /**
   * Due raises F-P5-7's gate held since the last `bitrate-held` line or raise, whichever came last; a raise says them
   * ([Tested.heldBefore]). A drop and a new attempt keep it.
   */
  val untestedRaises: Int = 0,
  /** When the last `bitrate-held` line was due; null before the first. A drop and a new attempt keep it. */
  val heldSaidAtMs: Long? = null,
  /** R-RTRF: cuts at the floor since the last `bitrate-floor` line. A drop and a new attempt keep it. */
  val floorCuts: Int = 0,
  /** When the last `bitrate-floor` line was due; null before the first. A drop and a new attempt keep it. */
  val floorSaidAtMs: Long? = null,
  /** The rule of the last cut at the floor: what the session's end says [floorCuts] under (N49 fix round 1, item 5). */
  val floorReason: BitrateMove? = null,
  /**
   * N65: the target the encoder is asked ([BitrateRegulator.askedFor]); the desired output until a ratio is measured. Its
   * default is read once, at construction: every later move of [targetBps] goes through the regulator's `asked` or
   * `askedAgain`, which move this with it (review gap hunt; a `copy(targetBps = …)` elsewhere leaves it stale).
   */
  val askedBps: Int = targetBps,
  /**
   * N65: the encoder's measured output over the target it was asked, in thousandths, smoothed; 1_000 until measured. A
   * drop, a new attempt and a new network keep it: it is the picture's and the encoder's, not the link's.
   */
  val ratioPermille: Int = BitrateRegulator.RATIO_MIN_PERMILLE,
  /**
   * N65: when the ratio's settle began, the encoder's target changing or frames coming back; null until the next reading
   * that measures the output starts it. No sample is taken within [BitrateRegulator.RATIO_SETTLE_MS] of it.
   */
  val settleFromMs: Long? = null,
  /** N65: the clean readings' egress of the last [BitrateRegulator.ROOM_WINDOW_MS], oldest first. A new network forgets it. */
  val carried: List<Carried> = emptyList(),
  /**
   * N65 fix round 1 (review item 2): the ratio's re-asks since the last `overshoot` line, which none has said. A drop, a
   * new attempt and a new network keep it, as [untestedRaises].
   */
  val overshootAsks: Int = 0,
  /** When the last `overshoot` line was said; null before the first. A drop, a new attempt and a new network keep it. */
  val overshootSaidAtMs: Long? = null,
)

/** Why a reading moved the target: the `bitrate` line's `reason` (R-990P). */
enum class BitrateMove(override val wire: String) : Wire {
  /** Sender drops cut it by half, or less when the link's estimate or its carried egress says so. */
  DROPS("drops"),

  /** A send buffer of half the latency cut it by a quarter, or less as for drops. */
  BACKLOG("backlog"),

  /** A tested clean interval raised it. */
  RAISE("raise"),

  /** It was outside the floor and the ceiling, and nothing else moved it. */
  CLAMP("clamp"),

  /** S3: a drop after a failing link halved it ([BitrateRegulator.afterDrop]). */
  DROP_HALVED("drop-halved"),

  /** S3: a drop after a clean link put back the last healthy target ([BitrateRegulator.afterDrop]). */
  DROP_RESTORED("drop-restored"),

  /** N53: a new network restarted the regulator at the start rate ([BitrateRegulator.newNetwork]). */
  NEW_NETWORK("new-network"),

  /** N65: the measured ratio moved the encoder's target while the desired output stood ([BitrateRegulator.askedFor]). */
  OVERSHOOT("overshoot"),
}

/**
 * F-P5-7's gate held due raises: the `bitrate-held` line (R-990P). [egressBps] is the mean egress of the interval that
 * failed, null when none of its readings measured any; [gateBps] is the least egress that passes at [targetBps], so a
 * mean of [gateBps] − 1 is held and one of [gateBps] raises.
 */
data class HeldRaise(val targetBps: Int, val egressBps: Long?, val gateBps: Long, val count: Int)

/**
 * What a raise was decided on (review of #23): [egressBps], the interval's mean egress that passed F-P5-7's gate, which
 * the `bitrate` line carries in place of the one reading the raise fell due on; and [heldBefore], the due raises the gate
 * held since the last `bitrate-held` line, which no held line will now say.
 */
data class Tested(val egressBps: Long, val heldBefore: Int)

/**
 * One reading's outcome: the next state, the rule that moved the target (null when it is where it was, or when the ratio
 * alone moved the target asked within a minute of the last `overshoot` line), a held line due, and what a raise was
 * decided on.
 */
data class Regulated(
  val state: Regulation,
  val move: BitrateMove? = null,
  val held: HeldRaise? = null,
  val tested: Tested? = null,
  val floor: FloorCut? = null,
  /** N65 fix round 1: the count an `overshoot` line says, the ratio's re-asks since the last one, when one is due. */
  val overshoot: Int? = null,
)

/**
 * R-RTRF: cuts that found the target already at the floor, where nothing moves and no `bitrate` line is written: the
 * `bitrate-floor` line. [reason] is the rule of the cut it is said on; [count] the floor cuts since the last line, that
 * one included.
 */
data class FloorCut(val reason: BitrateMove, val count: Int)

/**
 * F-P5-5: nothing regulated the encoder, so a VBR burst the uplink could not carry was delivered as
 * nothing. One reading in, the next video target out. Audio, resolution and frame rate are never
 * touched. The triggers are sender drops and the send buffer; SRT's bandwidth estimate only sizes a
 * cut, because on 2026-09-28 it was wrong in both directions. F-P5-7's table has it at 1.6 Mbps while
 * the link carried 2149 kbps with no new drops, and the raise-gate run on a fat link read 10–320 Mbps.
 */
object BitrateRegulator {
  /**
   * The smallest raise (conflict C2-1 of the RootEncoder copy: RootEncoder's 5% is 25k at the 500k floor; ours stays).
   * It binds under 2M when the aim is within 400k.
   */
  const val RAISE_STEP_BPS = 100_000

  /**
   * RootEncoder copy, item 2 (owner, 2026-12-02; RootEncoder 2.8.2 `QueueAwareBitrateAdapter.GAP_CLOSE`): a raise closes
   * this share of the gap between the target and its aim ([raiseStepBps], [raiseAim]), so recovery from a deep cut takes
   * seconds, not minutes. It replaces R-990P's 20% of the target: from the floor 3000k is 10 raises, 40 s, where 20% took 100 s.
   */
  const val RAISE_GAP_PERCENT = 25L

  /** RootEncoder's `PROBE`: a raise is never under this share of the target, so the last of the gap is not crept up on. */
  const val RAISE_MIN_PERCENT = 5L

  /** RootEncoder's `HOLD_SECONDS`: a raise falls due after this long clean, and this long after the last raise (was 10 s). */
  const val RAISE_INTERVAL_MS = 4_000L

  /** A cut means the link just failed the old rate. Probing straight back would recreate the overload. */
  const val RAISE_AFTER_CUT_MS = 30_000L

  /** F-P5-7's raise gate: the interval's mean egress at 70% or more of the target's expected egress. */
  const val TESTED_PERCENT = 70L
  const val FAILED_RATE_MEMORY_MS = 300_000L
  const val FAILED_RATE_PERCENT = 80

  /**
   * N53 (stg, 2026-11-26, session 66753ccd): a cap under this, two floors, keeps the target within one halving of the
   * floor, and holds it there for [LOW_CAP_HOLD_MS], not [FAILED_RATE_MEMORY_MS]. A cascade of cuts names the last rate
   * it left, which the backlog of the rate before was still draining through: 703_821 capped raises at 563_040 for
   * 5 min, and 608_000 at 486_400, under the floor, for 5 min more. A cap at or over it holds 5 min, as F-P5-7 set.
   */
  const val LOW_CAP_BPS = 2 * Encode.FLOOR_BPS

  /** N53: how long a low cap holds a first time. Each repeat doubles it, up to [FAILED_RATE_MEMORY_MS]. */
  const val LOW_CAP_HOLD_MS = 60_000L

  /** N53: 60 s × 2³ = 480 s, past [FAILED_RATE_MEMORY_MS], so a low cap's hold never grows past today's 5 min. */
  const val LOW_CAP_MAX_REPEATS = 3
  const val CLEAN_EGRESS_TICKS = 10

  /** At most one `bitrate-held` line in this long: R-990P's 18 min hold reads as 18 lines, not 108. */
  const val HELD_LINE_MS = 60_000L

  /** At most one `bitrate-floor` line in this long, as for [HELD_LINE_MS]. */
  const val FLOOR_LINE_MS = HELD_LINE_MS

  /**
   * N65 fix round 1 (review item 2; the controller's ruling, 2026-12-02): at most one `overshoot` line in this long, as
   * for [HELD_LINE_MS]. Each re-ask still reaches the encoder; the line keeps Send's 1,000 lines for events, at the cost
   * of a coarser trace of the ratio (a 3 h match at one swing a minute wrote 806 lines, the review's model).
   */
  const val OVERSHOOT_LINE_MS = HELD_LINE_MS

  /** A drop within this long of the link failing restarts at half; later, at the healthy target. */
  const val FAILING_LOOKBACK_MS = 10_000L

  /** RTMPS has no latency window. How long a cut waits before drops speak for the new rate. */
  const val RTMPS_DRAIN_MS = 2_000
  private const val CUT_ON_DROPS_PERCENT = 50L
  private const val CUT_ON_BACKLOG_PERCENT = 75L
  private const val ESTIMATE_HEADROOM_PERCENT = 80L
  private const val EGRESS_HEADROOM_PERCENT = 80L

  /** Clean means a send buffer under a tenth of the latency: drained, not merely draining. */
  private const val CLEAN_BUFFER_DIVISOR = 10

  /**
   * N65 (R-SRRA, build 1549): VBR overshot its target 1.4-1.6 times on a busy picture, so the target that choked a link
   * was not the rate it carried. A sample of the encoder's output over its target is held to 1.0-2.0 before it moves the
   * ratio: a quiet picture never asks the encoder for more than the desired output, and a burst never for less than
   * half. The brief's bounds (owner direction, 2026-12-01), set as the controller's numbers.
   */
  const val RATIO_MIN_PERMILLE = 1_000
  const val RATIO_MAX_PERMILLE = 2_000

  /**
   * N65 fix round 1 (review item 1; the controller's ruling, 2026-12-02: fast to protect the link, slow to relax): a
   * sample over the ratio moves it half the way to it, so a quiet picture turning busy is asked its corrected target
   * within two settled samples (1.15 to a steady 1.5: the output 1.30, then 1.13, then 1.06 times the desired output),
   * where a tenth took 20 s to close 80% of the gap, in the choke class N65 fixes (R-SRRA, 21:16:24). The cost if wrong:
   * after one busy burst the ratio stays high about 15 s, relaxing a tenth a sample (N65), a slightly softer picture,
   * no choke.
   */
  const val RATIO_RISE_PERCENT = 50

  /**
   * N65: a sample under the ratio moves it a tenth of the way to it, about a 10 s average at the Link poller's 1 s, so a
   * quiet second in a busy picture does not ask the encoder for more. The controller's number.
   */
  const val RATIO_FALL_PERCENT = 10

  /**
   * N65: no sample within 2 s of the encoder's target changing, or of frames coming back after a gap: a second's reading
   * that straddles the change measures neither rate. The controller's number.
   */
  const val RATIO_SETTLE_MS = 2_000L

  /**
   * N65: frames flow while our camera's last frame is under 1 s old, one Link reading's interval. The frames poller reads
   * 501-520 ms apart on a device (F-S7-3), so a flowing second always holds one; the stall watch's 500 ms sample
   * ([StallWatchdog.FRAME_SAMPLE_MS]) would call a late read a gap. The controller's number.
   */
  const val FRAMES_FLOWING_MS = 1_000L

  /**
   * N65: the ratio alone re-asks the encoder only when the target it would ask is 5% or more from the one it has, so the
   * average's drift is not a `SetBitrate` and a `bitrate` line every second. A move of the desired output asks exactly.
   * The controller's number.
   */
  const val ASK_STEP_PERCENT = 5L

  /**
   * N65's room (owner direction, 2026-12-01: raise only when the output fits what the link has shown it carries). A cut
   * in the last minute is the link showing a limit; within it a raise takes the output to no more than [ROOM_PERCENT] of
   * the most egress the link carried cleanly in the same minute. Outside it a raise probes, as F-P5-7 tests it: a link
   * that has failed nothing has shown no limit above what it was offered, and a rule that bound every raise to what was
   * already carried would never raise. A minute is N53's low hold and twice the cut's 30 s wait, so the room binds the
   * raises from 30 to 60 s after a cut. The controller's number.
   */
  const val ROOM_WINDOW_MS = 60_000L

  /**
   * N65: the output a raise may reach within [ROOM_WINDOW_MS] of a cut, as a share of the best clean egress: 10% for
   * VBR's seconds over its mean (R-SRRA's tap: 6-20%) less SRT's own headers in the egress. The controller's number.
   */
  const val ROOM_PERCENT = 90L

  fun sessionStarted(): Regulation = Regulation(Encode.START_BPS)

  /**
   * N65: the encoder's target for [desiredBps] of output at [ratioPermille], never under the floor. Proposed ruling (the
   * controller's to make): the floor is the encoder's, as it was, so the picture at the floor is no worse than today's,
   * and its output is the ratio's share over it (R-SRRA: about 0.8 Mb/s at 500k). The desired output's own floor stays
   * 500k, so R-RTRF's floor cuts, N53's low cap and the link-stuck watch read as before.
   */
  fun askedFor(desiredBps: Int, ratioPermille: Int): Int =
    (desiredBps.toLong() * 1_000 / ratioPermille).toInt().coerceAtLeast(Encode.FLOOR_BPS)

  /** N65: a connect configures the encoder afresh, so it asks exactly, wherever [ASK_STEP_PERCENT]'s band left it. */
  fun connecting(state: Regulation): Regulation = state.copy(askedBps = askedFor(state.targetBps, state.ratioPermille))

  /**
   * N53 (owner ruling, 2026-11-26), superseding N49 fix round 1's "the target and the cut stand": a connection on a new
   * network (a replaced switch, an attempt asked on another network, or a connection remade while the network was not
   * validated, which validation then confirms) is a new link. What the old one failed, cut and carried says nothing of
   * it: the failed rate, the cut's 30 s wait, the failing mark and the egress a cut is sized from are forgotten, so Weak
   * signal (`poor-uplink`) clears, and a target under the start rate restarts at it, as a session does. A target over it
   * stands: a new network is no reason to cut. F-P5-7's tested raise still gates every raise from there, and the lines'
   * own minutes and counts are kept.
   */
  fun newNetwork(state: Regulation): Regulation {
    val target = maxOf(state.targetBps, Encode.START_BPS)
    return state
      .copy(
        targetBps = target,
        lastCutAtMs = null,
        failed = null,
        failingAtMs = null,
        cleanEgressBps = emptyList(),
        healthyTargetBps = target,
        healthyAtMs = null,
        carried = emptyList(),
      )
      .cleanWaitRestarted(null)
      .askedAgain(moved = target != state.targetBps)
  }

  /**
   * A new attempt keeps the target, the cut and the failed rate. Only the clean interval restarts, and N65's settle: the
   * new connection's first reading starts it.
   */
  fun attemptStarted(state: Regulation): Regulation = state.cleanWaitRestarted(null).copy(settleFromMs = null)

  /**
   * The regulator restart (P5 final soak): a drop after a clean link was the far end's, and restarts
   * at the last healthy target. Only a link that was failing within [FAILING_LOOKBACK_MS] halves.
   *
   * A clean restart forgets a rate that failed in its own episode, since the last healthy reading. A
   * failure in the same millisecond as that reading is the episode's (B7 BR-04): the failing drop wins
   * the tie. A drop ends the on-air phase, and the next reading comes a retry later, so a tie can only
   * be a reading and then a drop.
   */
  fun afterDrop(state: Regulation, nowMs: Long): Regulation {
    val failing = state.failingAtMs?.let { nowMs - it <= FAILING_LOOKBACK_MS } ?: false
    if (failing) {
      val halved = (state.targetBps / 2).coerceAtLeast(Encode.FLOOR_BPS)
      return state
        .copy(targetBps = halved, lastCutAtMs = nowMs, failed = failedAt(state, halved, nowMs))
        .cleanWaitRestarted(null)
        .askedAgain(moved = halved != state.targetBps)
    }
    val healthySince = state.healthyAtMs ?: Long.MIN_VALUE
    val failedInEpisode = state.failed?.let { it.atMs >= healthySince } ?: false
    return state
      .copy(targetBps = state.healthyTargetBps, failed = if (failedInEpisode) null else state.failed)
      .cleanWaitRestarted(null)
      .askedAgain(moved = state.healthyTargetBps != state.targetBps)
  }

  /** [regulate]'s next state alone. */
  fun next(state: Regulation, link: LinkSample?, nowMs: Long, transport: Transport, srtLatencyMs: Int): Regulation =
    regulate(state, link, nowMs, transport, srtLatencyMs).state

  /**
   * One reading in: the next state, the rule that moved the target, and a `bitrate-held` line when one is due.
   *
   * @param link null when nothing could be read, which holds the target and the clean wait. A reading
   *   with no usable send buffer ([usableBufferMs]) is still judged on its drops and loss.
   * @param measurable N65: whether a reading may measure the encoder's ratio: our own camera's frames, a frame within the
   *   last [FRAMES_FLOWING_MS], and not within N64's window after a lock, a wake or a focus change (the session
   *   machine's `measurable`). A reading without it measures no ratio, and the next one with it starts the settle again.
   */
  fun regulate(
    state: Regulation,
    link: LinkSample?,
    nowMs: Long,
    transport: Transport,
    srtLatencyMs: Int,
    measurable: Boolean = true,
  ): Regulated {
    val measured = measured(state, link, nowMs, measurable)
    val current = measured.copy(targetBps = measured.targetBps.coerceIn(Encode.FLOOR_BPS, Encode.CEILING_BPS))
    val judged = if (link == null) Regulated(current) else judged(current, link, nowMs, transport, srtLatencyMs)
    val moved = judged.state.targetBps != state.targetBps
    val asked = asked(judged.state, moved, nowMs)
    // A cut or a raise names the move, after a clamp too. A target no rule moved can only have moved by the clamp, and
    // a target still where it was did not move at all, whatever ran: a cut at the floor lands on it. N65: the encoder's
    // target moved by the ratio alone is an overshoot move.
    val move =
      when {
        moved -> judged.move ?: BitrateMove.CLAMP
        asked.askedBps != state.askedBps -> BitrateMove.OVERSHOOT
        else -> null
      }
    if (move == BitrateMove.OVERSHOOT) return overshoot(judged.copy(state = asked), nowMs)
    return judged.copy(state = asked, move = move)
  }

  /**
   * N65 fix round 1: the ratio alone re-asked the encoder. The first re-ask since [OVERSHOOT_LINE_MS] is said, with the
   * count since the last line, this one included, as `bitrate-held` counts; the others move the encoder and say nothing.
   */
  private fun overshoot(regulated: Regulated, nowMs: Long): Regulated {
    val state = regulated.state
    val count = state.overshootAsks + 1
    if (since(state.overshootSaidAtMs, nowMs) < OVERSHOOT_LINE_MS) return regulated.copy(state = state.copy(overshootAsks = count), move = null)
    return regulated.copy(state = state.copy(overshootAsks = 0, overshootSaidAtMs = nowMs), move = BitrateMove.OVERSHOOT, overshoot = count)
  }

  /**
   * N65: a reading's sample of the encoder's output over its target, held to [RATIO_MIN_PERMILLE]-[RATIO_MAX_PERMILLE],
   * moves the ratio [RATIO_RISE_PERCENT] of the way to it when it is over the ratio and [RATIO_FALL_PERCENT] when under,
   * when the reading is [measurable], it measured some output, and the settle has run [RATIO_SETTLE_MS]. A reading with
   * no output while measurable (the muxer's stall; review item 8) starts the settle again, as a frames gap does, so the
   * catch-up after it is no sample. A reading with no count at all (RTMPS) leaves it.
   */
  private fun measured(state: Regulation, link: LinkSample?, nowMs: Long, measurable: Boolean): Regulation {
    if (!measurable) return state.copy(settleFromMs = null)
    val media = link?.mediaBps ?: return state
    if (media <= 0) return state.copy(settleFromMs = null)
    val from = state.settleFromMs ?: return state.copy(settleFromMs = nowMs)
    if (nowMs - from < RATIO_SETTLE_MS) return state
    val sample = (media * 1_000 / state.askedBps).coerceIn(RATIO_MIN_PERMILLE.toLong(), RATIO_MAX_PERMILLE.toLong()).toInt()
    val weight = if (sample > state.ratioPermille) RATIO_RISE_PERCENT else RATIO_FALL_PERCENT
    return state.copy(ratioPermille = state.ratioPermille + (sample - state.ratioPermille) * weight / 100)
  }

  /** N65: a moved desired output asks the encoder exactly; the ratio alone re-asks it at [ASK_STEP_PERCENT] off. */
  private fun asked(state: Regulation, moved: Boolean, nowMs: Long): Regulation {
    val ideal = askedFor(state.targetBps, state.ratioPermille)
    val off = Math.abs(ideal - state.askedBps).toLong() * 100 >= state.askedBps.toLong() * ASK_STEP_PERCENT
    if (ideal == state.askedBps || !(moved || off)) return state
    return state.copy(askedBps = ideal, settleFromMs = nowMs)
  }

  private fun judged(current: Regulation, link: LinkSample, nowMs: Long, transport: Transport, srtLatencyMs: Int): Regulated {
    val windowMs = if (transport == Transport.SRT) srtLatencyMs else RTMPS_DRAIN_MS
    val marked = if (failing(link, transport)) current.copy(failingAtMs = nowMs) else current
    val dropping = link.droppedPackets > 0
    val draining = marked.lastCutAtMs?.let { nowMs - it < windowMs } ?: false
    val sendBufferMs =
      usableBufferMs(link, transport) ?: return withoutBuffer(marked, link, nowMs, dropping && !draining)
    val backlogged = sendBufferMs >= windowMs / 2
    val clean = !dropping && link.lostPackets <= 0 && sendBufferMs < windowMs / CLEAN_BUFFER_DIVISOR
    return when {
      dropping && !draining -> cut(marked, link, nowMs, CUT_ON_DROPS_PERCENT, BitrateMove.DROPS)
      backlogged && !draining -> cut(marked, link, nowMs, CUT_ON_BACKLOG_PERCENT, BitrateMove.BACKLOG)
      !clean -> Regulated(marked.cleanWaitRestarted(nowMs))
      else -> raiseIfDue(carriedCleanly(marked, link, nowMs), nowMs)
    }
  }

  /**
   * RootEncoder copy, item 2: a raise from [targetBps] towards [aimBps] ([raiseAim]) is the largest of [RAISE_GAP_PERCENT]
   * of the gap, [RAISE_MIN_PERCENT] of the target and [RAISE_STEP_BPS], each rounded down. An aim at or under the target
   * makes the gap's share nothing or less, so the others win. The raise is then held to every cap ([raiseIfDue]). RootEncoder's ceiling, which a cut may
   * only halve once in a row, is not taken (conflict C2-2): a failed rate's cap names the rate a link failed, and stays
   * under it.
   */
  fun raiseStepBps(targetBps: Int, aimBps: Int): Int {
    val gap = (aimBps.toLong() - targetBps) * RAISE_GAP_PERCENT / 100
    val least = targetBps.toLong() * RAISE_MIN_PERCENT / 100
    return maxOf(gap, least, RAISE_STEP_BPS.toLong()).toInt()
  }

  /**
   * RootEncoder copy, item 2 (conflict C2-5, ours wins): what a raise's gap is measured to: the ceiling, N65's room, and
   * 80% of a failed rate while it is remembered ([remembersMs]), even once a low cap's short hold ([lowCapHoldMs]) has run
   * out, as RootEncoder's ceiling outlives a failure. So after N53's low hold a link that failed near a rate is probed
   * past it by the least step, as before, and N53's oscillation guard sees the next failure as a repeat; a gap to the
   * ceiling would leap far past it and fail at a rate whose cap is no low cap, resetting the guard.
   */
  fun raiseAim(state: Regulation, nowMs: Long): Int {
    val remembered = state.failed?.takeIf { nowMs - it.atMs < remembersMs(it) }?.let(::capOf) ?: Encode.CEILING_BPS
    return minOf(Encode.CEILING_BPS, remembered, roomCap(state, nowMs))
  }

  /**
   * How long [failed] aims a raise's gap ([raiseAim]): a low cap for its hold and [FAILED_RATE_MEMORY_MS] after, the
   * window in which N53 counts a new failure as a repeat ([repeatsAfter]); any other for its 5-min hold.
   */
  fun remembersMs(failed: FailedRate): Long = if (capOf(failed) < LOW_CAP_BPS) holdMs(failed) + FAILED_RATE_MEMORY_MS else FAILED_RATE_MEMORY_MS

  /** 80% of a rate that failed less than its hold ago ([holdMs]); otherwise the ceiling. */
  fun raiseCap(state: Regulation, nowMs: Long): Int =
    state.failed?.takeIf { nowMs - it.atMs < holdMs(it) }?.let(::capOf) ?: Encode.CEILING_BPS

  private fun capOf(failed: FailedRate): Int = failed.bps / 100 * FAILED_RATE_PERCENT

  /**
   * N65: within [ROOM_WINDOW_MS] of a cut, [ROOM_PERCENT] of the most egress carried cleanly in that minute, never under
   * [LOW_CAP_BPS], N53's range, so recovery from the floor is N53's alone; otherwise, or with nothing carried, the ceiling.
   */
  fun roomCap(state: Regulation, nowMs: Long): Int {
    if (since(state.lastCutAtMs, nowMs) >= ROOM_WINDOW_MS) return Encode.CEILING_BPS
    val best = state.carried.maxOfOrNull { it.egressBps } ?: return Encode.CEILING_BPS
    return (best * ROOM_PERCENT / 100).toInt().coerceAtLeast(LOW_CAP_BPS)
  }

  /** How long [failed] caps raises: a low cap's short hold ([lowCapHoldMs]), or [FAILED_RATE_MEMORY_MS]. */
  fun holdMs(failed: FailedRate): Long = if (capOf(failed) < LOW_CAP_BPS) lowCapHoldMs(failed.repeats) else FAILED_RATE_MEMORY_MS

  /** N53: [LOW_CAP_HOLD_MS], doubled for each repeat, never past [FAILED_RATE_MEMORY_MS]. */
  fun lowCapHoldMs(repeats: Int): Long =
    minOf(LOW_CAP_HOLD_MS shl repeats.coerceIn(0, LOW_CAP_MAX_REPEATS), FAILED_RATE_MEMORY_MS)

  /**
   * The send buffer, or null when it has no value to judge: negative (P5: −336, "a reading artefact to
   * keep out of any threshold"), or missing on SRT, which always reports one. RTMPS has none: empty.
   */
  private fun usableBufferMs(link: LinkSample, transport: Transport): Int? {
    val reported = link.sendBufferMs ?: return if (transport == Transport.SRT) null else 0
    return reported.takeIf { it >= 0 }
  }

  /**
   * Only the buffer's value is unknown (F-P5-5). Drops still cut, since P5 saw every SRT failure as
   * sender drops, and loss has already marked the link failing; neither is clean. A quiet reading holds.
   */
  private fun withoutBuffer(state: Regulation, link: LinkSample, nowMs: Long, cutDue: Boolean): Regulated =
    when {
      cutDue -> cut(state, link, nowMs, CUT_ON_DROPS_PERCENT, BitrateMove.DROPS)
      link.droppedPackets > 0 || link.lostPackets > 0 -> Regulated(state.cleanWaitRestarted(nowMs))
      else -> Regulated(state)
    }

  /** Loss is the SRT link failing; a far end that stops acknowledging drops packets but reports none. */
  private fun failing(link: LinkSample, transport: Transport): Boolean =
    if (transport == Transport.SRT) link.lostPackets > 0 else link.droppedPackets > 0

  private fun cut(state: Regulation, link: LinkSample, nowMs: Long, percent: Long, move: BitrateMove): Regulated {
    val byFactor = state.targetBps.toLong() * percent / 100
    val byEstimate =
      link.bandwidthBps?.takeIf { it > 0 }?.let { it * ESTIMATE_HEADROOM_PERCENT / 100 - Encode.AUDIO_BPS }
        ?: Long.MAX_VALUE
    val byEgress =
      state.cleanEgressBps
        .takeIf { it.isNotEmpty() }
        ?.let { it.sum() / it.size * EGRESS_HEADROOM_PERCENT / Encode.EGRESS_OVERHEAD_PERCENT - Encode.AUDIO_BPS }
        ?: Long.MAX_VALUE
    val target = minOf(byFactor, byEstimate, byEgress).coerceIn(Encode.FLOOR_BPS.toLong(), state.targetBps.toLong()).toInt()
    val next = state.copy(targetBps = target, lastCutAtMs = nowMs, failed = failedAt(state, target, nowMs)).cleanWaitRestarted(nowMs)
    return if (target == state.targetBps) atFloor(next, nowMs, move) else Regulated(next, move)
  }

  /**
   * The rate a cut to [target] failed. R-RTRF (N49): a cut that cannot lower the target, which is already at the floor,
   * failed no new rate, so it keeps the one it had. Recording the floor itself capped raises at 80% of it, under the
   * floor, for [FAILED_RATE_MEMORY_MS] after the last such cut: the link came back and the target stayed at 500k. A cut
   * that lowers the target names the rate it left, a clamp onto the floor included.
   */
  private fun failedAt(state: Regulation, target: Int, nowMs: Long): FailedRate? =
    if (target == state.targetBps) state.failed else FailedRate(state.targetBps, nowMs, repeatsAfter(state.failed, nowMs))

  /**
   * N53: the guard against probing a bad link every minute. A rate that fails within [FAILED_RATE_MEMORY_MS] of the last
   * low cap's hold running out is the link failing again where it failed before, so the next hold doubles, up to
   * [LOW_CAP_MAX_REPEATS]. Any other failure is a first: a cascade inside a hold, a cap of [LOW_CAP_BPS] or more, or one
   * long after.
   */
  private fun repeatsAfter(last: FailedRate?, nowMs: Long): Int {
    if (last == null || capOf(last) >= LOW_CAP_BPS) return 0
    val hold = holdMs(last)
    val since = nowMs - last.atMs
    return if (since >= hold && since < hold + FAILED_RATE_MEMORY_MS) (last.repeats + 1).coerceAtMost(LOW_CAP_MAX_REPEATS) else 0
  }

  /**
   * R-RTRF: a cut that found the target at the floor. It is still a cut, so it moves [Regulation.lastCutAtMs]: a backlog
   * or drops at 500k are a real poor uplink, the one the phone is sending on, so Weak signal (`poor-uplink`) stays true
   * and the raise waits [RAISE_AFTER_CUT_MS] from it. Nothing moves, so no `bitrate` line says it: the first such cut
   * since [FLOOR_LINE_MS] is said as `bitrate-floor`, with the count since the last line.
   */
  private fun atFloor(state: Regulation, nowMs: Long, move: BitrateMove): Regulated {
    val count = state.floorCuts + 1
    if (since(state.floorSaidAtMs, nowMs) < FLOOR_LINE_MS) return Regulated(state.copy(floorCuts = count, floorReason = move), move)
    return Regulated(state.copy(floorCuts = 0, floorSaidAtMs = nowMs, floorReason = move), move, floor = FloorCut(move, count))
  }

  private fun carriedCleanly(state: Regulation, link: LinkSample, nowMs: Long): Regulation {
    val interval =
      state.copy(
        cleanSinceMs = state.cleanSinceMs ?: nowMs,
        healthyTargetBps = state.targetBps,
        healthyAtMs = nowMs,
      )
    val egress = link.egressBps ?: return interval
    return interval.copy(
      cleanEgressBps = (state.cleanEgressBps + egress).takeLast(CLEAN_EGRESS_TICKS),
      intervalEgressTicks = (state.intervalEgressTicks + 1).coerceAtMost(CLEAN_EGRESS_TICKS),
      carried = (state.carried + Carried(nowMs, egress)).filter { nowMs - it.atMs < ROOM_WINDOW_MS },
    )
  }

  /** A due raise the interval did not test restarts the wait (F-P5-7): a quiet picture holds. */
  private fun raiseIfDue(state: Regulation, nowMs: Long): Regulated {
    val due =
      since(state.cleanSinceMs, nowMs) >= RAISE_INTERVAL_MS &&
        since(state.lastRaiseAtMs, nowMs) >= RAISE_INTERVAL_MS &&
        since(state.lastCutAtMs, nowMs) >= RAISE_AFTER_CUT_MS
    val step = state.targetBps + raiseStepBps(state.targetBps, raiseAim(state, nowMs))
    val raised = minOf(step, Encode.CEILING_BPS, raiseCap(state, nowMs), roomCap(state, nowMs))
    val mean = intervalEgressBps(state)
    return when {
      !due || raised <= state.targetBps -> Regulated(state)
      mean != null && mean >= gateBps(state.targetBps) -> {
        val next = state.copy(targetBps = raised, lastRaiseAtMs = nowMs, untestedRaises = 0).cleanWaitRestarted(nowMs)
        Regulated(next, BitrateMove.RAISE, tested = Tested(mean, state.untestedRaises))
      }
      else -> held(state, nowMs)
    }
  }

  /**
   * F-P5-7's gate at [targetBps]: [TESTED_PERCENT] of the expected egress, rounded up, so the least whole egress that
   * passes (review of #23: rounded down, the held line named a gate 1 b/s under the one that held it).
   */
  fun gateBps(targetBps: Int): Long = (Encode.expectedEgressBps(targetBps) * TESTED_PERCENT + 99) / 100

  /**
   * The gate held a due raise. The first since [HELD_LINE_MS] is said, with the count since the last line said or the
   * last raise, which says its own ([Tested.heldBefore]).
   */
  private fun held(state: Regulation, nowMs: Long): Regulated {
    val count = state.untestedRaises + 1
    val waiting = state.cleanWaitRestarted(nowMs)
    if (since(state.heldSaidAtMs, nowMs) < HELD_LINE_MS) return Regulated(waiting.copy(untestedRaises = count))
    val line = HeldRaise(state.targetBps, intervalEgressBps(state), gateBps(state.targetBps), count)
    return Regulated(waiting.copy(untestedRaises = 0, heldSaidAtMs = nowMs), held = line)
  }

  /** The mean egress of the current clean interval's readings; null when none measured any. */
  private fun intervalEgressBps(state: Regulation): Long? {
    val readings = state.cleanEgressBps.takeLast(state.intervalEgressTicks).ifEmpty { return null }
    return readings.sum() / readings.size
  }

  private fun Regulation.cleanWaitRestarted(atMs: Long?): Regulation =
    copy(cleanSinceMs = atMs, intervalEgressTicks = 0)

  /** N65: a drop or a new network that [moved] the desired output asks the encoder it exactly; the settle restarts. */
  private fun Regulation.askedAgain(moved: Boolean): Regulation =
    copy(askedBps = if (moved) askedFor(targetBps, ratioPermille) else askedBps, settleFromMs = null)

  private fun since(atMs: Long?, nowMs: Long): Long = atMs?.let { nowMs - it } ?: Long.MAX_VALUE
}
