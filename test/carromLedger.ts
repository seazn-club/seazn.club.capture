import { foldEpochOf } from '@seazn/engine/sport';
import { carromCfgOf, carromRefusalOf } from '@/domain/scoring/carromEngine';
import type { QueuedEvent } from '@/domain/scoring/queue';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import {
  AWAY_ENTRANT,
  CLUB29_CFG,
  HOME_ENTRANT,
  doublesSeed,
  singlesSeed,
} from '@/services/fakeCarromPad';

/**
 * Literal carrom matches and a ledger builder for the tests of the fold, the events and the replay (S2-9 plan Task 3), as
 * `tennisLedger.ts` is for tennis: a bootstrap as the endpoint sends it, and events appended through the REAL engine, so
 * a ledger a test builds is one the server would hold. Only the inputs are built here; every expected display is written
 * out in the test that asserts it. The sides are the fake server's own, so there is one Meena Arora and one Ravi Anand.
 */

export const HOME = HOME_ENTRANT;
export const AWAY = AWAY_ENTRANT;
export const PHONE_LINK = 'link-phone';
export const BROWSER_LINK = 'link-browser';

const BASE = {
  linkId: PHONE_LINK,
  moduleVersion: '1.0.0',
  rulesVersion: 1,
  screen: 'pad' as const,
  viewOnlyReason: null,
  context: {
    competition: 'Spring League 2026',
    division: 'Open',
    round: 'Round 1',
    match: 'Match 2',
  },
  lastSeq: 0,
  status: 'in_play',
  sportKey: 'carrom',
  cfg: CLUB29_CFG,
  epochRequired: foldEpochOf('carrom'),
};

/** A Club 29 singles match: Meena Arora against Ravi Anand. */
export const SINGLES: Bootstrap = {
  ...BASE,
  fixtureId: 'fx-cr-singles',
  sides: singlesSeed().sides,
};

/** A Club 29 doubles match: two pairs, one entrant a side. */
export const DOUBLES: Bootstrap = {
  ...BASE,
  fixtureId: 'fx-cr-doubles',
  sides: doublesSeed().sides,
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

export type Seat = 'H' | 'A';
const entrant = (seat: Seat): string => (seat === 'H' ? HOME : AWAY);

export const start = (): Spec => ({ type: 'core.start', payload: {} });

/** The toss: which side breaks the first board. */
export const toss = (seat: Seat): Spec => ({
  type: 'carrom.toss',
  payload: { firstBreak: entrant(seat) },
});

/** A board to `winner` with `coins` of its opponent's left; `queen` is who covered her, left out for nobody (ruling 307). */
export const board = (winner: Seat, coins: number, queen?: Seat): Spec => ({
  type: 'carrom.board.summary',
  payload: {
    winner: entrant(winner),
    opponentCoinsLeft: coins,
    ...(queen === undefined ? {} : { queenTo: entrant(queen) }),
  },
});

/** The umpire's adjustment of `seat`'s score in the open game; below zero to deduct. */
export const adjust = (seat: Seat, delta: number, reason = 'foul'): Spec => ({
  type: 'carrom.game.adjust',
  payload: { entrantId: entrant(seat), delta, reason },
});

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
  const cfg = carromCfgOf(bootstrap.cfg);
  if (home === null || away === null) throw new Error('a ledger needs both sides');
  if (cfg === null) throw new Error('a ledger needs a config the engine reads');
  const match = {
    fixtureId: bootstrap.fixtureId,
    cfg,
    lineups: { home: lineupOf(home), away: lineupOf(away) },
  };
  const events = ledgerOf(specs, from);
  events.forEach((event, i) => {
    const word = carromRefusalOf(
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
