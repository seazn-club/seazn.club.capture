import { NO_NAME, type CodeName } from '@/domain/mode/codeName';
import type { EngineStatus } from '@/domain/mode/reopen';
import { roundLine } from '@/domain/session/stageLine';
import { pastConfirmWindow, type ViewersFacts } from '@/domain/session/viewersConfirmed';
import type { EngineSnapshot } from '@/engine/CaptureEnginePort';
import { UNREPORTED } from '@/engine/unreported';

/**
 * Pure readers over the engine snapshot. They live here rather than in
 * `domain/` because `EngineSnapshot` belongs to the engine module, and the
 * layering forbids domain depending on it.
 *
 * Every one returns a primitive, because `useEngineSelector` compares by
 * identity and a fresh object would re-render on every 1 Hz tick.
 */

/**
 * The engine as the shell's reopen and leave rules see it. Module scope and
 * primitive-returning, like every selector here, so a 1 Hz tick re-renders
 * nothing unless the status itself changes. The `default` is safe because
 * `ended` and the resting kinds are named: a new broadcast kind is `live` by
 * construction, which is the amendment's rule.
 */
export function selectEngineStatus(snapshot: EngineSnapshot): EngineStatus {
  const { state } = snapshot;
  switch (state.kind) {
    case 'idle':
      return 'idle';
    case 'pairing':
    case 'paired':
      return 'paired';
    case 'ended':
      return state.reason === 'operator-stopped' ? 'stopped' : 'failed';
    default:
      return 'live';
  }
}

/**
 * Whether the orientation gate must hold its lock (ruling R24): paired or
 * live. The camera is open while paired (CD37), so the lock holds from Paired
 * on, as it did from Armed; this asks "is the camera committed", not "is
 * something going out".
 */
export function selectHoldsOrientation(snapshot: EngineSnapshot): boolean {
  const status = selectEngineStatus(snapshot);
  return status === 'paired' || status === 'live';
}

/**
 * Whether a broadcast is held (Q3, spec §7): armed or live, from Arming on. Home and Settings follow the phone
 * unless this is true. Narrower than `selectHoldsOrientation` on purpose: a Pairing or Paired engine holds no
 * broadcast, and Home and Settings cover the viewfinder, so native closes the capture (F16, read: opaque push,
 * detach, `viewfinder(false)`, BridgeCore `wanted`) and nothing is left to turn under the operator's hands.
 */
export const selectBroadcastHeld = (snapshot: EngineSnapshot): boolean =>
  selectEngineStatus(snapshot) === 'live';

/**
 * Whether the crash screen must allow for a broadcast: one is held, or native has said nothing yet that reads. The
 * adapter then answers `UNREPORTED`, which is idle at rest and no news of a broadcast.
 */
export const selectBroadcastMayBeHeld = (snapshot: EngineSnapshot): boolean =>
  snapshot.reportedAtMs === UNREPORTED.reportedAtMs || selectBroadcastHeld(snapshot);

/**
 * Declared at module scope so their identity is stable across renders.
 * An inline `(s) => s.telemetry.bitrateKbps` is a new function every render,
 * which defeats the memoisation this hook exists for.
 */
export const selectStateKind = (snapshot: EngineSnapshot) => snapshot.state.kind;
/**
 * Degraded for the one reason of having fallen back to RTMPS (C1). The wire names a degraded session's FIRST reason in
 * native's `DegradeReason` order, where `FELL_BACK_TO_RTMPS` is last (SnapshotWire.kt `state.reasons.first()`), so this
 * reason on the wire is the only one standing.
 */
export const selectBackupOnly = (snapshot: EngineSnapshot) =>
  snapshot.state.kind === 'degraded' && snapshot.state.reason === 'fell-back-to-rtmps';
/**
 * What this snapshot says about the viewers' picture (owner, 2026-11-26), for the latch (`viewersLatch.ts`) to fold:
 * the held sid, the upload connected (publishing or degraded: native's LIVE gate, frames advancing), the server's
 * programme phase `live` (T46's facts) and the phone's playlist check seeing new frames (native's `delivery: ok`,
 * DeliveryWatch). A new object each call: one-off reads only, never `useEngineSelector`.
 */
export function viewersFactsOf(snapshot: EngineSnapshot): ViewersFacts {
  const kind = snapshot.state.kind;
  return {
    sid: snapshot.broadcast?.sid ?? null,
    onAir: kind === 'publishing' || kind === 'degraded',
    programmeLive: snapshot.telemetry.server?.programmePhase === 'live',
    playlistFresh: snapshot.telemetry.delivery === 'ok',
    late: selectConfirmLate(snapshot),
  };
}
/**
 * Something could confirm the viewers' picture of this broadcast: a playback URL for the phone's playlist check, or a
 * programme phase from the server. With neither the plate reads LIVE at once, as before the ruling (owner, 2026-11-26).
 * No real broadcast has neither today: native refuses a session without an https playbackUrl (`SessionConfig.problems`).
 */
export const selectConfirmSource = (snapshot: EngineSnapshot): boolean =>
  (snapshot.broadcast?.playbackUrl ?? '') !== '' ||
  (snapshot.telemetry.server?.programmePhase ?? null) !== null;
/**
 * The upload connected 60 s or more ago, by native's own clock: its report's time less the time the broadcast first
 * went live (`sinceEpochMs`, which survives a drop). From the snapshot, never a timer of ours (AGENTS §8); a boolean,
 * so it re-renders once, when it turns. Both times are native's wall clock (`Now.wallMs`: `reportedAtMs` in
 * `Projection.snapshot`, `liveSinceEpochMs` in `SessionMachine`), so the subtraction is one clock's.
 */
export const selectConfirmLate = (snapshot: EngineSnapshot): boolean => {
  const since = selectSinceEpochMs(snapshot);
  return pastConfirmWindow(since === null ? null : snapshot.reportedAtMs - since);
};
export const selectBitrateKbps = (snapshot: EngineSnapshot) => snapshot.telemetry.bitrateKbps;
export const selectAudioLevel = (snapshot: EngineSnapshot) => snapshot.telemetry.audioLevel;
export const selectShed = (snapshot: EngineSnapshot) => snapshot.telemetry.shed;
/** Pairing's label is empty until the claim is answered: read as none. */
export const selectLabel = (snapshot: EngineSnapshot) =>
  snapshot.broadcast?.label || snapshot.pairing?.label || null;
/**
 * The round line (spec §2): the pairing's stage label, once the match label is known, led on a court code by the
 * court's name (court stream spec 2026-11-14 §6.2). Native keeps the stage only for the match it was read with; the
 * length is held again here, so an over-long one can never paint.
 */
export const selectRoundLine = (snapshot: EngineSnapshot) =>
  roundLine(
    selectCourt(snapshot),
    selectLabel(snapshot) === null ? null : snapshot.pairing?.stageLabel,
  );
/**
 * A court code waiting between matches (§6.2, I4): the Next line names the match, so the match label is not drawn
 * a second time. A boolean, so a 1 Hz tick re-renders nobody.
 */
export const selectCourtWaiting = (snapshot: EngineSnapshot) =>
  selectCourt(snapshot) !== null && snapshot.state.kind === 'paired';
/** The venue's zone from the pairing: every time the operator reads is in it (spec §2). */
export const selectVenueZone = (snapshot: EngineSnapshot) =>
  snapshot.pairing?.venueTimezone || null;
/** When the match is scheduled to start, as epoch ms (a primitive); null with none. */
export const selectScheduledStartMs = (snapshot: EngineSnapshot) =>
  snapshot.pairing?.scheduledStart?.getTime() ?? null;
/**
 * Whether the server has answered this pairing yet (N46, court device check 2026-11-19). Native holds the waiting
 * fields' defaults, label "" and no destination, until the first 2xx beat or code answer lands, and the contract's
 * label is 1 to 200 characters: an empty label is a pairing nobody has answered, whatever its beats fail on.
 */
export const selectHeard = (snapshot: EngineSnapshot) => (snapshot.pairing?.label ?? '') !== '';
/** The court's name on a court code's pairing (court stream spec 2026-11-14 §6.1); null on a fixture's code. */
export const selectCourt = (snapshot: EngineSnapshot) => snapshot.pairing?.court ?? null;
/**
 * The operator's Go live is waiting for `POST start`'s answer (court stream Task 13, P2): native's fact, set in Paired
 * only. Go live says "Starting…" and cannot be held while it is true.
 */
export const selectStarting = (snapshot: EngineSnapshot) => snapshot.pairing?.starting === true;
/** The court's next streamed match (§5.3, a beat's `next`), display only: its label, or null with none. */
export const selectNextLabel = (snapshot: EngineSnapshot) => snapshot.pairing?.next?.label ?? null;
/**
 * What names the match behind a court (court stream spec 2026-11-14, the scoring stale guard), as one string: the held
 * sid, the match label and the next streamed match. Empty on a fixture's code, so it never moves there. A scoring link
 * asked for on a court is for this match (O10): when the string changes, the link in hand is the old match's.
 */
export const selectCourtMatchKey = (snapshot: EngineSnapshot): string =>
  selectCourt(snapshot) === null
    ? ''
    : `${snapshot.broadcast?.sid ?? ''}|${selectLabel(snapshot) ?? ''}|${selectNextLabel(snapshot) ?? ''}`;
/**
 * A court code with nothing to start by hand (owner, 2026-12-04, "2 Ok"): the server has answered, there is no next
 * streamed match, and no auto-start refusal stands (`match_stopped` and the others name a match that exists, so the
 * hand start stays). The server would answer `no_match` to a hand start (§5.3, §5.6); Go live is off instead of
 * flashing a refusal. Always false on a fixture's code. A boolean, so a 1 Hz tick re-renders nobody.
 */
export const selectCourtNoMatch = (snapshot: EngineSnapshot): boolean =>
  selectCourt(snapshot) !== null &&
  snapshot.state.kind === 'paired' &&
  selectHeard(snapshot) &&
  snapshot.pairing?.next == null &&
  (snapshot.pairing?.autoRefusal ?? null) === null;
/** When the court's next streamed match is scheduled to start, as epoch ms (a primitive); null with none. */
export const selectNextStartMs = (snapshot: EngineSnapshot) =>
  snapshot.pairing?.next?.scheduledStart?.getTime() ?? null;
/** AUTO shows only when automatic mode is on at both ends (A4): the organiser's and the phone's. */
export const selectAutomaticOn = (snapshot: EngineSnapshot) =>
  snapshot.pairing !== null && snapshot.pairing.autoAllowed && snapshot.pairing.automatic;
/**
 * The pre-picked destination's name; none when the organiser picked none. The
 * wire never sends an empty one (minLength 1), so an empty one reads as none,
 * as `selectLabel` reads an empty label.
 */
export const selectDestination = (snapshot: EngineSnapshot) =>
  snapshot.pairing?.destinationName || null;
/** How the session ended, once it has (Ended's own two reasons); null before. */
export const selectEndReason = (snapshot: EngineSnapshot) =>
  snapshot.state.kind === 'ended' ? snapshot.state.reason : null;
/** Time on air when it ended (plan B's `durationMs`); null for a session that never went live. */
export const selectEndedDurationMs = (snapshot: EngineSnapshot) =>
  snapshot.state.kind === 'ended' ? snapshot.state.durationMs : null;
/**
 * A 401 heard while a broadcast was held, deferred to the Stop (CaptureEnginePort.ts:96): the code has ended. Ended keeps
 * it set (Projection.kt:38), so it is also the card's word that the code is dead (spec §5, F14 a).
 */
export const selectCodeEndedPending = (snapshot: EngineSnapshot) => snapshot.codeEndedPending;
/** What names native's pairing (amendment, Identity rules): read apart, so each is a stable scalar. */
export const selectHeldCode = (snapshot: EngineSnapshot) => snapshot.pairing?.code ?? null;
export const selectHeldSlot = (snapshot: EngineSnapshot) => snapshot.pairing?.slot ?? null;
export const selectHeldTokenTag = (snapshot: EngineSnapshot) => snapshot.pairing?.tokenTag ?? null;

/** For one-off reads (usePairing), never for useEngineSelector: a new object each call. */
export function selectHeldName(snapshot: EngineSnapshot): CodeName {
  const { pairing } = snapshot;
  return pairing === null
    ? NO_NAME
    : { code: pairing.code, slot: pairing.slot, tokenTag: pairing.tokenTag };
}

/** The pairing native left without being asked, by name; null when none (one-off reads only). */
export function selectUnpairedName(snapshot: EngineSnapshot): CodeName | null {
  const { unpaired } = snapshot;
  return unpaired === null
    ? null
    : { code: unpaired.code, slot: unpaired.slot, tokenTag: unpaired.tokenTag };
}

/**
 * The unpair native names, as one primitive, so `useEngineSelector` compares it
 * with Object.is: one change per unpair, not per snapshot. Null with none.
 */
export const selectUnpairedKey = (snapshot: EngineSnapshot): string | null => {
  const { unpaired } = snapshot;
  return unpaired === null
    ? null
    : `${unpaired.reason}|${unpaired.code}|${unpaired.slot}|${unpaired.tokenTag}`;
};
/** Why native left the pairing, a primitive beside the key; null with no unpair. */
export const selectUnpairedReason = (snapshot: EngineSnapshot) => snapshot.unpaired?.reason ?? null;

/**
 * When the current broadcast began, or null when nothing is running.
 *
 * Deliberately returns the start instant rather than an elapsed duration: a
 * selector taking `now` could not be declared at module scope, and an inline
 * one is a fresh function on every render — the exact thing `useEngineSelector`
 * warns against. Subtract in render instead.
 *
 * Survives a drop by design — the front door holds the input, so the broadcast
 * is continuous even while the uplink is not.
 */
export function selectSinceEpochMs(snapshot: EngineSnapshot): number | null {
  const { state } = snapshot;
  return 'sinceEpochMs' in state ? state.sinceEpochMs : null;
}

export const METER_SEGMENTS = 6;

/**
 * Whole segments lit, not the level: a primitive that changes only when a
 * segment does. A segment lights once the level reaches into its sixth, so any
 * sound shows: a faint mic is one segment, never an empty meter. Its colour is
 * the mic's availability, not the level (spec §4). A level off the wire outside
 * 0..1, or not a number, is clamped rather than drawn.
 */
export function selectMeterSegments(snapshot: EngineSnapshot): number {
  const lit = Math.ceil(snapshot.telemetry.audioLevel * METER_SEGMENTS);
  return Number.isFinite(lit) ? Math.min(METER_SEGMENTS, Math.max(0, lit)) : 0;
}
