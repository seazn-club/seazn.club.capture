import { foldEpochOf } from '@seazn/engine/sport';
import { genericCfgOf, genericRefusalOf } from '@/domain/scoring/genericEngine';
import type { QueuedEvent } from '@/domain/scoring/queue';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import { AWAY_ENTRANT, HOME_ENTRANT, SCORE_CFG, teamsSeed } from '@/services/fakeGenericPad';

/**
 * A literal generic match and a ledger builder for the tests of the fold, the events and the replay (S2-10 plan Task 3),
 * as `carromLedger.ts` is for carrom: a bootstrap as the endpoint sends it, and events appended through the REAL engine,
 * so a ledger a test builds is one the server would hold. Only the inputs are built here; every expected display is
 * written out in the test that asserts it. The sides are the fake server's own.
 */

export const HOME = HOME_ENTRANT;
export const AWAY = AWAY_ENTRANT;
export const PHONE_LINK = 'link-phone';
export const BROWSER_LINK = 'link-browser';

/** A scored match where a draw stands: Northgate Raiders against Riverside Bulls. */
export const TEAMS: Bootstrap = {
  fixtureId: 'fx-gn-teams',
  linkId: PHONE_LINK,
  moduleVersion: '1.0.0',
  rulesVersion: 1,
  screen: 'pad',
  viewOnlyReason: null,
  context: teamsSeed().context,
  lastSeq: 0,
  status: 'in_play',
  sportKey: 'generic',
  cfg: SCORE_CFG,
  epochRequired: foldEpochOf('generic'),
  sides: teamsSeed().sides,
};

/** The same match with its config set. */
export const withCfg = (bootstrap: Bootstrap, cfg: unknown): Bootstrap => ({ ...bootstrap, cfg });

/** An event before it is numbered: what was recorded, and by which link (another device's unless said). */
export type Spec = {
  readonly type: string;
  readonly payload: unknown;
  readonly voids?: number;
  readonly link?: string | null;
};

/** H is the home entrant, the first side; A the away, the second. */
export type Seat = 'H' | 'A';
const entrant = (seat: Seat): string => (seat === 'H' ? HOME : AWAY);

export const start = (): Spec => ({ type: 'core.start', payload: {} });

/** `count` points to `seat` on the running tally; below zero takes them off. */
export const points = (seat: Seat, count: number): Spec => ({
  type: 'generic.score',
  payload: { by: entrant(seat), points: count },
});

/** End match: a result that states nothing, which the engine settles from its own tally. */
export const settle = (): Spec => ({ type: 'generic.result', payload: {} });

/** A typed final score, home first. */
export const final = (home: number, away: number): Spec => ({
  type: 'generic.result',
  payload: { p1Score: home, p2Score: away },
});

/** Win/loss: `seat` won. */
export const won = (seat: Seat): Spec => ({
  type: 'generic.result',
  payload: { winnerId: entrant(seat) },
});

/** Win/loss: nobody won. */
export const draw = (): Spec => ({ type: 'generic.result', payload: { isDraw: true } });

/** The organiser's: `seat` is the side at fault, so the other is awarded the match. The phone never sends it. */
export const forfeit = (seat: Seat, reason: string): Spec => ({
  type: 'core.forfeit',
  payload: { by: entrant(seat), reason },
});

/** The organiser's: the match is abandoned (the engine wants a reason). The phone never sends it. */
export const abandon = (): Spec => ({ type: 'core.abandon', payload: { reason: 'weather' } });

/** The organiser's: time is called, which the engine takes only on a match whose config is `timed`. */
export const timeCalled = (): Spec => ({ type: 'core.time_called', payload: {} });

export const eventId = (seq: number): string => `ev-${seq}`;

/** A void of the event at `seq`, as the web keeps it: the target in the payload and in `voids_event_id`. */
export const voiding = (seq: number): Spec => ({
  type: 'core.void',
  payload: { event_id: eventId(seq) },
  voids: seq,
});

/** Where a ledger's clock starts unless the test says: the first event is a second after it. */
export const LEDGER_FROM = '2026-12-23T10:00:00.000Z';

/** The specs numbered from seq 1 as the server's ledger holds them, a second apart from `from` on. NOT judged. */
export function ledgerOf(specs: readonly Spec[], from: string = LEDGER_FROM): LedgerEvent[] {
  return specs.map((spec, i) => ({
    id: eventId(i + 1),
    seq: i + 1,
    type: spec.type,
    payload: spec.payload,
    recordedAt: new Date(Date.parse(from) + (i + 1) * 1000).toISOString(),
    voids: spec.voids === undefined ? null : eventId(spec.voids),
    deviceLinkId: spec.link === undefined ? BROWSER_LINK : spec.link,
  }));
}

/**
 * The specs as a ledger the REAL engine took: each event is judged against everything before it as the server judges
 * an append, and the first one it refuses throws with the engine's word, so a test cannot build a ledger no server holds.
 */
export function judgedLedgerOf(
  bootstrap: Bootstrap,
  specs: readonly Spec[],
  from: string = LEDGER_FROM,
): LedgerEvent[] {
  const { home, away } = bootstrap.sides;
  const cfg = genericCfgOf(bootstrap.cfg);
  if (home === null || away === null) throw new Error('a ledger needs both sides');
  if (cfg === null) throw new Error('a ledger needs a config the engine reads');
  const match = {
    fixtureId: bootstrap.fixtureId,
    cfg,
    lineups: { home: lineupOf(home), away: lineupOf(away) },
  };
  const events = ledgerOf(specs, from);
  events.forEach((event, i) => {
    const word = genericRefusalOf(
      match,
      events.slice(0, i + 1).map((e) => envelopeOf(bootstrap.fixtureId, e)),
    );
    if (word !== null)
      throw new Error(`the engine refused ${event.type} at seq ${event.seq}: ${word}`);
  });
  return events;
}

/** A tap this phone queued, as the queue file holds it. */
export function queuedOf(key: string, spec: Spec): QueuedEvent {
  const payload = spec.voids === undefined ? spec.payload : { event_id: eventId(spec.voids) };
  return {
    key,
    type: spec.type,
    payload,
    rulesVersion: 1,
    createdAt: '2026-12-23T10:30:00.000Z',
    attempts: 0,
  };
}
