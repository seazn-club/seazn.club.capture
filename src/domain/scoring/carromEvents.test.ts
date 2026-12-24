import { carromPadRules } from '@seazn/engine/pad';
import { describe, expect, it } from 'vitest';
import { carromRefusalOf, carromCfgOf } from '@/domain/scoring/carromEngine';
import { carromEventFor, carromPayloadForSend } from '@/domain/scoring/carromEvents';
import type { CarromTap } from '@/domain/scoring/carromTypes';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  DOUBLES,
  SINGLES,
  board as boardSpec,
  judgedLedgerOf,
  ledgerOf,
  queuedOf,
  start,
  toss,
  type Spec,
} from '../../../test/carromLedger';
import { displayOf } from '../../../test/carromPadFixtures';

// S2-9 plan Task 6 (design §7.1): each tap as the event the server records. Every payload is written out from the design,
// with the fixture's entrant ids; the first side is `home`.

const STARTED = [start()];

const eventFor = (tap: CarromTap, on: readonly Spec[] = STARTED, bootstrap: Bootstrap = SINGLES) =>
  carromEventFor(tap, { bootstrap, display: displayOf(on, bootstrap) });

const board = (more: Partial<Extract<CarromTap, { kind: 'board' }>> = {}): CarromTap => ({
  kind: 'board',
  winner: 'first',
  coins: 4,
  queen: null,
  ...more,
});
const adjust = (more: Partial<Extract<CarromTap, { kind: 'adjust' }>> = {}): CarromTap => ({
  kind: 'adjust',
  side: 'second',
  delta: 2,
  reason: 'foul',
  ...more,
});

describe('each tap is the event the server records', () => {
  it('Start is core.start with an empty payload', () => {
    expect(eventFor({ kind: 'start' }, [])).toEqual({ type: 'core.start', payload: {} });
  });

  it('the toss names who breaks first, and nothing else', () => {
    expect(eventFor({ kind: 'toss', side: 'second' }, [])).toEqual({
      type: 'carrom.toss',
      payload: { firstBreak: 'ent-away' },
    });
    expect(eventFor({ kind: 'toss', side: 'first' }, [])).toEqual({
      type: 'carrom.toss',
      payload: { firstBreak: 'ent-home' },
    });
  });

  it('a board names its winner, the coins left and who covered the queen', () => {
    expect(eventFor(board({ queen: 'second' }))).toEqual({
      type: 'carrom.board.summary',
      payload: { winner: 'ent-home', opponentCoinsLeft: 4, queenTo: 'ent-away' },
    });
    expect(eventFor(board({ winner: 'second', queen: 'second', coins: 0 }))?.payload).toEqual({
      winner: 'ent-away',
      opponentCoinsLeft: 0,
      queenTo: 'ent-away',
    });
  });

  it('a queen nobody covered is left out, not sent as null', () => {
    const payload = eventFor(board({ coins: 9 }))?.payload;
    expect(payload).toEqual({ winner: 'ent-home', opponentCoinsLeft: 9 });
    expect(Object.keys(payload as object)).toEqual(['winner', 'opponentCoinsLeft']);
  });

  it('an adjustment names the side, the signed points and the reason', () => {
    expect(eventFor(adjust({ delta: -1 }))).toEqual({
      type: 'carrom.game.adjust',
      payload: { entrantId: 'ent-away', delta: -1, reason: 'foul' },
    });
    expect(eventFor(adjust({ side: 'first', reason: 'due_coins' }))?.payload).toEqual({
      entrantId: 'ent-home',
      delta: 2,
      reason: 'due_coins',
    });
  });

  it('a pair is one entrant, never a person', () => {
    expect(eventFor(board({ queen: 'first' }), STARTED, DOUBLES)?.payload).toEqual({
      winner: 'ent-home',
      opponentCoinsLeft: 4,
      queenTo: 'ent-home',
    });
  });

  it('the same tap twice is the same event twice', () => {
    expect(eventFor(board())).toEqual(eventFor(board()));
  });
});

describe('a tap that names what the match does not have is no event', () => {
  it.each([10, -1, 1.5, NaN])('%s coins left', (coins) => {
    expect(eventFor(board({ coins }))).toBeNull();
  });

  it.each([0, 1.5, NaN])('an adjustment of %s', (delta) => {
    expect(eventFor(adjust({ delta }))).toBeNull();
  });

  it.each(['bad_light', '', 'toString'])('a reason the engine does not list: "%s"', (reason) => {
    expect(eventFor(adjust({ reason }))).toBeNull();
  });

  it('a toss while one stands, or once the match started', () => {
    expect(eventFor({ kind: 'toss', side: 'first' }, [toss('A')])).toBeNull();
    expect(eventFor({ kind: 'toss', side: 'first' }, [start()])).toBeNull();
  });

  it.each(['home', 'away'] as const)('any tap at all while the %s seat is empty', (seat) => {
    const bootstrap = { ...SINGLES, sides: { ...SINGLES.sides, [seat]: null } };
    const live = displayOf(STARTED);
    const before = displayOf([]);
    expect(carromEventFor({ kind: 'start' }, { bootstrap, display: before })).toBeNull();
    expect(
      carromEventFor({ kind: 'toss', side: 'first' }, { bootstrap, display: before }),
    ).toBeNull();
    expect(carromEventFor(board(), { bootstrap, display: live })).toBeNull();
    expect(carromEventFor(adjust(), { bootstrap, display: live })).toBeNull();
  });
});

describe('what the phone sends, over every tap it can make', () => {
  const SIDES = ['first', 'second'] as const;
  const live: readonly CarromTap[] = SIDES.flatMap((side) => [
    ...[0, 1, 9].flatMap((coins) =>
      [null, ...SIDES].map((queen) => board({ winner: side, coins, queen })),
    ),
    ...carromPadRules.adjustReasons.flatMap((reason) =>
      [1, 29].map((delta) => adjust({ side, delta, reason })),
    ),
  ]);
  /** A point off, and all of them, from sides that have 4 each: the pad offers no deduction past a side's own score. */
  const SCORED = [start(), boardSpec('H', 4), boardSpec('A', 4)];
  const deductions: readonly CarromTap[] = SIDES.flatMap((side) =>
    carromPadRules.adjustReasons.flatMap((reason) =>
      [-1, -4].map((delta) => adjust({ side, delta, reason })),
    ),
  );
  const before: readonly CarromTap[] = [
    { kind: 'start' },
    ...SIDES.map((side) => ({ kind: 'toss', side }) as const),
  ];
  /** The only fields a phone writes, by event (Global Constraints: never breaker, queenBy, person, offendingEntrantId). */
  const FIELDS: Readonly<Record<string, readonly string[]>> = {
    'core.start': [],
    'carrom.toss': ['firstBreak'],
    'carrom.board.summary': ['winner', 'opponentCoinsLeft', 'queenTo'],
    'carrom.game.adjust': ['entrantId', 'delta', 'reason'],
  };
  const cases = [
    ...before.map((tap) => ({ tap, on: [] as readonly Spec[] })),
    ...live.map((tap) => ({ tap, on: STARTED })),
    ...deductions.map((tap) => ({ tap, on: SCORED })),
  ];

  it('is one of four events, holding only its own fields and never a null', () => {
    const sent = cases.map(({ tap, on }) => eventFor(tap, on));
    for (const event of sent) {
      if (event === null) throw new Error('a tap the pad offers gave no event');
      expect(Object.keys(event)).toEqual(['type', 'payload']);
      const allowed = FIELDS[event.type];
      if (allowed === undefined) throw new Error(`${event.type} is not the phone's to send`);
      const payload = event.payload as Record<string, unknown>;
      expect(allowed).toEqual(expect.arrayContaining(Object.keys(payload)));
      expect(Object.values(payload)).not.toContain(null);
    }
    expect(new Set(sent.map((event) => event?.type))).toEqual(new Set(Object.keys(FIELDS)));
  });

  it('is taken by the real engine, every time', () => {
    const { home, away } = SINGLES.sides;
    const cfg = carromCfgOf(SINGLES.cfg);
    if (home === null || away === null || cfg === null) throw new Error('the seed is whole');
    const match = {
      fixtureId: SINGLES.fixtureId,
      cfg,
      lineups: { home: lineupOf(home), away: lineupOf(away) },
    };
    for (const { tap, on } of cases) {
      const event = eventFor(tap, on);
      if (event === null) throw new Error('a tap the pad offers gave no event');
      const envelopes = ledgerOf([...on, event]).map((e) => envelopeOf(SINGLES.fixtureId, e));
      expect(carromRefusalOf(match, envelopes)).toBeNull();
    }
  });
});

describe('carromPayloadForSend', () => {
  it('is the payload as queued, whatever the ledger holds and however often it is asked', () => {
    const queued = queuedOf('tap-1', {
      type: 'carrom.board.summary',
      payload: { winner: 'ent-home', opponentCoinsLeft: 4 },
    });
    const send = { bootstrap: SINGLES, ownEventIds: [] };
    const moved = judgedLedgerOf(SINGLES, [toss('A'), start()]);
    for (const copied of [false, true]) {
      expect(carromPayloadForSend(queued, [], copied, send)).toBe(queued.payload);
      expect(carromPayloadForSend(queued, moved, copied, send)).toBe(queued.payload);
    }
  });
});
