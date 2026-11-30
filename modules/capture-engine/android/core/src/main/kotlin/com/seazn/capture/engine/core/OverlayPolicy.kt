package com.seazn.capture.engine.core

/** Stage A: the score page's state as the snapshot names it (`overlay`). */
enum class OverlayWord(override val wire: String) : Wire {
  /** No page named, or the server draws nothing the phone hosts. */
  OFF("off"),
  LOADING("loading"),
  READY("ready"),

  /** The page lost its feed: still drawn until [OverlayPolicy.REMOVE_AFTER_MS] of it, then not, until fresh. */
  STALE("stale"),

  /** The page failed or never said ready: nothing drawn, a reload waits its backoff. */
  FAILED("failed"),

  /** The page may not be shown: off the build's Seazn host, empty, or the display refused. Nothing loads. */
  REFUSED("refused"),
}

/**
 * What the score page said through its one channel to the app, its title (`seazn-overlay:ready`, `alive:<n>`, `stale`,
 * `fresh`; Global Constraints), or what the host saw happen to it ([Failed]: a load error or a crash; [DisplayRefused]:
 * the private display could not be made). The title's parsing is the host's (Task 6); anything else it ignores.
 */
sealed interface PageSignal {
  data object Ready : PageSignal

  data object Alive : PageSignal

  data object Stale : PageSignal

  data object Fresh : PageSignal

  data object Failed : PageSignal

  data object DisplayRefused : PageSignal

  /**
   * A sponsor card went on air, or came off ([CardOff]), by its moment id (sponsor airtime spec §6.3). Card words are
   * not health (cross-check I4): [OverlayPolicy] returns its state unchanged for them, whatever the page's word.
   */
  data class CardOn(val momentId: String) : PageSignal

  data class CardOff(val momentId: String) : PageSignal
}

/** Where a config's overlay came from: a held broadcast's descriptor, or the waiting fields. */
sealed interface OverlayFrom {
  data class Descriptor(val sid: String) : OverlayFrom

  data class Waiting(val heldSid: String?) : OverlayFrom
}

/**
 * The policy's memory, opaque to callers: hand back what the last call returned. It holds the page's URL inside
 * [ScoreOverlay], whose `toString` masks it, so printing a state never prints the credential.
 */
data class OverlayState(
  internal val overlay: ScoreOverlay? = null,
  /** The broadcast whose descriptor the overlay came from: waiting answers are not read while that one is held. */
  internal val heldSid: String? = null,
  /** The page an answer with none took away, kept so the same page coming back keeps its backoff ([failures]). */
  internal val last: ScoreOverlay? = null,
  internal val word: OverlayWord = OverlayWord.OFF,
  internal val loadingSinceMs: Long = 0,
  /** The last ready, alive or fresh: the page's proof of life. */
  internal val heardAtMs: Long = 0,
  internal val staleSinceMs: Long = 0,
  /** Stale because the page fell silent, not because it said so: then an alive is proof of recovery too. */
  internal val staleBySilence: Boolean = false,
  /** A stale page past [OverlayPolicy.REMOVE_AFTER_MS]: no longer drawn. */
  internal val removed: Boolean = false,
  /** Failures since the page was last ready: the backoff's attempt. */
  internal val failures: Int = 0,
  internal val reloadAtMs: Long? = null,
)

/**
 * One decision: the word, what each output draws, a URL to load now ([load], else null), when a pending reload is due
 * ([reloadAtMs], while [OverlayWord.FAILED]) and the record lines to write. No line carries a URL; [toString] masks
 * [load].
 */
data class OverlayOut(
  val word: OverlayWord,
  val drawPreview: Boolean,
  val drawEncoder: Boolean,
  val load: String?,
  val reloadAtMs: Long?,
  val lines: List<RecordEntry>,
) {
  override fun toString(): String =
    "OverlayOut(word=$word, drawPreview=$drawPreview, drawEncoder=$drawEncoder, load=${load?.let { "***" }}, reloadAtMs=$reloadAtMs, lines=$lines)"
}

/**
 * Stage A: when the web score page is loaded, drawn, held stale, removed and reloaded. Pure: the clock is the caller's
 * `nowMs`, the page and the outputs are the caller's to drive from each [OverlayOut], and the caller ticks it
 * ([onTick]) at least once a second while the word is not [OverlayWord.OFF].
 *
 * - **Who draws.** Only [ScoreSource.PHONE] draws into the encoder; [ScoreSource.SERVER] draws the preview alone. Every
 *   answer is honoured: a later `server`, or none, takes the score out of the encoder.
 * - **Descriptor wins.** A config from a broadcast's descriptor ([OverlayFrom.Descriptor]) latches its sid: a waiting
 *   answer ([OverlayFrom.Waiting]) naming that sid as held is ignored. A waiting answer with no broadcast held, or
 *   another one, ends the latch by itself and is read; a new sid's descriptor replaces the last one's. [initial] is for
 *   a cold start: a rebuild after process death loads afresh.
 * - **Host.** A URL is loaded only when https on the build's Seazn host ([Hosts.onSeazn]); an empty, blank or foreign
 *   one is [OverlayWord.REFUSED] and said once.
 * - **Same page.** The same URL again never reloads, whatever its source: a court code repeats it every beat.
 * - **Drawn after ready.** Nothing is drawn until the page says ready; no ready within [READY_WITHIN_MS] is a failure.
 * - **Stale.** The page saying stale, or [SILENT_MS] without an alive, is stale. It stays drawn until stale for
 *   [REMOVE_AFTER_MS] continuously, then is removed from both outputs until fresh, which restores it at once.
 * - **Failure.** Nothing drawn; a reload after [BACKOFF_MS] by attempt, the last for every later one. Ready, fresh or
 *   a different URL resets it; the same URL taken away by an answer with none and named again in the same broadcast
 *   keeps its count, and waits for a reload still due.
 *
 * A transition table, exempt from the function-length rule (AGENTS §12).
 */
object OverlayPolicy {
  /** No ready this long after a load is a failure (controller's ruling 3, Task 2). */
  const val READY_WITHIN_MS = 30_000L

  /** No alive this long counts as stale (Global Constraints; the page says alive every 10 s). */
  const val SILENT_MS = 30_000L

  /** Stale this long, continuously, removes the score from both outputs (Global Constraints). */
  const val REMOVE_AFTER_MS = 60_000L

  /** The reload's wait by attempt, the last for every later attempt (Global Constraints). */
  val BACKOFF_MS = listOf(2_000L, 4_000L, 8_000L, 16_000L, 30_000L)

  fun initial(): OverlayState = OverlayState()

  fun onConfig(s: OverlayState, overlay: ScoreOverlay?, from: OverlayFrom, env: Environment, nowMs: Long): Pair<OverlayState, OverlayOut> {
    val sid =
      when (from) {
        is OverlayFrom.Descriptor -> from.sid
        is OverlayFrom.Waiting -> if (s.heldSid != null && from.heldSid == s.heldSid) return s to out(s) else null
      }
    val current = s.overlay
    if (overlay == null) {
      if (current == null) {
        // A URL's backoff belongs to one broadcast: a new sid starts clean.
        val next = if (sid != s.heldSid) s.copy(heldSid = sid, last = null, failures = 0, reloadAtMs = null) else s.copy(heldSid = sid)
        return next to out(next)
      }
      // A URL's backoff belongs to one broadcast: an answer that opens a new sid does not hand it on.
      val off =
        if (sid != s.heldSid) OverlayState(heldSid = sid)
        else OverlayState(heldSid = sid, last = current, failures = s.failures, reloadAtMs = s.reloadAtMs)
      return off to out(off, lines = listOf(source(NONE)))
    }
    if (current != null && overlay.url == current.url && sid != s.heldSid) {
      // The same page under a new broadcast inherits no backoff. A failed page reloads at once; any other is kept as
      // it is, so a rejoin of the same match never reloads a healthy page.
      val fresh = s.copy(overlay = overlay, heldSid = sid, failures = 0, reloadAtMs = null)
      if (s.word != OverlayWord.FAILED) return fresh to out(fresh, lines = sourceChange(s, overlay))
      val reloading = fresh.copy(word = OverlayWord.LOADING, loadingSinceMs = nowMs)
      return reloading to out(reloading, load = overlay.url, lines = listOf(source(overlay.source.wire)))
    }
    if (current != null && overlay.url == current.url) {
      val same = s.copy(overlay = overlay, heldSid = sid)
      return same to out(same, lines = sourceChange(s, overlay))
    }
    if (!Hosts.onSeazn(overlay.url, env)) {
      val refused = OverlayState(overlay = overlay, heldSid = sid, word = OverlayWord.REFUSED)
      return refused to out(refused, lines = listOf(refused(HOST)))
    }
    val said = listOf(source(overlay.source.wire))
    if (sid == s.heldSid && overlay.url == s.last?.url && s.failures > 0) {
      val due = s.reloadAtMs
      if (due != null && nowMs < due) {
        val waiting = OverlayState(overlay = overlay, heldSid = sid, word = OverlayWord.FAILED, failures = s.failures, reloadAtMs = due)
        return waiting to out(waiting, lines = said)
      }
      val reloading = OverlayState(overlay = overlay, heldSid = sid, word = OverlayWord.LOADING, loadingSinceMs = nowMs, failures = s.failures)
      return reloading to out(reloading, load = overlay.url, lines = said)
    }
    val loading = OverlayState(overlay = overlay, heldSid = sid, word = OverlayWord.LOADING, loadingSinceMs = nowMs)
    return loading to out(loading, load = overlay.url, lines = said)
  }

  fun onSignal(s: OverlayState, signal: PageSignal, nowMs: Long): Pair<OverlayState, OverlayOut> {
    if (s.word == OverlayWord.OFF || s.word == OverlayWord.REFUSED) return s to out(s)
    if (signal == PageSignal.DisplayRefused) {
      val refused = s.copy(word = OverlayWord.REFUSED, reloadAtMs = null, removed = false)
      return refused to out(refused, lines = listOf(refused(DISPLAY)))
    }
    if (s.word == OverlayWord.FAILED) return s to out(s)
    return when (signal) {
      PageSignal.Ready ->
        when (s.word) {
          OverlayWord.LOADING -> ready(s, nowMs)
          OverlayWord.STALE -> fresh(s, nowMs)
          else -> heard(s, nowMs)
        }
      PageSignal.Alive ->
        when {
          s.word == OverlayWord.READY -> heard(s, nowMs)
          s.word == OverlayWord.STALE && s.staleBySilence -> fresh(s, nowMs)
          else -> s to out(s)
        }
      PageSignal.Stale ->
        when (s.word) {
          OverlayWord.READY -> stale(s, nowMs, bySilence = false)
          // Already stale from silence: the page's own word now holds it, so only fresh ends it; the 60 s run on.
          OverlayWord.STALE -> s.copy(staleBySilence = false).let { it to out(it) }
          else -> s to out(s)
        }
      PageSignal.Fresh ->
        when (s.word) {
          OverlayWord.STALE -> fresh(s, nowMs)
          OverlayWord.READY -> heard(s, nowMs)
          else -> s to out(s)
        }
      PageSignal.Failed -> failed(s, nowMs)
      PageSignal.DisplayRefused -> s to out(s)
      // Spec §6.3, I4: only a health word proves the page alive; a card word is the proof's, never the policy's.
      is PageSignal.CardOn, is PageSignal.CardOff -> s to out(s)
    }
  }

  fun onTick(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut> =
    when (s.word) {
      OverlayWord.LOADING -> if (nowMs - s.loadingSinceMs >= READY_WITHIN_MS) failed(s, nowMs) else s to out(s)
      OverlayWord.READY -> {
        if (nowMs - s.heardAtMs < SILENT_MS) {
          s to out(s)
        } else {
          val (stale, said) = stale(s, s.heardAtMs + SILENT_MS, bySilence = true)
          // A late tick may already be past the removal too: one tick, both lines.
          val (after, removed) = onTick(stale, nowMs)
          after to removed.copy(lines = said.lines + removed.lines)
        }
      }
      OverlayWord.STALE -> {
        if (s.removed || nowMs - s.staleSinceMs < REMOVE_AFTER_MS) {
          s to out(s)
        } else {
          val gone = s.copy(removed = true)
          gone to out(gone, lines = listOf(removed(STALE)))
        }
      }
      OverlayWord.FAILED -> {
        val due = s.reloadAtMs
        if (due == null || nowMs < due) {
          s to out(s)
        } else {
          val loading = s.copy(word = OverlayWord.LOADING, loadingSinceMs = nowMs, reloadAtMs = null)
          loading to out(loading, load = s.overlay?.url)
        }
      }
      OverlayWord.OFF, OverlayWord.REFUSED -> s to out(s)
    }

  private fun ready(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut> {
    val ready = s.copy(word = OverlayWord.READY, heardAtMs = nowMs, failures = 0)
    return ready to out(ready, lines = listOf(RecordEntry("overlay-ready", listOf("ms" to nowMs - s.loadingSinceMs))))
  }

  private fun heard(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut> {
    val heard = s.copy(heardAtMs = nowMs)
    return heard to out(heard)
  }

  private fun stale(s: OverlayState, sinceMs: Long, bySilence: Boolean): Pair<OverlayState, OverlayOut> {
    val stale = s.copy(word = OverlayWord.STALE, staleSinceMs = sinceMs, staleBySilence = bySilence, removed = false)
    return stale to out(stale, lines = listOf(RecordEntry("overlay-stale")))
  }

  private fun fresh(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut> {
    val fresh = s.copy(word = OverlayWord.READY, heardAtMs = nowMs, staleBySilence = false, removed = false, failures = 0)
    return fresh to out(fresh, lines = listOf(RecordEntry("overlay-fresh")))
  }

  /** The first failure since the page was last ready says the score went; every one says its attempt. */
  private fun failed(s: OverlayState, nowMs: Long): Pair<OverlayState, OverlayOut> {
    val attempt = s.failures + 1
    val wait = BACKOFF_MS[minOf(attempt, BACKOFF_MS.size) - 1]
    val failed = s.copy(word = OverlayWord.FAILED, failures = attempt, reloadAtMs = nowMs + wait, removed = false)
    val lines = listOf(RecordEntry("overlay-failed", listOf("attempt" to attempt)))
    return failed to out(failed, lines = if (attempt == 1) lines + removed(ERROR) else lines)
  }

  private fun out(s: OverlayState, load: String? = null, lines: List<RecordEntry> = emptyList()): OverlayOut {
    val drawn = s.word == OverlayWord.READY || (s.word == OverlayWord.STALE && !s.removed)
    return OverlayOut(
      word = s.word,
      drawPreview = drawn,
      drawEncoder = drawn && s.overlay?.source == ScoreSource.PHONE,
      load = load,
      reloadAtMs = s.reloadAtMs.takeIf { s.word == OverlayWord.FAILED },
      lines = lines,
    )
  }

  /** The source line, when the same page now names another source; a refused page says nothing new. */
  private fun sourceChange(s: OverlayState, overlay: ScoreOverlay): List<RecordEntry> {
    val said = s.overlay != null && overlay.source != s.overlay.source && s.word != OverlayWord.REFUSED
    return if (said) listOf(source(overlay.source.wire)) else emptyList()
  }

  private fun source(word: String) = RecordEntry("overlay-source", listOf("source" to word))

  private fun refused(reason: String) = RecordEntry("overlay-refused", listOf("reason" to reason))

  private fun removed(reason: String) = RecordEntry("overlay-removed", listOf("reason" to reason))

  private const val NONE = "none"
  private const val HOST = "host"
  private const val DISPLAY = "display"
  private const val STALE = "stale"
  private const val ERROR = "error"
}
