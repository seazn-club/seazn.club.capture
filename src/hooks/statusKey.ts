import type {
  AutoRefusal,
  Cause,
  LastEnd,
  NotReady,
  OverlayWord,
  Refusal,
} from '@/domain/session/Pairing';
import type {
  DegradeReason,
  EndReason,
  ReconnectCause,
  SessionState,
} from '@/domain/session/SessionState';
import type { AirStage } from '@/domain/session/viewersConfirmed';
import type { CameraState, EngineSnapshot } from '@/engine/CaptureEnginePort';
import {
  selectCourt,
  selectDestination,
  selectHeard,
  selectStarting,
} from '@/hooks/engineSelectors';
import type { MessageKey } from '@/i18n/messages';

export type StatusKey = Extract<MessageKey, `stream.status.${string}`>;

/**
 * Copy budget: 48 characters (S0). `StatusLine` ellipsises, silently, past
 * the status strip's ONE line (`layout.messageLines`, owner 2026-10-08) or Home's three.
 * Enforced for every language in src/i18n/budgets.test.ts.
 */
export const STATUS_LINE_BUDGET = 48;

const DEGRADED: Readonly<Record<DegradeReason, StatusKey>> = {
  'fell-back-to-rtmps': 'stream.status.fellBack',
  'poor-uplink': 'stream.status.weakSignal',
  'not-delivered': 'stream.status.notDelivered',
  'camera-taken': 'stream.status.cameraTaken',
  'mic-silenced': 'stream.status.micSilenced',
};

/** D38: the line says which trigger is being ridden out, with the hold's countdown. */
const RECONNECTING: Readonly<Record<ReconnectCause, StatusKey>> = {
  'uplink-lost': 'stream.status.holding',
  'video-stalled': 'stream.status.holdingStalled',
  'not-delivered': 'stream.status.holdingNotDelivered',
  // N29, P1: a rejoin after the hold ran out has no countdown; it says the server still holds it live.
  'hold-expired': 'stream.status.rejoinRetrying',
};

/** Native's two end reasons; how a broadcast ended without the operator is `lastEnd`'s. */
const ENDED: Readonly<Record<EndReason, StatusKey>> = {
  'operator-stopped': 'stream.status.endedOperator',
  'fatal-error': 'stream.status.endedFatal',
};

/** Amendment §2, Start refused: the line is chosen by the refusal, never the status alone. */
const REFUSED: Readonly<Record<Refusal, StatusKey>> = {
  no_destination: 'stream.status.refusedDestination',
  no_credit: 'stream.status.refusedCredit',
  not_entitled: 'stream.status.refusedEntitlement',
  no_match: 'stream.status.refusedNoMatch',
  unknown: 'stream.status.refusedUnknown',
  'start-failed': 'stream.status.startFailed',
  // Owner, 2026-11-25 ("Retry once by itself"): native waits out the server's drain and asks once more, by itself.
  'start-draining': 'stream.status.startDraining',
};

/**
 * E2 (2026-11-17): why the server refused a court's automatic start, on the court's paired line. A word whose meaning
 * holds for the phone's own start says that start's line; the rest are the court's own (no_destination's "pick" would
 * be wrong for an organiser who picked one).
 */
const AUTO_REFUSED: Readonly<Record<AutoRefusal, StatusKey>> = {
  no_destination: 'stream.status.courtRefusedDestination',
  no_credit: 'stream.status.refusedCredit',
  not_entitled: 'stream.status.refusedEntitlement',
  destination_in_use: 'stream.status.courtDestinationBusy',
  unavailable: 'stream.status.courtStartRetrying',
  competition_frozen: 'stream.status.courtFrozen',
  match_stopped: 'stream.status.courtMatchStopped',
};

/** Amendment §2, After a broadcast ends without the operator: back in Paired, saying how. */
const LAST_END: Readonly<Record<LastEnd, StatusKey>> = {
  'stopped-by-organiser': 'stream.status.stoppedOrganiser',
  'stopped-automatically': 'stream.status.stoppedMatch',
  'no-signal': 'stream.status.stoppedNoSignal',
  'destination-refused': 'stream.status.stoppedRefused',
  'max-duration': 'stream.status.stoppedMaxDuration',
  'phone-lost': 'stream.status.stoppedPhoneLost',
  'ended-by-seazn': 'stream.status.stoppedBySeazn',
  'hold-window-expired': 'stream.status.stoppedHoldWindow',
  stopped: 'stream.status.stopped',
};

/** Amendment §2, Starting: who started it; the operator's own hold is plan A's "Opening the link." */
const GOING_LIVE: Readonly<Record<Cause, StatusKey>> = {
  organiser: 'stream.status.goingLiveOrganiser',
  automatic: 'stream.status.goingLiveMatch',
  rejoin: 'stream.status.rejoining',
  operator: 'stream.status.connecting',
};

/** Amendment §2, Starting, not ready: native's first failing check (A11). */
const NOT_READY_LINE: Readonly<Record<NotReady, StatusKey>> = {
  camera: 'stream.status.notReadyCamera',
  sound: 'stream.status.notReadySound',
  network: 'stream.status.notReadyNetwork',
  held: 'stream.status.notReadyHeld',
};

type Kind = SessionState['kind'];
type CameraLines = Readonly<Record<CameraState, StatusKey | null>>;

/** Before air: another app's take is named, with no slate claim; our own reopen is the chip's. */
const BEFORE_AIR: CameraLines = {
  own: null,
  taken: 'stream.status.cameraInUse',
  reopening: null,
  resuming: null,
  switching: null,
};

/** On air: another app's take is the slate line; our own reopen, resume or switch says so. */
const ON_AIR: CameraLines = {
  own: null,
  taken: 'stream.status.cameraTaken',
  reopening: 'stream.status.cameraReopening',
  resuming: 'stream.status.cameraReopening',
  switching: 'stream.status.cameraReopening',
};

/**
 * The camera ruling (fix round 1, owner-visible; replaces carry 11's "whatever
 * the state"): whose camera it is says itself before the state's own line,
 * but only before and on air. A hold's countdown outranks the camera, an
 * ending says how it ended, and with no session there is no camera to name.
 * Starting (Arming, Armed) names who started it: a camera taken there blocks
 * as native's `notReady: camera`, whose line says so (Task 28).
 */
const CAMERA_LINES: Readonly<Record<Kind, CameraLines | null>> = {
  idle: null,
  pairing: null,
  paired: BEFORE_AIR,
  arming: null,
  armed: null,
  connecting: BEFORE_AIR,
  publishing: ON_AIR,
  degraded: ON_AIR,
  reconnecting: null,
  ended: null,
};

/**
 * The one true sentence (AGENTS §6), as a key (spec §4). Reads the camera,
 * the state, and while paired the refusal, the last end and the destination
 * (amendment §2); never readiness, which the chips and the blocker say. It
 * never reads the heartbeat: a failing heartbeat never
 * blocks or degrades the stream (ruling 5), so it never changes what the
 * operator is told. Heat is the status strip's caption, never this line's (AGENTS §8).
 * Nor does it read the encoded rates or the delivered lag: native's state
 * already says what they mean, and a null there is no reading, not trouble.
 */
export function selectStatusKey(snapshot: EngineSnapshot): StatusKey {
  const lines = CAMERA_LINES[snapshot.state.kind];
  const camera = lines === null || snapshot.camera === null ? null : lines[snapshot.camera];
  if (camera !== null) return camera;
  const key = stateKey(snapshot);
  return OVERLAY_YIELDS.has(key) ? (overlayKey(snapshot) ?? key) : key;
}

/**
 * Stage A task 4: native's score overlay word, as a line. A score that is stale, or that the phone cannot draw, is
 * said in plain words (orange, `CAUTION_LINES`); `off`, `loading` and `ready` say nothing.
 */
const OVERLAY_LINES: Readonly<Partial<Record<OverlayWord, StatusKey>>> = {
  stale: 'stream.status.scoreStale',
  failed: 'stream.status.scoreUnavailable',
  refused: 'stream.status.scoreUnavailable',
};

/**
 * The calm lines a score line may replace: waiting for Go live, the court's Next lines and nothing-next, and Live.
 * Anything else (trouble, a hold, a refusal, a stop, the camera) is the machinery's own and outranks the score. It
 * omits Connecting, Going live and Rejoining on purpose: there the score is not yet on the picture viewers see, so
 * its staleness is not news until the broadcast is up. A hand-kept list, not derived from `LINE_TIER`: the routine
 * tier also holds the pairing and starting lines, which are no place for a score.
 */
const OVERLAY_YIELDS: ReadonlySet<StatusKey> = new Set<StatusKey>([
  'stream.status.waitingGoLive',
  'stream.status.courtNext',
  'stream.status.courtNextAt',
  'stream.status.courtNone',
  'stream.status.live',
]);

const OVERLAY_LINES_SET: ReadonlySet<StatusKey> = new Set(Object.values(OVERLAY_LINES));

const overlayKey = (snapshot: EngineSnapshot): StatusKey | null => {
  const word = snapshot.pairing?.overlay;
  return word === undefined ? null : (OVERLAY_LINES[word] ?? null);
};

/** Each state's own line. A table, exempt from the line count (AGENTS §12). */
function stateKey(snapshot: EngineSnapshot): StatusKey {
  const { state } = snapshot;
  switch (state.kind) {
    case 'idle':
      return 'stream.status.starting';
    case 'pairing':
      return 'stream.status.pairing';
    case 'paired':
      return pairedKey(snapshot);
    case 'arming':
    case 'armed':
      return startingKey(state);
    case 'connecting':
      return 'stream.status.connecting';
    case 'publishing':
      // Stall fix C (R-S1): a delayed picture is news on air; a court's next match is not.
      if (snapshot.broadcast?.viewersDelayed === true) return 'stream.status.viewersDelayed';
      return nextKey(snapshot) ?? 'stream.status.live';
    case 'degraded':
      return DEGRADED[state.reason];
    case 'reconnecting':
      return RECONNECTING[state.cause];
    case 'ended':
      return ENDED[state.reason];
  }
}

/**
 * The ends a court phone is calm about (court stream spec 2026-11-14 §6.2, Review Focus 5): the match finished or the
 * organiser stopped it, and the court has a next one to wait for, so the Next line gives way to nothing. A failure end
 * (no signal, a refusal, a lost phone, a time limit) still says what happened.
 */
const CALM_ENDS: ReadonlySet<LastEnd> = new Set<LastEnd>([
  'stopped-automatically',
  'stopped-by-organiser',
  'stopped',
]);

/**
 * Amendment §2, the paired status line: the hold's start in flight, a refusal, the last end, then what it
 * waits for. The start in flight (court stream Task 13, P2) says what its Arming will, "Opening the link.", so the
 * line does not move when the server answers Started; native clears the refusal and the last end when it posts. A refusal outranks a last end: a refused restart is the newer
 * fact (native clears both at the next start). Readiness is never named here:
 * the chips and the blocker at Go live say it. On a court code (§6.2) a calm end gives way to the Next line, and
 * the line after the destination says what the court waits for: automatic off, why the server refused its automatic
 * start while that stands (E2, 2026-11-17), the next match, or nothing. The refusal comes after the destination and
 * automatic off (fix round 1, I1, the controller's ruling): the web retries a court only while the phone is automatic,
 * so a word there would promise what cannot happen and hide the cue to start by hand. Until the server has answered the
 * pairing at all (N46, court device check 2026-11-19), the destination and everything after it are unknown, not
 * absent: the line is the pairing's, "Pairing this phone…", whatever the failing beats are answered.
 */
function pairedKey(snapshot: EngineSnapshot): StatusKey {
  if (selectStarting(snapshot)) return GOING_LIVE.operator;
  const court = selectCourt(snapshot) !== null;
  // Owner, 2026-12-01 (R-VQTS): on a court the server starts the match by itself once it is in play, so its no_match
  // refusal is a wait, not a failure. It says so below, after everything that outranks a calm line; any other refusal,
  // and every refusal on a stream code, is the table's.
  const waitsForMatch = court && snapshot.refusal === 'no_match';
  if (snapshot.refusal !== null && !waitsForMatch) return REFUSED[snapshot.refusal];
  const { lastEnd } = snapshot;
  if (lastEnd !== null && !(court && CALM_ENDS.has(lastEnd))) return LAST_END[lastEnd];
  if (!selectHeard(snapshot)) return 'stream.status.pairing';
  if (selectDestination(snapshot) === null) return 'stream.status.waitingDestination';
  if (!court) return 'stream.status.waitingGoLive';
  if (snapshot.pairing?.automatic === false) return 'stream.status.courtAutomaticOff';
  const autoRefusal = snapshot.pairing?.autoRefusal ?? null;
  if (autoRefusal !== null) return AUTO_REFUSED[autoRefusal];
  if (waitsForMatch) return 'stream.status.courtWaitingForMatch';
  return nextKey(snapshot) ?? 'stream.status.courtNone';
}

/** The Next line's key on a court code, or null with no next streamed match. Paired and on air share it. */
function nextKey(snapshot: EngineSnapshot): StatusKey | null {
  const next = snapshot.pairing?.next ?? null;
  if (selectCourt(snapshot) === null || next === null) return null;
  return next.scheduledStart === null ? 'stream.status.courtNext' : 'stream.status.courtNextAt';
}

/** Amendment §2, Starting: retrying, then what the phone still needs, then who started it. */
function startingKey(state: Extract<SessionState, { kind: 'arming' | 'armed' }>): StatusKey {
  if (state.kind === 'arming' && state.retrying) return 'stream.status.startRetrying';
  if (state.kind === 'armed' && state.notReady !== null) return NOT_READY_LINE[state.notReady];
  return GOING_LIVE[state.cause];
}

/**
 * Ruling I2: the on-air lines that Back's "stop the broadcast first" may stand
 * in for. Every other line is an outage or a fault, and outranks it. The
 * Starting lines that name who started it are calm as "Opening the link." is.
 */
const CALM_ON_AIR: ReadonlySet<StatusKey> = new Set<StatusKey>([
  'stream.status.connecting',
  'stream.status.goingLiveOrganiser',
  'stream.status.goingLiveMatch',
  'stream.status.rejoining',
  'stream.status.live',
  // Owner, 2026-11-26: Going live's line is plain progress, as Live is.
  'stream.status.viewersPending',
  // A court's live line names the next match (court stream §6.2); Back's "hold Stop" stands in for it as for Live.
  'stream.status.courtNextAt',
  'stream.status.courtNext',
  // Stage A task 4: Back's refusal is the operator's own action and always shows, over a score line too.
  'stream.status.scoreStale',
  'stream.status.scoreUnavailable',
  // Stall fix C: a delayed picture is still live; Back's "hold Stop" stands in for it as for Live.
  'stream.status.viewersDelayed',
]);

/** Every sentence the strip's one message line can say as its status: a status key, or Back's refusal. */
export type LineKey = StatusKey | 'stream.leaveOnAir';

/**
 * Which line wins the strip's ONE message line (owner ruling, 2026-10-08, two tiers). `urgent` always wins: any status
 * that needs action or reports a failure (a refusal, a start that cannot go ahead, trouble and degraded reasons, a
 * silent engine, a stopped or ended stream, Back's "hold Stop"). `routine` is plain progress, and gives way to an
 * advisory caption (Not charging, heat, Keep the app open).
 *
 * A table over every key, so a new status key does not compile until somebody chooses (and
 * `statusTier.test.ts` lists every key by hand from the rule). The routine lines are the calm ones: the camera and the
 * pairing coming up, waiting for Go live, going live and the live line itself. "Waiting for Go live" is routine on
 * purpose (owner ruling, 2026-10-09, option B): a phone warning before air (Not charging, Keep the app open, heat)
 * beats the destination line, which shows when no caption is up. The lines that stay up until the next start (the
 * stopped* family, waiting for a destination) keep the line over a keep-the-app-open caption until then: the caption
 * is not lost, it is the lesser message.
 */
export type LineTier = 'urgent' | 'routine';
export const LINE_TIER: Readonly<Record<LineKey, LineTier>> = {
  'stream.status.starting': 'routine',
  'stream.status.pairing': 'routine',
  'stream.status.waitingGoLive': 'routine',
  // A court phone waiting between matches, or live with a next match to name (court stream spec 2026-11-14 §6.2).
  'stream.status.courtNextAt': 'routine',
  'stream.status.courtNext': 'routine',
  'stream.status.courtNone': 'routine',
  'stream.status.courtAutomaticOff': 'routine',
  // E2 (2026-11-17): the server's automatic start failed for a passing reason, and it retries every 60 s by itself.
  'stream.status.courtStartRetrying': 'routine',
  // Owner, 2026-11-25 ("Retry once by itself"): the server still ends this phone's last session, and native asks once
  // more by itself within 21 s. Plain progress like "Opening the link.": nobody needs to act. If the retry fails, the
  // urgent "Couldn't start the stream" takes the line.
  'stream.status.startDraining': 'routine',
  // E2: the server refused the court's automatic start, and nothing goes live until the organiser acts.
  'stream.status.courtRefusedDestination': 'urgent',
  'stream.status.courtDestinationBusy': 'urgent',
  'stream.status.courtFrozen': 'urgent',
  // N46 (court device check, 2026-11-19): the match was stopped by hand, and nothing starts it until a person does.
  'stream.status.courtMatchStopped': 'urgent',
  'stream.status.waitingDestination': 'urgent',
  'stream.status.refusedDestination': 'urgent',
  'stream.status.refusedCredit': 'urgent',
  'stream.status.refusedEntitlement': 'urgent',
  'stream.status.refusedNoMatch': 'urgent',
  // Owner, 2026-12-01: a court's no_match is a wait, and the server starts the match by itself.
  'stream.status.courtWaitingForMatch': 'routine',
  'stream.status.refusedUnknown': 'urgent',
  'stream.status.startFailed': 'urgent',
  'stream.status.startRetrying': 'urgent',
  'stream.status.goingLiveOrganiser': 'routine',
  'stream.status.goingLiveMatch': 'routine',
  'stream.status.rejoining': 'routine',
  'stream.status.notReadyCamera': 'urgent',
  'stream.status.notReadySound': 'urgent',
  'stream.status.notReadyNetwork': 'urgent',
  'stream.status.notReadyHeld': 'urgent',
  'stream.status.connecting': 'routine',
  'stream.status.live': 'routine',
  // Owner, 2026-11-26: the upload is connected and the viewers' picture is being confirmed, which takes seconds.
  // Nobody needs to act yet: plain progress, as "Opening the link." is, so a phone warning may take the line.
  'stream.status.viewersPending': 'routine',
  // 60 s on air and nothing confirms the viewers' picture: the operator should check the match page. A request to act,
  // so it always wins the line (urgent), and a caption never hides it (spec 2026-11-24 §3a).
  'stream.status.viewersUnconfirmed': 'urgent',
  // Stall fix C, R-S1 (owner, 2026-11-30, "Wait, don't restart"): Cloudflare is behind on a clean upload and the phone
  // waits it out, for up to 3 minutes of the line, then restarts once (the owner's ceiling, 2026-12-01). Nothing is lost
  // while it waits and nobody can act on it, so it is plain progress (routine) by the rule above, never a failure: a
  // phone warning may take the line. It is drawn in caution orange (`CAUTION_LINES`), as the backup link's line is.
  'stream.status.viewersDelayed': 'routine',
  'stream.status.fellBack': 'urgent',
  'stream.status.weakSignal': 'urgent',
  'stream.status.notDelivered': 'urgent',
  'stream.status.cameraTaken': 'urgent',
  'stream.status.cameraInUse': 'urgent',
  'stream.status.cameraReopening': 'urgent',
  'stream.status.micSilenced': 'urgent',
  'stream.status.holding': 'urgent',
  'stream.status.holdingStalled': 'urgent',
  'stream.status.holdingNotDelivered': 'urgent',
  'stream.status.rejoinRetrying': 'urgent',
  'stream.status.stoppedOrganiser': 'urgent',
  'stream.status.stoppedMatch': 'urgent',
  'stream.status.stoppedHoldWindow': 'urgent',
  'stream.status.stoppedNoSignal': 'urgent',
  'stream.status.stoppedMaxDuration': 'urgent',
  'stream.status.stoppedRefused': 'urgent',
  'stream.status.stoppedPhoneLost': 'urgent',
  'stream.status.stoppedBySeazn': 'urgent',
  'stream.status.stopped': 'urgent',
  'stream.status.endedOperator': 'urgent',
  'stream.status.endedFatal': 'urgent',
  'stream.status.engineSilent': 'urgent',
  'stream.status.scoreStale': 'urgent',
  'stream.status.scoreUnavailable': 'urgent',
  'stream.leaveOnAir': 'urgent',
};

/**
 * The on-air lines that the viewers' picture stage stands in for (owner, 2026-11-26): the live line, a court's Next
 * line on air, and the backup link's, which reads Going live before confirmation as the main link does. A camera,
 * trouble or hold line is the machinery's own and always says itself.
 */
const CONFIRMABLE: ReadonlySet<StatusKey> = new Set<StatusKey>([
  'stream.status.live',
  'stream.status.courtNext',
  'stream.status.courtNextAt',
  'stream.status.fellBack',
]);

/**
 * The on-air line for the viewers' picture stage (`airStage`): "Connected · getting viewers' picture ready" while it
 * is being confirmed, "Viewers' picture not confirmed yet" 60 s on with nothing confirming it, and the state's own line
 * once confirmed. A display rule over native's line; native's state is untouched (AGENTS §2).
 */
export function airLineKey(key: StatusKey, stage: AirStage): StatusKey {
  // Stage A task 4: no confirmed picture matters more than a stale score, but a score line still beats Going live.
  if (stage === 'unconfirmed' && OVERLAY_LINES_SET.has(key))
    return 'stream.status.viewersUnconfirmed';
  if (stage === 'live' || !CONFIRMABLE.has(key)) return key;
  return stage === 'goingLive'
    ? 'stream.status.viewersPending'
    : 'stream.status.viewersUnconfirmed';
}

/** The lines the strip draws in caution orange (owner's mock, 2026-11-26): the 60 s warning, and the faults below. */
export const CAUTION_LINES: ReadonlySet<LineKey> = new Set<LineKey>([
  'stream.status.viewersUnconfirmed',
  // Stall fix C (R-S1): the viewers see the picture late. LIVE stays red; the line says so in orange.
  'stream.status.viewersDelayed',
  // Stage A task 4: a score that is stale or cannot be drawn is a fault, orange and never red.
  'stream.status.scoreStale',
  'stream.status.scoreUnavailable',
]);

/** The column's sentence: the status line, or Back's refusal over a calm one. */
export function columnLineKey(statusKey: StatusKey, leaveRefused: boolean): LineKey {
  return leaveRefused && CALM_ON_AIR.has(statusKey) ? 'stream.leaveOnAir' : statusKey;
}

/** The hold's countdown, for the `holding*` lines' `{remaining}` and `{window}`. */
export const selectHoldRemaining = (snapshot: EngineSnapshot) =>
  snapshot.state.kind === 'reconnecting' ? snapshot.state.holdRemainingSeconds : null;
export const selectHoldWindow = (snapshot: EngineSnapshot) =>
  snapshot.state.kind === 'reconnecting' ? snapshot.state.holdWindowSeconds : null;
