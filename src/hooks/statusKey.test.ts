import { describe, expect, it } from 'vitest';
import type {
  Cause,
  LastEnd,
  NotReady,
  OverlayWord,
  Readiness,
  Refusal,
} from '@/domain/session/Pairing';
import type { DegradeReason, ReconnectCause, SessionState } from '@/domain/session/SessionState';
import type { CameraState, EngineSnapshot, Telemetry } from '@/engine/CaptureEnginePort';
import { createFakeCaptureEngine } from '@/engine/FakeCaptureEngine';
import { IDLE_TELEMETRY } from '@/engine/unreported';
import {
  airLineKey,
  CAUTION_LINES,
  columnLineKey,
  selectHoldRemaining,
  selectHoldWindow,
  selectStatusKey,
  STATUS_LINE_BUDGET,
  type StatusKey,
} from '@/hooks/statusKey';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { createTranslator } from '@/i18n/translate';

/** A level, any level: on air the level decides nothing (spec §4). */
const ARMED_OK: Partial<Telemetry> = { audioLevel: 0.4 };
const READY: Readiness = { camera: true, sound: true, network: true, held: true };
/** Plan B's `Snapshot.camera`: our own with a pairing, none without one. */
const ownCamera = (state: SessionState): CameraState | null =>
  state.kind === 'idle' || state.kind === 'ended' ? null : 'own';
const snap = (
  state: SessionState,
  telemetry: Partial<Telemetry> = ARMED_OK,
  camera: CameraState | null = ownCamera(state),
  ready: Partial<Readiness> = {},
): EngineSnapshot => ({
  state,
  telemetry: { ...IDLE_TELEMETRY, ...telemetry },
  pairing: null,
  broadcast: null,
  ready: { ...READY, ...ready },
  refusal: null,
  lastEnd: null,
  unpaired: null,
  codeEndedPending: false,
  camera,
  reportedAtMs: 0,
  survivesBackground: true,
});
/** What the engine really reports paired and ready: the fake's `paired-ready` scene. */
const PAIRED_READY: EngineSnapshot = (() => {
  const engine = createFakeCaptureEngine(() => 1_790_000_000_000);
  engine.scene('paired-ready');
  const reported = engine.getSnapshot();
  engine.dispose();
  return reported;
})();
/** A row of the amendment's table: `change` spread over the paired-ready snapshot. */
const paired = (change: Partial<EngineSnapshot>): EngineSnapshot => ({
  ...PAIRED_READY,
  ...change,
});
const PAIRED: SessionState = { kind: 'paired' };
const ARMING: SessionState = { kind: 'arming', cause: 'organiser', retrying: false };
const ARMED: SessionState = { kind: 'armed', cause: 'operator', notReady: 'sound' };
const { t } = createTranslator('en');
const line = (s: EngineSnapshot) => t(selectStatusKey(s), { remaining: 38, window: 183 });
const since = 1;
const LIVE: SessionState = { kind: 'publishing', transport: 'srt', sinceEpochMs: since };
const holding = (cause: ReconnectCause): SessionState => ({
  kind: 'reconnecting',
  cause,
  holdRemainingSeconds: 38,
  holdWindowSeconds: 183,
  sinceEpochMs: since,
});

describe('the status line (spec §4 and §5)', () => {
  it.each<[string, SessionState, string]>([
    ['holding', holding('uplink-lost'), 'Uplink lost — holding, 38 s of 183'],
    ['the video stalled', holding('video-stalled'), 'Video stalled — restarting, 38 s of 183'],
    [
      'restarting for viewers',
      holding('not-delivered'),
      'Viewers not receiving — restarting, 38 s of 183',
    ],
    [
      'rejoining after the hold ran out',
      holding('hold-expired'),
      'Uplink lost — live on the server, retrying',
    ],
    [
      'fell back',
      { kind: 'degraded', transport: 'rtmps', reason: 'fell-back-to-rtmps', sinceEpochMs: since },
      'Switched to backup link (RTMPS)',
    ],
    [
      'the uplink is weak',
      { kind: 'degraded', transport: 'srt', reason: 'poor-uplink', sinceEpochMs: since },
      'Weak signal. Still live.',
    ],
    [
      'not delivered',
      { kind: 'degraded', transport: 'srt', reason: 'not-delivered', sinceEpochMs: since },
      'Viewers not receiving — restarting',
    ],
    [
      'camera taken',
      { kind: 'degraded', transport: 'srt', reason: 'camera-taken', sinceEpochMs: since },
      'Camera taken by another app — slate on air',
    ],
    [
      'mic silenced',
      { kind: 'degraded', transport: 'srt', reason: 'mic-silenced', sinceEpochMs: since },
      'Mic silenced by a call',
    ],
    ['idle', { kind: 'idle' }, 'Starting the camera…'],
    ['pairing', { kind: 'pairing' }, 'Pairing this phone…'],
    ['arming', ARMING, 'Going live — started by the organiser'],
    ['armed', ARMED, "Can't go live yet — the mic isn't available"],
    ['connecting', { kind: 'connecting', transport: 'srt' }, 'Opening the link.'],
    [
      'the operator stopped',
      { kind: 'ended', reason: 'operator-stopped', durationMs: 754_000 },
      'You stopped the broadcast.',
    ],
    [
      'a fatal error',
      { kind: 'ended', reason: 'fatal-error', durationMs: null },
      'Something failed. Your code is kept.',
    ],
  ])('says the spec’s sentence when %s', (_name, state, sentence) => {
    expect(line(snap(state))).toBe(sentence);
  });

  // A11: readiness is the chips' and the blocker's; the paired line says what it waits for.
  it('never names a pre-flight problem while paired: the chips and the blocker do', () => {
    const none: Readiness = { camera: false, sound: false, network: false, held: false };
    expect(selectStatusKey(paired({ ready: none }))).toBe('stream.status.waitingGoLive');
  });

  // Spec §4 (owner, 2026-10-06): the level decides nothing on air; a quiet room is plain Live.
  it.each([0, 0.01, 0.049, 0.05, 0.4])('says plain Live on air at level %s', (audioLevel) => {
    expect(line(snap(LIVE, { ...ARMED_OK, audioLevel }))).toBe(
      'Live. Sound and picture going out.',
    );
  });
  // The mic-silenced warning stays (spec §4): its line is the DEGRADED table's, unchanged.

  it('never lets a failing heartbeat change what it says (ruling 5)', () => {
    const heartbeat = {
      lastSentAtEpochMs: 1,
      lastResult: 'failed' as const,
      consecutiveFailures: 40,
      failures: 40,
    };
    const failing = { ...ARMED_OK, heartbeat };
    expect(selectStatusKey(snap(LIVE, failing))).toBe('stream.status.live');
    const pairedFailing = paired({});
    expect(
      selectStatusKey({
        ...pairedFailing,
        telemetry: { ...pairedFailing.telemetry, heartbeat },
      }),
    ).toBe('stream.status.waitingGoLive');
  });

  it('never mentions heat, which the status strip owns (AGENTS §8)', () => {
    const hot = { ...ARMED_OK, shed: 'viewer-feed' as const, thermalStatus: 'severe' as const };
    expect(selectStatusKey(snap(LIVE, hot))).toBe('stream.status.live');
  });

  it('reads no missing rate as trouble: native’s state decides (null is no reading)', () => {
    const noReadings: Partial<Telemetry> = {
      ...ARMED_OK,
      bitrateKbps: null,
      encodedVideoFps: null,
      audioPacketsPerSecond: null,
      deliveredLagMs: null,
      delivery: 'unknown',
    };
    expect(selectStatusKey(snap(LIVE, noReadings))).toBe('stream.status.live');
  });
});

/**
 * Amendment §2's lines, first match wins. Every row starts from what the fake
 * reports paired and ready (`paired`), and each key is written out by hand.
 */
describe('the paired and starting lines (amendment §2)', () => {
  const destination = (destinationName: string | null): Partial<EngineSnapshot> => ({
    pairing: PAIRED_READY.pairing === null ? null : { ...PAIRED_READY.pairing, destinationName },
  });
  const arming = (cause: Cause, retrying: boolean): Partial<EngineSnapshot> => ({
    state: { kind: 'arming', cause, retrying },
  });
  const armed = (cause: Cause, notReady: NotReady | null): Partial<EngineSnapshot> => ({
    state: { kind: 'armed', cause, notReady },
  });
  /** `change` with the pairing's start in flight (court stream Task 13, P2), over whatever pairing it names. */
  const starting = (change: Partial<EngineSnapshot>): Partial<EngineSnapshot> => {
    const pairing = change.pairing ?? PAIRED_READY.pairing;
    return { ...change, pairing: pairing === null ? null : { ...pairing, starting: true } };
  };
  const courtPairing =
    PAIRED_READY.pairing === null ? null : { ...PAIRED_READY.pairing, court: 'Court 2' };
  const REFUSED: readonly (readonly [Refusal, StatusKey])[] = [
    ['no_destination', 'stream.status.refusedDestination'],
    ['no_credit', 'stream.status.refusedCredit'],
    ['not_entitled', 'stream.status.refusedEntitlement'],
    ['no_match', 'stream.status.refusedNoMatch'],
    ['unknown', 'stream.status.refusedUnknown'],
    ['start-failed', 'stream.status.startFailed'],
    // Owner, 2026-11-25: the server still ends this phone's last session; native asks once more by itself.
    ['start-draining', 'stream.status.startDraining'],
  ];
  const LAST_END: readonly (readonly [LastEnd, StatusKey])[] = [
    ['stopped-by-organiser', 'stream.status.stoppedOrganiser'],
    ['stopped-automatically', 'stream.status.stoppedMatch'],
    ['no-signal', 'stream.status.stoppedNoSignal'],
    ['destination-refused', 'stream.status.stoppedRefused'],
    ['max-duration', 'stream.status.stoppedMaxDuration'],
    ['phone-lost', 'stream.status.stoppedPhoneLost'],
    ['ended-by-seazn', 'stream.status.stoppedBySeazn'],
    ['hold-window-expired', 'stream.status.stoppedHoldWindow'],
    ['stopped', 'stream.status.stopped'],
  ];
  const GOING_LIVE: readonly (readonly [Cause, StatusKey])[] = [
    ['organiser', 'stream.status.goingLiveOrganiser'],
    ['automatic', 'stream.status.goingLiveMatch'],
    ['rejoin', 'stream.status.rejoining'],
    ['operator', 'stream.status.connecting'],
  ];
  const NOT_READY: readonly (readonly [NotReady, StatusKey])[] = [
    ['camera', 'stream.status.notReadyCamera'],
    ['sound', 'stream.status.notReadySound'],
    ['network', 'stream.status.notReadyNetwork'],
    ['held', 'stream.status.notReadyHeld'],
  ];
  const ROWS: readonly (readonly [string, Partial<EngineSnapshot>, StatusKey])[] = [
    ['pairing', { state: { kind: 'pairing' } }, 'stream.status.pairing'],
    ['paired, another app’s camera', { camera: 'taken' }, 'stream.status.cameraInUse'],
    [
      'paired, another app’s camera over a refusal',
      { camera: 'taken', refusal: 'no_credit' },
      'stream.status.cameraInUse',
    ],
    ...REFUSED.map(([refusal, key]) => [`paired, refused ${refusal}`, { refusal }, key] as const),
    ...LAST_END.map(([lastEnd, key]) => [`paired, last end ${lastEnd}`, { lastEnd }, key] as const),
    // A refused restart is the newer fact: native clears both at the next start.
    [
      'paired, a refusal over a last end',
      { refusal: 'no_credit', lastEnd: 'stopped-by-organiser' },
      'stream.status.refusedCredit',
    ],
    [
      'paired, a last end over a missing destination',
      { lastEnd: 'max-duration', ...destination(null) },
      'stream.status.stoppedMaxDuration',
    ],
    ['paired, no destination', destination(null), 'stream.status.waitingDestination'],
    // The wire forbids an empty name (minLength 1): read as none, as selectLabel reads an empty label.
    ['paired, an empty destination', destination(''), 'stream.status.waitingDestination'],
    ['paired, a destination', {}, 'stream.status.waitingGoLive'],
    // Court stream Task 13 (P2): the hold's start in flight says what Arming will, the operator's own "Opening the link."
    ['paired, the hold’s start in flight', starting({}), 'stream.status.connecting'],
    [
      'paired, the hold’s start in flight with no destination',
      starting(destination(null)),
      'stream.status.connecting',
    ],
    [
      'paired, the hold’s start in flight on a court',
      starting({ pairing: courtPairing }),
      'stream.status.connecting',
    ],
    // Native clears both at the post; a hand-built one still puts the start first, the newest fact.
    [
      'paired, the hold’s start in flight over a refusal and a last end',
      starting({ refusal: 'no_credit', lastEnd: 'stopped-by-organiser' }),
      'stream.status.connecting',
    ],
    [
      'paired, another app’s camera over the start in flight',
      starting({ camera: 'taken' }),
      'stream.status.cameraInUse',
    ],
    ['arming, retrying', arming('organiser', true), 'stream.status.startRetrying'],
    ['arming, retrying an operator start', arming('operator', true), 'stream.status.startRetrying'],
    ...GOING_LIVE.map(([cause, key]) => [`arming, ${cause}`, arming(cause, false), key] as const),
    ...GOING_LIVE.map(
      ([cause, key]) => [`armed ready, ${cause}`, armed(cause, null), key] as const,
    ),
    ...NOT_READY.map(
      ([notReady, key]) =>
        [`armed, not ready ${notReady}`, armed('organiser', notReady), key] as const,
    ),
    // Starting names who started it, or what it waits for, over whose camera it is.
    [
      'arming, another app’s camera',
      { ...arming('automatic', false), camera: 'taken' },
      'stream.status.goingLiveMatch',
    ],
    [
      'armed, another app’s camera',
      { ...armed('organiser', 'camera'), camera: 'taken' },
      'stream.status.notReadyCamera',
    ],
    [
      'ended, the operator’s Stop',
      { state: { kind: 'ended', reason: 'operator-stopped', durationMs: 1 }, camera: null },
      'stream.status.endedOperator',
    ],
    [
      'ended, a permanent failure',
      { state: { kind: 'ended', reason: 'fatal-error', durationMs: null }, camera: null },
      'stream.status.endedFatal',
    ],
  ];

  it('sweeps every row of the table (PV12: zero rows is a failure)', () => {
    expect(ROWS).toHaveLength(47);
  });

  it.each(ROWS)('%s says %s', (_name, change, key) => {
    expect(selectStatusKey(paired(change))).toBe(key);
  });

  it('starts from a snapshot that is paired, ready, ours and named', () => {
    expect([
      PAIRED_READY.state.kind,
      PAIRED_READY.camera,
      PAIRED_READY.refusal,
      PAIRED_READY.lastEnd,
      PAIRED_READY.pairing?.destinationName,
    ]).toEqual(['paired', 'own', null, null, 'YouTube · Fake CC']);
  });

  it('says the same line for the same snapshot, report after report', () => {
    const snapshot = paired({ refusal: 'unknown' });
    expect([selectStatusKey(snapshot), selectStatusKey({ ...snapshot })]).toEqual([
      'stream.status.refusedUnknown',
      'stream.status.refusedUnknown',
    ]);
  });
});

/**
 * Carry 8: every wire string plan B's engine can send reaches a sentence.
 * The literals are plan B's `.wire` values, copied by hand: a TypeScript-side
 * rename leaves one of them without a line. A Kotlin-side rename leaves these
 * literals green; plan C's contract test is what catches that drift.
 */
describe('every native reason has a line', () => {
  const KEYS = new Set(Object.keys(en));
  it.each(['not-delivered', 'camera-taken', 'mic-silenced', 'poor-uplink', 'fell-back-to-rtmps'])(
    'degraded %s',
    (reason) => {
      const state = { kind: 'degraded', transport: 'srt', reason, sinceEpochMs: 1 };
      expect(KEYS.has(selectStatusKey(snap(state as SessionState)))).toBe(true);
    },
  );
  it.each(['operator-stopped', 'fatal-error'])('ended %s', (reason) => {
    const state = { kind: 'ended', reason, durationMs: null };
    expect(KEYS.has(selectStatusKey(snap(state as SessionState)))).toBe(true);
  });
  it.each(['uplink-lost', 'video-stalled', 'not-delivered', 'hold-expired'])(
    'reconnecting %s',
    (cause) => {
      const state = { ...holding('uplink-lost'), cause };
      expect(KEYS.has(selectStatusKey(snap(state as SessionState)))).toBe(true);
    },
  );
  // The amendment's wire strings (Vocabulary.kt), copied by hand.
  it.each([
    'no_destination',
    'no_credit',
    'not_entitled',
    'unknown',
    'start-failed',
    'start-draining',
  ])('refused %s', (refusal) => {
    expect(KEYS.has(selectStatusKey(paired({ refusal: refusal as Refusal })))).toBe(true);
  });
  it.each([
    'stopped-by-organiser',
    'stopped-automatically',
    'no-signal',
    'destination-refused',
    'max-duration',
    'phone-lost',
    'ended-by-seazn',
    'hold-window-expired',
    'stopped',
  ])('last end %s', (lastEnd) => {
    expect(KEYS.has(selectStatusKey(paired({ lastEnd: lastEnd as LastEnd })))).toBe(true);
  });
  it.each(['organiser', 'automatic', 'operator', 'rejoin'])('starting, cause %s', (cause) => {
    const state = { kind: 'armed', cause, notReady: null };
    expect(KEYS.has(selectStatusKey(paired({ state: state as SessionState })))).toBe(true);
  });
  it.each(['camera', 'sound', 'network', 'held'])('armed, not ready %s', (notReady) => {
    const state = { kind: 'armed', cause: 'operator', notReady };
    expect(KEYS.has(selectStatusKey(paired({ state: state as SessionState })))).toBe(true);
  });
});

describe('in every language', () => {
  const fill = (text: string) => text.replace('{remaining}', '38').replace('{window}', '183');
  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ] as const)('%s says its own holding line, with both numbers', (lang, dictionary) => {
    const said = createTranslator(lang).t(selectStatusKey(snap(holding('uplink-lost'))), {
      remaining: 38,
      window: 183,
    });
    expect(said).toBe(fill(dictionary['stream.status.holding']));
    expect(said).not.toMatch(/[{}]/);
  });
});

/**
 * The camera ruling (fix round 1, replacing carry 11's "whatever the state"):
 * another app's take reads the slate line on air and a plain "in use" line
 * before it; our own reopen, resume or switch reads only on air; a hold's
 * countdown and an ending outrank the camera. One row per cell.
 */
describe('whose camera it is, by state (camera ruling)', () => {
  const TAKEN = 'Camera taken by another app — slate on air';
  const IN_USE = 'Camera in use by another app';
  const REOPENING = 'Camera reopening — picture back shortly';
  const CONNECTING: SessionState = { kind: 'connecting', transport: 'srt' };
  const degraded = (reason: DegradeReason): SessionState => ({
    kind: 'degraded',
    transport: 'srt',
    reason,
    sinceEpochMs: since,
  });
  const ON_AIR: readonly (readonly [string, SessionState])[] = [
    ['publishing', LIVE],
    ['degraded camera-taken', degraded('camera-taken')],
    ['degraded not-delivered', degraded('not-delivered')],
    ['degraded mic-silenced', degraded('mic-silenced')],
  ];
  const OURS = ['reopening', 'resuming', 'switching'] as const;
  const NOT_OWN = ['taken', ...OURS] as const;
  const cells = <A, B>(as: readonly A[], bs: readonly B[]) =>
    as.flatMap((a) => bs.map((b) => [a, b] as const));

  it.each(ON_AIR)('another app’s take on air reads the slate line while %s', (_, state) => {
    expect(line(snap(state, ARMED_OK, 'taken'))).toBe(TAKEN);
  });

  it.each<[string, SessionState]>([
    ['paired', PAIRED],
    ['connecting', CONNECTING],
  ])('another app’s take before air reads “in use”, with no slate claim, while %s', (_, state) => {
    const said = line(snap(state, ARMED_OK, 'taken'));
    expect(said).toBe(IN_USE);
    expect(said).not.toMatch(/slate/i);
  });

  // Amendment §2, Starting: who started it, or what it still needs. A camera
  // taken while Armed blocks as notReady camera, which says so (Task 28).
  it.each<[string, SessionState, string]>([
    ['arming', ARMING, 'Going live — started by the organiser'],
    ['armed', ARMED, "Can't go live yet — the mic isn't available"],
  ])('another app’s take while Starting keeps the %s line', (_, state, said) => {
    expect(line(snap(state, ARMED_OK, 'taken'))).toBe(said);
  });

  it.each(cells(OURS, ON_AIR))(
    'our own %s reads the reopening line on air (%j)',
    (camera, [, state]) => {
      const said = line(snap(state, ARMED_OK, camera));
      expect(said).toBe(REOPENING);
      expect(said).not.toMatch(/slate/i);
    },
  );

  it.each(OURS)(
    'our own %s before air says no reopening: paired says what it waits for',
    (camera) => {
      expect(selectStatusKey(paired({ camera }))).toBe('stream.status.waitingGoLive');
    },
  );

  it.each(OURS)('our own %s before air says no reopening: connecting opens the link', (camera) => {
    expect(line(snap(CONNECTING, ARMED_OK, camera))).toBe('Opening the link.');
  });

  it.each(
    cells(NOT_OWN, [
      ['uplink-lost', 'Uplink lost — holding, 38 s of 183'],
      ['video-stalled', 'Video stalled — restarting, 38 s of 183'],
      ['not-delivered', 'Viewers not receiving — restarting, 38 s of 183'],
    ] as const),
  )('the hold’s countdown outranks a %s camera (%j)', (camera, [cause, said]) => {
    expect(line(snap(holding(cause), ARMED_OK, camera))).toBe(said);
  });

  it.each(
    cells(NOT_OWN, [
      ['operator-stopped', 'You stopped the broadcast.'],
      ['fatal-error', 'Something failed. Your code is kept.'],
    ] as const),
  )('an ending says how it ended over a %s camera (%j)', (camera, [reason, said]) => {
    const ended: SessionState = { kind: 'ended', reason, durationMs: null };
    expect(line(snap(ended, ARMED_OK, camera))).toBe(said);
  });

  // Contract-excluded (plan B: no session, no camera), so pinned rather than trusted.
  it.each(NOT_OWN)('names no %s camera before a session', (camera) => {
    expect(line(snap({ kind: 'idle' }, ARMED_OK, camera))).toBe('Starting the camera…');
  });

  // Pairing has no camera line: the dialog or the claim is what it waits on.
  it.each(NOT_OWN)('names no %s camera while pairing', (camera) => {
    expect(line(snap({ kind: 'pairing' }, ARMED_OK, camera))).toBe('Pairing this phone…');
  });

  it('leaves every line alone while the camera is our own', () => {
    expect(line(snap(CONNECTING, ARMED_OK, 'own'))).toBe('Opening the link.');
    expect(line(snap(degraded('camera-taken'), ARMED_OK, 'own'))).toBe(TAKEN);
    expect(line(snap(degraded('not-delivered'), ARMED_OK, 'own'))).toBe(
      'Viewers not receiving — restarting',
    );
  });

  it.each([
    ['reopening', LIVE, 'switching'],
    ['in-use', PAIRED, 'taken'],
  ] as const)('says the %s line in every language, within the column', (_, state, camera) => {
    for (const lang of ['en', 'es', 'fr', 'nl'] as const) {
      const said = createTranslator(lang).t(selectStatusKey(snap(state, ARMED_OK, camera)));
      expect({
        lang,
        fits: said.length <= STATUS_LINE_BUDGET,
        key: said.startsWith('stream.'),
      }).toEqual({ lang, fits: true, key: false });
    }
  });
});

describe('the hold countdown', () => {
  it('reads native’s remaining and window while reconnecting', () => {
    const s = snap(holding('video-stalled'));
    expect([selectHoldRemaining(s), selectHoldWindow(s)]).toEqual([38, 183]);
  });

  it('is absent otherwise', () => {
    expect([selectHoldRemaining(snap(LIVE)), selectHoldWindow(snap(LIVE))]).toEqual([null, null]);
  });
});

/**
 * Ruling I2: Back's line on air stands in only for a calm on-air line. Every
 * outage or fault line outranks it, so it can never hide one.
 */
describe('Back’s line on air (ruling I2)', () => {
  // Task 28: the three Starting lines that name who started it stand in, as
  // "Opening the link." does; a not-ready or retrying line outranks Back's.
  it.each([
    'stream.status.connecting',
    'stream.status.live',
    'stream.status.goingLiveOrganiser',
    'stream.status.goingLiveMatch',
    'stream.status.rejoining',
    // Owner, 2026-11-26: Going live's line is plain progress, as Live is.
    'stream.status.viewersPending',
  ] as const)('stands in for the calm line %s', (key) => {
    expect(columnLineKey(key, true)).toBe('stream.leaveOnAir');
  });

  it.each([
    'stream.status.weakSignal',
    'stream.status.fellBack',
    'stream.status.notDelivered',
    'stream.status.cameraTaken',
    'stream.status.cameraReopening',
    // N2: reachable on air as connecting with the camera taken, then Back.
    'stream.status.cameraInUse',
    'stream.status.micSilenced',
    'stream.status.holding',
    'stream.status.holdingStalled',
    'stream.status.holdingNotDelivered',
    'stream.status.rejoinRetrying',
    'stream.status.startRetrying',
    'stream.status.notReadyHeld',
    // Owner, 2026-11-26: 60 s with the viewers' picture not confirmed asks the operator to look.
    'stream.status.viewersUnconfirmed',
  ] as const)('is outranked by the fault line %s', (key) => {
    expect(columnLineKey(key, true)).toBe(key);
  });

  // N2: built from the dictionary, so a status line added later is covered
  // without anyone remembering this list. Only the calm lines yield: the five, a court's two Next lines on air,
  // Going live's (owner, 2026-11-26), and the two score lines.
  it('is outranked by every other status line in the dictionary', () => {
    const calm = [
      'stream.status.viewersPending',
      'stream.status.connecting',
      'stream.status.live',
      'stream.status.goingLiveOrganiser',
      'stream.status.goingLiveMatch',
      'stream.status.rejoining',
      'stream.status.courtNextAt',
      'stream.status.courtNext',
      // Stage A task 4: Back's refusal is the operator's own action, so it yields over a score line.
      'stream.status.scoreStale',
      'stream.status.scoreUnavailable',
      // Stall fix C: a delayed picture is live and calm; Back's "hold Stop" stands in for it as for Live.
      'stream.status.viewersDelayed',
    ];
    const others = Object.keys(en).filter(
      (key) => key.startsWith('stream.status.') && !calm.includes(key),
    ) as Parameters<typeof columnLineKey>[0][];
    expect(others.length).toBeGreaterThan(20);
    for (const key of others) {
      expect({ key, shown: columnLineKey(key, true) }).toEqual({ key, shown: key });
    }
  });

  it('is not shown without a refused Back', () => {
    expect(columnLineKey('stream.status.live', false)).toBe('stream.status.live');
  });
});

/**
 * Owner, 2026-11-26: red LIVE means viewers can see the picture. Until the picture is confirmed the on-air line says
 * the phone is connected and the picture is being got ready; 60 s on with nothing confirming it, it says so. The keys
 * are written out here, never read from the rule.
 */
describe('the viewers’ picture line (owner, 2026-11-26)', () => {
  it.each([
    ['stream.status.live'],
    ['stream.status.courtNext'],
    ['stream.status.courtNextAt'],
    // The backup link reads Going live too, before confirmation, as on the main link.
    ['stream.status.fellBack'],
  ] as const)('stands in for %s while the picture is being confirmed, and after 60 s', (key) => {
    expect(airLineKey(key, 'goingLive')).toBe('stream.status.viewersPending');
    expect(airLineKey(key, 'unconfirmed')).toBe('stream.status.viewersUnconfirmed');
    expect(airLineKey(key, 'live')).toBe(key);
  });

  it.each([
    ['stream.status.cameraReopening'],
    ['stream.status.cameraTaken'],
    ['stream.status.weakSignal'],
    ['stream.status.notDelivered'],
    ['stream.status.micSilenced'],
    ['stream.status.holding'],
    ['stream.status.connecting'],
    ['stream.status.engineSilent'],
  ] as const)('never stands in for %s', (key) => {
    expect(airLineKey(key, 'goingLive')).toBe(key);
    expect(airLineKey(key, 'unconfirmed')).toBe(key);
  });

  it('says it in every language, from the dictionary', () => {
    const lines = Object.fromEntries(
      (['en', 'es', 'fr', 'nl'] as const).map((lang) => {
        const { t } = createTranslator(lang);
        return [lang, [t('stream.status.viewersPending'), t('stream.status.viewersUnconfirmed')]];
      }),
    );
    expect(lines).toEqual({
      en: [en['stream.status.viewersPending'], en['stream.status.viewersUnconfirmed']],
      es: [es['stream.status.viewersPending'], es['stream.status.viewersUnconfirmed']],
      fr: [fr['stream.status.viewersPending'], fr['stream.status.viewersUnconfirmed']],
      nl: [nl['stream.status.viewersPending'], nl['stream.status.viewersUnconfirmed']],
    });
    expect(en['stream.status.viewersPending']).toBe("Connected · getting viewers' picture ready");
    expect(en['stream.status.viewersUnconfirmed']).toBe("Viewers' picture not confirmed yet");
  });

  it('colours the 60 s warning, the delay and the two score lines as cautions', () => {
    expect([...CAUTION_LINES].sort()).toEqual([
      'stream.status.scoreStale',
      'stream.status.scoreUnavailable',
      'stream.status.viewersDelayed',
      'stream.status.viewersUnconfirmed',
    ]);
  });
});

/**
 * Stall fix C, the owner's ruling R-S1 (2026-11-30, "Wait, don't restart"): with a clean upload, Cloudflare falling
 * behind is waited out, and the line says the viewers' picture is delayed. Native decides it (`broadcast.viewersDelayed`);
 * the line only says it. The key and the copy are written out here.
 */
describe('the viewers’ picture delayed line (R-S1)', () => {
  const BROADCAST_HELD = {
    sid: 'sess_42',
    cause: 'organiser',
    playbackUrl: 'https://video.example/fake/manifest/video.m3u8',
    label: 'Example Town v Sample CC',
    holdWindowSeconds: { srt: 183, rtmps: 180 },
    maxDurationMinutes: 300,
    scoreUpdates: 'realtime',
    srtOffered: true,
    viewersDelayed: false,
  } as const;
  const held = (state: SessionState, viewersDelayed: boolean): EngineSnapshot => ({
    ...snap(state),
    pairing: PAIRED_READY.pairing,
    broadcast: { ...BROADCAST_HELD, viewersDelayed },
  });

  it('says the picture is delayed on air, and Live once it is not', () => {
    expect(selectStatusKey(held(LIVE, true))).toBe('stream.status.viewersDelayed');
    expect(selectStatusKey(held(LIVE, false))).toBe('stream.status.live');
  });

  it('outranks a court’s Next line on air: the delay is news, the next match is not', () => {
    const court = {
      ...held(LIVE, true),
      pairing:
        PAIRED_READY.pairing === null
          ? null
          : {
              ...PAIRED_READY.pairing,
              court: 'Court 2',
              next: { label: 'A v B', scheduledStart: null },
            },
    };
    expect(selectStatusKey(court)).toBe('stream.status.viewersDelayed');
  });

  it('outranks a stale score: the machinery’s own line', () => {
    const stale = {
      ...held(LIVE, true),
      pairing:
        PAIRED_READY.pairing === null
          ? null
          : { ...PAIRED_READY.pairing, overlay: 'stale' as const },
    };
    expect(selectStatusKey(stale)).toBe('stream.status.viewersDelayed');
  });

  it.each<[string, SessionState]>([
    [
      'degraded',
      { kind: 'degraded', transport: 'srt', reason: 'poor-uplink', sinceEpochMs: since },
    ],
    ['reconnecting', holding('uplink-lost')],
    ['connecting', { kind: 'connecting', transport: 'srt' }],
  ])('never says it while %s: that state’s own line', (_why, state) => {
    expect(selectStatusKey(held(state, true))).not.toBe('stream.status.viewersDelayed');
  });

  it('is the camera’s line’s to outrank, as Live is', () => {
    expect(selectStatusKey({ ...held(LIVE, true), camera: 'reopening' })).toBe(
      'stream.status.cameraReopening',
    );
  });

  it('stays itself through the viewers’ picture stages: the playlist moving is what shows it', () => {
    expect(airLineKey('stream.status.viewersDelayed', 'goingLive')).toBe(
      'stream.status.viewersDelayed',
    );
    expect(airLineKey('stream.status.viewersDelayed', 'unconfirmed')).toBe(
      'stream.status.viewersDelayed',
    );
    expect(airLineKey('stream.status.viewersDelayed', 'live')).toBe('stream.status.viewersDelayed');
  });

  it('gives way to Back’s “hold Stop”, as Live does', () => {
    expect(columnLineKey('stream.status.viewersDelayed', true)).toBe('stream.leaveOnAir');
  });

  it('says it in every language, from the dictionary, within the line budget', () => {
    expect({
      en: en['stream.status.viewersDelayed'],
      es: es['stream.status.viewersDelayed'],
      fr: fr['stream.status.viewersDelayed'],
      nl: nl['stream.status.viewersDelayed'],
    }).toEqual({
      en: "Viewers' picture is delayed",
      es: 'La imagen del público va con retraso',
      fr: 'Image du public en retard',
      nl: 'Beeld voor kijkers loopt achter',
    });
    for (const dict of [en, es, fr, nl])
      expect(dict['stream.status.viewersDelayed'].length).toBeLessThanOrEqual(STATUS_LINE_BUDGET);
  });
});

/** Stage A task 4: the score the phone draws into its video, said in the strip's one line. */
describe('the score overlay’s line', () => {
  const withOverlay = (base: EngineSnapshot, overlay: OverlayWord): EngineSnapshot => ({
    ...base,
    pairing: base.pairing === null ? null : { ...base.pairing, overlay },
  });
  const onAir = (overlay: OverlayWord) =>
    withOverlay({ ...snap(LIVE), pairing: PAIRED_READY.pairing }, overlay);
  const beforeAir = (overlay: OverlayWord) => withOverlay(PAIRED_READY, overlay);

  it('overlay stale on air shows scoreStale', () => {
    expect(selectStatusKey(onAir('stale'))).toBe('stream.status.scoreStale');
  });
  it('overlay refused before air shows scoreUnavailable', () => {
    expect(selectStatusKey(beforeAir('refused'))).toBe('stream.status.scoreUnavailable');
  });
  it('failed reads as unavailable, on air too', () => {
    expect(selectStatusKey(onAir('failed'))).toBe('stream.status.scoreUnavailable');
  });
  it.each(['off', 'loading', 'ready'] as const)('%s shows no score line', (word) => {
    expect(selectStatusKey(onAir(word))).toBe('stream.status.live');
    expect(selectStatusKey(beforeAir(word))).toBe(selectStatusKey(PAIRED_READY));
  });
  it('no pairing, no score line', () => {
    expect(selectStatusKey(snap(LIVE))).toBe('stream.status.live');
  });
  it('trouble beats scoreStale', () => {
    const degraded: SessionState = { kind: 'degraded', reason: 'poor-uplink' } as SessionState;
    expect(
      selectStatusKey(withOverlay({ ...snap(degraded), pairing: PAIRED_READY.pairing }, 'stale')),
    ).toBe('stream.status.weakSignal');
    const reconnecting = snap({
      kind: 'reconnecting',
      cause: 'uplink-lost',
      holdRemainingSeconds: 10,
      holdWindowSeconds: 60,
    } as SessionState);
    expect(
      selectStatusKey(withOverlay({ ...reconnecting, pairing: PAIRED_READY.pairing }, 'stale')),
    ).toBe('stream.status.holding');
  });
  it('a refusal beats scoreUnavailable, and a taken camera beats scoreStale', () => {
    expect(selectStatusKey({ ...beforeAir('failed'), refusal: 'no_credit' })).toBe(
      'stream.status.refusedCredit',
    );
    expect(selectStatusKey({ ...onAir('stale'), camera: 'taken' })).toBe(
      'stream.status.cameraTaken',
    );
  });
  it('is orange, urgent, and says itself in every language from the dictionary', () => {
    expect(CAUTION_LINES.has('stream.status.scoreStale')).toBe(true);
    expect(CAUTION_LINES.has('stream.status.scoreUnavailable')).toBe(true);
    expect(en['stream.status.scoreStale']).toBe('Score not updating · check the match page');
    // Final review M5: neutral, so the same line is true before air and on air.
    expect(en['stream.status.scoreUnavailable']).toBe("Score can't be shown · camera only");
    for (const lang of ['es', 'fr', 'nl'] as const) {
      const { t } = createTranslator(lang);
      const dictionary = { es, fr, nl }[lang];
      expect(t('stream.status.scoreStale')).toBe(dictionary['stream.status.scoreStale']);
      expect(dictionary['stream.status.scoreStale']).not.toBe(en['stream.status.scoreStale']);
      expect(dictionary['stream.status.scoreUnavailable']).not.toBe(
        en['stream.status.scoreUnavailable'],
      );
    }
  });
  it('back on air shows hold stop over a stale score', () => {
    expect(columnLineKey(selectStatusKey(onAir('stale')), true)).toBe('stream.leaveOnAir');
    expect(columnLineKey('stream.status.scoreStale', true)).toBe('stream.leaveOnAir');
    expect(columnLineKey('stream.status.scoreUnavailable', true)).toBe('stream.leaveOnAir');
    expect(columnLineKey('stream.status.scoreStale', false)).toBe('stream.status.scoreStale');
  });
  it('viewers unconfirmed beats a stale score', () => {
    for (const word of ['stale', 'failed'] as const) {
      const key = selectStatusKey(onAir(word));
      expect(airLineKey(key, 'unconfirmed')).toBe('stream.status.viewersUnconfirmed');
      // Still within the first 60 s the score line is the more urgent of the two.
      expect(airLineKey(key, 'goingLive')).toBe(key);
      expect(airLineKey(key, 'live')).toBe(key);
    }
  });
});
