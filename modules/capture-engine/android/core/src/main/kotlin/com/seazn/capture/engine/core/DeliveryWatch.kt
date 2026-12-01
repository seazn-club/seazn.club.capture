package com.seazn.capture.engine.core

import java.net.URI

/** What the platform's HTTP client got for one playlist request. */
sealed interface FetchResult {
  data class Body(val text: String) : FetchResult

  /** 204: Cloudflare serves this when no variant is live (P5, F-P5-3's 11:05:55Z). */
  data object NoContent : FetchResult

  data class HttpError(val status: Int) : FetchResult

  data class Failed(val message: String) : FetchResult
}

data class PlaylistRequest(val id: Int, val url: String)

enum class NotDeliveredCause(override val wire: String) : Wire {
  /** The head has not moved for [DeliveryWatch.NOT_DELIVERED_MS] of publishing. */
  STALLED("stalled"),

  /**
   * It moves, but delivered media falls [DeliveryWatch.LAG_GROWTH_LIMIT_MS] further behind publishing time within a
   * minute (the final soak's drip). Stall fix C, the owner's ruling R-S1: judged only when the phone's own link failed
   * lately ([Deliveries.ownLinkFailing]); on a clean link it is waited out for up to 3 minutes, then restarted once (the
   * owner's ceiling, 2026-12-01, [LaggingCeiling]), and while it waits the broadcast reads delayed
   * ([DeliveryWatch.lagging], [Projection.viewersDelayed]).
   */
  LAGGING("lagging"),
}

data class NotDelivered(val cause: NotDeliveredCause, val stalledMs: Long, val lagGrowthMs: Long?)

data class LagPoint(val onAirMs: Long, val lagMs: Long)

/**
 * F-P5-13: an ingest session Cloudflare accepts can stop being delivered at any time, and neither
 * the phone's transport nor Cloudflare's status API sees it. This watches the delivered playlist,
 * polling the master every [POLL_MS] and re-resolving it on every poll, and compares delivered media
 * time with publishing time.
 *
 * - Manifests are dynamic: Cloudflare says never to cache, proxy or store them. Every poll is a fresh
 *   fetch of the master (plan C's HTTP client runs with its cache off), and a variant URL is only
 *   ever the one the latest master named.
 * - The master is asked for one rendition with a low `clientBandwidthHint`, so the watch follows
 *   the same rendition from poll to poll. It never downloads a segment, so the rendition's size
 *   costs nothing.
 * - Plain HLS and LL-HLS are both read. Delivered media time is completed segments plus the parts
 *   published after them; a part that rolls into a completed segment is counted once. Segments that came
 *   and went unlisted between two polls (a fetch outage, a late tick) are credited at the configured segment.
 *
 * - Only publishing time counts: an outage is the hold clock's, not a delivery stall.
 * - A variant change is not progress, and does not reset the stall clock (F-P5-2). A variant is its URL
 *   without the query: Cloudflare names its renditions with `lps` and `rcu` values new on every fetch of the
 *   master, and the watch that took those for a new variant rebaselined on every poll and called a live,
 *   advancing stream not-delivered 20 s in (F-S7-2, session 7).
 * - The variant stays on the playback URL's scheme, host and port: a master that names another is no evidence,
 *   and nothing is fetched from it (F-S7-2).
 * - The thresholds come from the segment we configure, never the playlist's `targetDuration`,
 *   which only grows as a stream goes wrong (F-P5-4).
 * - `EXT-X-ENDLIST` never means ended (H-P5-1).
 * - A failed, abandoned or unreadable fetch is no evidence either way: it never means not-delivered, and it
 *   withdraws any claim. An answer that lands after going off air is dropped.
 */
data class DeliveryWatch(
  /** The session's playback URL: the master, as Cloudflare hands it to every viewer. */
  val playbackUrl: String,
  val nextPollAtMs: Long = 0,
  val pending: PlaylistRequest? = null,
  val pendingIsMaster: Boolean = true,
  val pendingSinceMs: Long = 0,
  val nextRequestId: Int = 1,
  val lastTickMs: Long? = null,
  val onAir: Boolean = false,
  /** Publishing time accumulated over the session. */
  val onAirMs: Long = 0,
  /** Publishing time since the head last moved. */
  val sinceAdvanceMs: Long = 0,
  /** The variant positions are compared within: its URL without the query ([variantOf]). */
  val variantUrl: String? = null,
  val head: Long? = null,
  /** LL-HLS parts past [head] at the last observation; 0 for plain HLS. */
  val partsMs: Long = 0,
  val advancedInVariant: Boolean = false,
  /** F-S9-1: the head has advanced at least once in this ingest session; [newSession] forgets it. */
  val advancedInSession: Boolean = false,
  val mediaMs: Long = 0,
  val baselineOnAirMs: Long = 0,
  val lags: List<LagPoint> = emptyList(),
  val minLagMs: Long? = null,
  val delivery: Delivery = Delivery.UNKNOWN,
  val deliveredLagMs: Long? = null,
  /**
   * Re-review 6: a master placed its rendition off the playback host at least once in this broadcast session
   * ([onPlaybackHost] refused it). Never cleared, by [newSession] either: the machine records it once a session.
   */
  val refusedOffHost: Boolean = false,
  /** N49: no not-delivered verdict before this (monotonic) time, [SWITCH_GRACE_MS] after a network switch ([switched]). */
  val verdictNotBeforeMs: Long? = null,
  /**
   * Stall fix C (R-S1): delivered media fell [LAG_GROWTH_LIMIT_MS] further behind within [LAG_WINDOW_MS], and has not
   * since come back under [LAG_CLEAR_MS] of growth (review M1: hysteresis, so the delayed line does not flap at the
   * limit). A look with no evidence holds it; a master that says nothing is live, a look in a switch's grace and a new
   * session withdraw it.
   */
  val lagging: Boolean = false,
) {
  /** What is polled: the master, restricted to one rendition. */
  val pollUrl: String = hinted(playbackUrl)

  /** How far the last look's lag is above the lowest in [LAG_WINDOW_MS], the `lagging` rule's growth; null with none. */
  val lagGrowthMs: Long?
    get() = lags.lastOrNull()?.let { last -> last.lagMs - lags.minOf { it.lagMs } }

  fun tick(nowMs: Long, onAirNow: Boolean): Pair<DeliveryWatch, List<PlaylistRequest>> {
    val elapsed = lastTickMs?.let { if (onAir) nowMs - it else 0 } ?: 0
    var next =
      copy(lastTickMs = nowMs, onAir = onAirNow, onAirMs = onAirMs + elapsed, sinceAdvanceMs = sinceAdvanceMs + elapsed)
    if (!onAirNow) return next.copy(pending = null).withoutEvidence() to emptyList()
    if (next.pending != null && nowMs - next.pendingSinceMs >= REQUEST_TIMEOUT_MS) {
      next = next.copy(pending = null).withoutEvidence()
    }
    if (next.pending != null || nowMs < next.nextPollAtMs) return next to emptyList()
    val request = PlaylistRequest(next.nextRequestId, pollUrl)
    return next.copy(
      pending = request,
      pendingIsMaster = true,
      pendingSinceMs = nowMs,
      nextRequestId = next.nextRequestId + 1,
      nextPollAtMs = nowMs + POLL_MS,
    ) to listOf(request)
  }

  /** The answer to a request. A stale id is ignored. The request list is the variant fetch, when there is one. */
  fun fetched(requestId: Int, result: FetchResult, nowMs: Long): Triple<DeliveryWatch, List<PlaylistRequest>, NotDelivered?> {
    if (pending?.id != requestId) return Triple(this, emptyList(), null)
    val cleared = copy(pending = null)
    val playlist = (result as? FetchResult.Body)?.let { PlaylistParser.parse(it.text) }
    val answered =
      when {
        result == FetchResult.NoContent && pendingIsMaster -> cleared.nothingLive()
        playlist is Playlist.Master && pendingIsMaster -> cleared.fetchVariant(playlist, nowMs)
        playlist is Playlist.Media -> cleared.observed(pending.url, playlist)
        else -> Triple(cleared.withoutEvidence(), emptyList(), null)
      }
    // Review of 98c12ffa (a): the grace ends once the playlist moves in the new session; a stall after that is judged.
    val quiet = !answered.first.advancedInSession && verdictNotBeforeMs?.let { nowMs < it } ?: false
    return if (quiet) answered.copy(first = answered.first.quietLook(), third = null) else answered
  }

  /**
   * N49: a look inside the switch's grace keeps no lag history but its own, so the lag the held old publisher built up
   * is never read as growth once the grace is over: the lag rule judges from the last look in it. It shows no lag (review
   * of 98c12ffa (d)), as a look with no evidence shows none: 0 would claim a lag measured.
   */
  private fun quietLook(): DeliveryWatch {
    val last = lags.lastOrNull() ?: return this
    return copy(lags = listOf(last), minLagMs = last.lagMs, deliveredLagMs = null, lagging = false)
  }

  /** After a forced new session: the new session proves itself from zero. */
  fun newSession(): DeliveryWatch =
    copy(
      pending = null,
      sinceAdvanceMs = 0,
      variantUrl = null,
      head = null,
      partsMs = 0,
      advancedInVariant = false,
      advancedInSession = false,
      mediaMs = 0,
      lags = emptyList(),
      minLagMs = null,
      delivery = Delivery.UNKNOWN,
      deliveredLagMs = null,
      lagging = false,
    )

  /**
   * N49: the phone's socket was replaced for a switch of the default network. The new socket proves itself from zero, as
   * after a forced new session, and no verdict comes for [SWITCH_GRACE_MS] from [nowMs]: Cloudflare is read to keep
   * the old publisher as the input's source until its read timeout, so the playlist may not move for that long. A stall
   * that outlasts it is said at the first look after it; the lag it built up is not ([quietLook]). The grace ends early
   * at the new session's first advance: the new publisher is the source then, and a stall after it is its own.
   */
  fun switched(nowMs: Long): DeliveryWatch = newSession().copy(verdictNotBeforeMs = nowMs + SWITCH_GRACE_MS)

  private fun fetchVariant(master: Playlist.Master, nowMs: Long): Triple<DeliveryWatch, List<PlaylistRequest>, NotDelivered?> {
    val resolved = PlaylistParser.resolve(pollUrl, master.variants.first()) ?: return Triple(withoutEvidence(), emptyList(), null)
    val url = resolved.takeIf(::onPlaybackHost) ?: return Triple(copy(refusedOffHost = true).withoutEvidence(), emptyList(), null)
    val request = PlaylistRequest(nextRequestId, url)
    val next = copy(pending = request, pendingIsMaster = false, pendingSinceMs = nowMs, nextRequestId = nextRequestId + 1)
    return Triple(next, listOf(request), null)
  }

  private fun nothingLive(): Triple<DeliveryWatch, List<PlaylistRequest>, NotDelivered?> {
    val next = copy(delivery = stalledOr(Delivery.UNKNOWN), deliveredLagMs = null, lagging = false)
    val verdict = if (sinceAdvanceMs >= NOT_DELIVERED_MS) NotDelivered(NotDeliveredCause.STALLED, sinceAdvanceMs, null) else null
    return Triple(next, emptyList(), verdict)
  }

  private fun observed(url: String, media: Playlist.Media): Triple<DeliveryWatch, List<PlaylistRequest>, NotDelivered?> {
    val moved = advancedBy(url, media)
    val lagMs = moved.onAirMs - moved.baselineOnAirMs - moved.mediaMs
    val lags = (moved.lags + LagPoint(moved.onAirMs, lagMs)).filter { it.onAirMs >= moved.onAirMs - LAG_WINDOW_MS }
    val minLag = minOf(moved.minLagMs ?: lagMs, lagMs)
    val growth = lagMs - lags.minOf { it.lagMs }
    val delivery = if (moved.advancedInVariant) moved.stalledOr(Delivery.OK) else moved.stalledOr(Delivery.UNKNOWN)
    val lagging = growth >= if (this.lagging) LAG_CLEAR_MS else LAG_GROWTH_LIMIT_MS
    val next = moved.copy(lags = lags, minLagMs = minLag, delivery = delivery, deliveredLagMs = lagMs - minLag, lagging = lagging)
    val verdict =
      when {
        next.sinceAdvanceMs >= NOT_DELIVERED_MS -> NotDelivered(NotDeliveredCause.STALLED, next.sinceAdvanceMs, growth)
        growth >= LAG_GROWTH_LIMIT_MS -> NotDelivered(NotDeliveredCause.LAGGING, next.sinceAdvanceMs, growth)
        else -> null
      }
    return Triple(next, emptyList(), verdict)
  }

  /**
   * Positions compare only within one variant. A new variant is a new baseline and not progress.
   * The position is the head plus its trailing parts: a new part is progress, and when parts roll
   * into a completed segment, the parts already counted are taken off that segment's duration. Segments
   * that came and went unlisted are credited by [unlistedMs].
   */
  private fun advancedBy(url: String, media: Playlist.Media): DeliveryWatch {
    val previous = head
    val variant = variantOf(url)
    if (variant != variantUrl || previous == null || media.head < previous) {
      return copy(
        variantUrl = variant,
        head = media.head,
        partsMs = media.partsMs,
        advancedInVariant = false,
        mediaMs = 0,
        baselineOnAirMs = onAirMs,
        lags = emptyList(),
        minLagMs = null,
      )
    }
    if (media.head == previous && media.partsMs <= partsMs) return this
    val firstNew = (previous + 1 - media.mediaSequence).coerceAtLeast(0).toInt()
    val listedMs = media.segmentDurationsMs.drop(firstNew).sum()
    val added = (unlistedMs(previous, media.mediaSequence) + listedMs - partsMs + media.partsMs).coerceAtLeast(0)
    return copy(
      head = media.head,
      partsMs = media.partsMs,
      mediaMs = mediaMs + added,
      sinceAdvanceMs = 0,
      advancedInVariant = true,
      advancedInSession = true,
    )
  }

  /**
   * The segments after [previous] and before [firstListed]: they came and went between two looks without
   * ever being listed, in a fetch outage longer than the playlist's window or behind a late tick (F-P5-13).
   * Each is credited at the configured segment, and all of them together never at more than the publishing
   * time since the last look, so a sequence that jumps is not media. [lags] ends with that look: every
   * observation adds one, and what empties it (a rebaseline, a new session) makes the next look a rebaseline.
   */
  private fun unlistedMs(previous: Long, firstListed: Long): Long {
    val count = (firstListed - previous - 1).coerceAtLeast(0)
    return minOf(count * CONFIGURED_SEGMENT_MS, onAirMs - (lags.lastOrNull()?.onAirMs ?: baselineOnAirMs))
  }

  /** Same scheme, host and port as the master polled, and no userinfo (F-S7-2). A port left out is the scheme's. */
  private fun onPlaybackHost(url: String): Boolean {
    val base = runCatching { URI(pollUrl) }.getOrNull() ?: return false
    val target = runCatching { URI(url) }.getOrNull() ?: return false
    return target.userInfo == null &&
      target.scheme.equals(base.scheme, ignoreCase = true) &&
      target.host != null &&
      target.host.equals(base.host, ignoreCase = true) &&
      port(target) == port(base)
  }

  private fun port(uri: URI): Int = if (uri.port != -1) uri.port else if (uri.scheme.equals("https", ignoreCase = true)) 443 else 80

  /** No evidence either way: delivery claims nothing, and shows no lag. [lagging] is held as it was (review M1). */
  private fun withoutEvidence(): DeliveryWatch = copy(delivery = Delivery.UNKNOWN, deliveredLagMs = null)

  /**
   * Stalled [STALLED_AFTER_MS] of publishing after the last advance. F-S9-1: before this session's first advance,
   * [sinceAdvanceMs] counts from live while Cloudflare's first window has not moved yet, so stalled waits for
   * [NOT_DELIVERED_MS] there (coordinator ruling, session 9): the beat said stalled ~10 s after live, then ok.
   */
  private fun stalledOr(otherwise: Delivery): Delivery {
    val after = if (advancedInSession) STALLED_AFTER_MS else NOT_DELIVERED_MS
    return if (sinceAdvanceMs >= after) Delivery.STALLED else otherwise
  }

  companion object {
    /** Re-review 6: the `rendition-refused` line's reason, a fixed word: never the URL or the host refused. */
    const val OFF_HOST = "off-host"

    /** "Polls the variant playlist every ~2 s" (spec §3). */
    const val POLL_MS = 2_000L

    /**
     * The segment we configure: Cloudflare cuts a segment at a keyframe, so it is the encoder's GOP ([Encode.GOP_MS]),
     * 3 s since N47 (S5). It was 2 s, matching the old 2 s GOP (P5 Run A: 996 of 998 segments at ~2 s). That Cloudflare
     * now cuts 3 s segments, and not 6 s, is DEVICE-UNVERIFIED: read one live playlist's `EXTINF` to settle it.
     */
    const val CONFIGURED_SEGMENT_MS = Encode.GOP_MS

    /**
     * Three configured segments (F-P5-4's fix), 9 s at the 3 s GOP. Healthy cells never went 4.63 s between advances
     * with 2 s segments; 3 s segments, or 6 s ones, listed late, are seen further apart (S5). The same for LL-HLS: a part
     * target (~0.3 s) would call every hiccup a stall.
     */
    const val STALLED_AFTER_MS = 3 * CONFIGURED_SEGMENT_MS

    /**
     * "A stall of about 20 s … means not-delivered" (spec §3; F-P5-13's "~20 s"). Its own number, never derived from the
     * segment (S5): it was ten 2 s segments, and the owner wants the gap viewers see shorter, not longer (2026-11-24).
     */
    const val NOT_DELIVERED_MS = 20_000L

    /**
     * N49 (stg, 2026-11-24), INFERRED: after a 4G to Wi-Fi switch the viewers' playlist did not move for about 45 s, though
     * the new connection was never dropped (the camera input's `statusEnteredAt` stayed at 09:55:31.659 until 10:04:25).
     * Read as Cloudflare holding the old 4G publisher as the input's source until its read timeout. So no not-delivered
     * verdict for this long after a switch replaced the socket: one at ~20 s would replace the good new socket too.
     */
    const val SWITCH_GRACE_MS = 45_000L

    /**
     * S2, the owner's ruling (2026-11-24, "Back off, never stop"): the extra wait before the restart a not-delivered
     * verdict asks for, doubling from [FIRST_BACKOFF_MS] after the first verdict, which restarts at once, to
     * [MAX_BACKOFF_MS], where it stays. Counted since `delivered` ([Session.deliveryRestarts]).
     */
    const val FIRST_BACKOFF_MS = 4_000L
    const val MAX_BACKOFF_MS = 64_000L

    /** The wait before the restart of verdict [restart] (1 for the first since `delivered`): 0, 4, 8, 16, 32, then 64 s. */
    fun restartWaitMs(restart: Int): Long {
      if (restart <= 1) return 0
      val doublings = (restart - 2).coerceAtMost(MAX_DOUBLINGS)
      return minOf(FIRST_BACKOFF_MS shl doublings, MAX_BACKOFF_MS)
    }

    /** 4 s doubled four times is 64 s; the cap also keeps the shift from overflowing. */
    private const val MAX_DOUBLINGS = 4

    /** Delivered media falling 20 s further behind publishing within one minute. */
    const val LAG_GROWTH_LIMIT_MS = 20_000L

    /** Review M1: a [lagging] watch stops lagging only once its growth is under this (the controller's ruling). */
    const val LAG_CLEAR_MS = 10_000L
    const val LAG_WINDOW_MS = 60_000L

    /** A request unanswered this long is abandoned, so a hung fetch never stops the watch. */
    const val REQUEST_TIMEOUT_MS = 10_000L

    /** Mbps. Low, so Cloudflare answers with its lowest rendition, the one every ladder has. */
    const val BANDWIDTH_HINT_MBPS = "0.1"

    /** A variant: its URL without the query and fragment, which Cloudflare renews on every fetch (F-S7-2). */
    fun variantOf(url: String): String = url.substringBefore('#').substringBefore('?')

    /** [url] with `clientBandwidthHint` added to whatever query it already has. */
    fun hinted(url: String): String {
      val separator = if ('?' in url) '&' else '?'
      return "$url${separator}clientBandwidthHint=$BANDWIDTH_HINT_MBPS"
    }
  }
}
