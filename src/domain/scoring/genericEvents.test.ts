import { describe, expect, it } from 'vitest';
import { genericCfgOf, genericRefusalOf } from '@/domain/scoring/genericEngine';
import {
  genericEventFor,
  genericEventOf,
  genericPayloadForSend,
  genericStaleTap,
  tallyBase,
} from '@/domain/scoring/genericEvents';
import type { GenericDisplay, GenericTap } from '@/domain/scoring/genericTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import { openMatch, step } from '@/domain/scoring/scoringMatch';
import type { MatchEffect, MatchEvent } from '@/domain/scoring/scoringMatchState';
import { isWithdrawal, type ScoringSport } from '@/domain/scoring/scoringSport';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import { WIN_LOSS_CFG } from '@/services/fakeGenericPad';
import { firstTo3, type FirstTo3 } from '../../../test/firstTo3Sport';
import {
  PHONE_LINK,
  TEAMS,
  final,
  judgedLedgerOf,
  ledgerOf,
  points,
  queuedOf,
  settle,
  start,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/genericLedger';
import { NOW, queueOf, savesOf, sendsOf } from '../../../test/scoringMatchFixtures';

// S2-10 plan Task 5: each tap as the event the server records, and the End match its send withdraws (ruling 346). Every
// payload is written out from the plan, with the fixture's entrant ids; the first side is `home`.

const SIDES = { home: 'ent-home', away: 'ent-away' };
const AT_24_21 = { first: 24, second: 21 };
const END: GenericTap = { kind: 'end', at: AT_24_21 };
const cfg = genericCfgOf(TEAMS.cfg);
if (cfg === null) throw new Error('the seed is whole');

const LIVE: GenericDisplay = {
  sides: { first: { players: ['Northgate Raiders'] }, second: { players: ['Riverside Bulls'] } },
  context: { ...TEAMS.context, sides: ['Northgate Raiders', 'Riverside Bulls'] },
  cfg,
  phase: 'live',
  timed: null,
  winner: null,
  ending: null,
  score: AT_24_21,
  scored: true,
  moves: 3,
  own: 0,
  takes: () => true,
  lastTap: null,
  undoable: false,
};
const at = (first: number, second: number, more: Partial<GenericDisplay> = {}): GenericDisplay => ({
  ...LIVE,
  score: { first, second },
  ...more,
});
const eventFor = (tap: GenericTap, display = LIVE, bootstrap: Bootstrap = TEAMS) =>
  genericEventFor(tap, { bootstrap, display });

describe('each tap is the event the server records', () => {
  const cases: readonly (readonly [string, GenericTap, unknown])[] = [
    ['Start', { kind: 'start' }, { type: 'core.start', payload: {} }],
    [
      '+3 to the first side',
      { kind: 'points', side: 'first', points: 3 },
      { type: 'generic.score', payload: { by: 'ent-home', points: 3 } },
    ],
    [
      '−1 to the second',
      { kind: 'points', side: 'second', points: -1 },
      { type: 'generic.score', payload: { by: 'ent-away', points: -1 } },
    ],
    ['End match at 24–21', END, { type: 'generic.result', payload: {}, base: 24_000_021 }],
    [
      'a typed 42–38',
      { kind: 'final', score: { first: 42, second: 38 } },
      { type: 'generic.result', payload: { p1Score: 42, p2Score: 38 } },
    ],
    [
      'the first side won',
      { kind: 'result', winner: 'first' },
      { type: 'generic.result', payload: { winnerId: 'ent-home' } },
    ],
    [
      'the second side won',
      { kind: 'result', winner: 'second' },
      { type: 'generic.result', payload: { winnerId: 'ent-away' } },
    ],
    [
      'a draw',
      { kind: 'result', winner: 'draw' },
      { type: 'generic.result', payload: { isDraw: true } },
    ],
  ];

  it.each(cases)('%s', (_name, tap, event) => {
    expect(genericEventOf(tap, SIDES)).toEqual(event);
    expect(eventFor(tap)).toEqual(event);
    // `toEqual` forgives a field that is there and undefined: only an End carries a `base` at all.
    expect(Object.keys(eventFor(tap) ?? {})).toEqual(Object.keys(event as object));
  });

  it('a payload holds no field it does not need', () => {
    const fields = (tap: GenericTap) => Object.keys(eventFor(tap)?.payload as object);
    expect(fields({ kind: 'result', winner: 'draw' })).toEqual(['isDraw']);
    expect(fields({ kind: 'result', winner: 'first' })).toEqual(['winnerId']);
    expect(fields({ kind: 'final', score: AT_24_21 })).toEqual(['p1Score', 'p2Score']);
    expect(fields(END)).toEqual([]);
  });

  it.each([50, -50])('takes %s points, the most one tap may move', (count) => {
    expect(eventFor({ kind: 'points', side: 'first', points: count })?.payload).toEqual({
      by: 'ent-home',
      points: count,
    });
  });

  it('takes a typed 500–0, the ends of what can be typed', () => {
    expect(eventFor({ kind: 'final', score: { first: 500, second: 0 } })?.payload).toEqual({
      p1Score: 500,
      p2Score: 0,
    });
  });
});

describe('a tap no pad makes is no event', () => {
  it.each([0, 1.5, 51, -51, NaN])('%s points', (count) => {
    expect(genericEventOf({ kind: 'points', side: 'first', points: count }, SIDES)).toBeNull();
  });

  it.each([501, -1, 2.5, NaN])('a final score of %s, on either side', (score) => {
    const typed = (first: number, second: number) =>
      genericEventOf({ kind: 'final', score: { first, second } }, SIDES);
    expect(typed(score, 3)).toBeNull();
    expect(typed(3, score)).toBeNull();
  });

  it.each(['home', 'away'] as const)('any tap at all while the %s seat is empty', (seat) => {
    const bootstrap = { ...TEAMS, sides: { ...TEAMS.sides, [seat]: null } };
    const taps: readonly GenericTap[] = [
      { kind: 'start' },
      { kind: 'points', side: 'first', points: 1 },
      END,
      { kind: 'final', score: AT_24_21 },
      { kind: 'result', winner: 'draw' },
    ];
    for (const tap of taps) expect(eventFor(tap, LIVE, bootstrap)).toBeNull();
  });

  it.each([
    [24, 22],
    [25, 21],
    [21, 24],
  ])('End held at 24–21 on a display at %s–%s', (first, second) => {
    expect(eventFor(END, at(first, second))).toBeNull();
  });
});

describe('genericStaleTap: an End whose score moved under the finger', () => {
  it.each([
    [24, 22],
    [27, 21],
  ])('says the score changed at %s–%s', (first, second) => {
    expect(genericStaleTap(END, at(first, second))).toBe('scoreChanged');
  });

  it('says nothing while the score stands', () => {
    expect(genericStaleTap(END, LIVE)).toBeNull();
  });

  it.each(['decided', 'ended', 'notStarted'] as const)(
    'never says hold again on a match that is %s',
    (phase) => {
      expect(genericStaleTap(END, at(42, 38, { phase }))).toBeNull();
    },
  );

  it('says nothing of any other tap, whatever the score', () => {
    expect(genericStaleTap({ kind: 'points', side: 'first', points: 1 }, at(3, 9))).toBeNull();
    expect(genericStaleTap({ kind: 'final', score: AT_24_21 }, at(3, 9))).toBeNull();
  });
});

/** The End held at 24–21, as the queue file holds it. */
const HELD: QueuedEvent = { ...queuedOf('k-end', settle()), base: 24_000_021, sides: SIDES };
const PLAYED = [start(), points('H', 24), points('A', 21)];
const WITHDRAWN = {
  line: { event: 'scoring.generic.result-withdrawn', fields: { reason: 'score-moved' } },
  said: 'scoring.generic.refusal.scoreChanged',
};
/** What the send makes of `queued`. No bootstrap unless given, as in the background. */
const sent = (
  queued: QueuedEvent,
  ledger: readonly LedgerEvent[],
  copied = false,
  bootstrap: Bootstrap | null = null,
) => genericPayloadForSend(queued, ledger, copied, { bootstrap, ownEventIds: [] });
const expectWithdrawn = (answer: unknown) => {
  expect(isWithdrawal(answer)).toBe(true);
  expect(answer).toMatchObject(WITHDRAWN);
};

describe('genericPayloadForSend: a result goes only at the score it was held at', () => {
  it.each([
    ['over 24–21', PLAYED],
    [
      'at the same score by another path',
      [start(), points('A', 21), points('H', 25), points('H', -1)],
    ],
    ['after a point and its void', [...PLAYED, points('A', 1), voiding(4)]],
  ])('End held at 24–21 goes %s', (_name, specs) => {
    expect(sent(HELD, judgedLedgerOf(TEAMS, specs))).toEqual({});
    expect(sent(HELD, judgedLedgerOf(TEAMS, specs), false, TEAMS)).toEqual({});
  });

  it.each<[string, readonly Spec[]]>([
    ['another link’s point later', [...PLAYED, points('A', 1)]],
    ['a void of a point', [...PLAYED, voiding(3)]],
    ['the sides’ scores the other way round', [start(), points('H', 21), points('A', 24)]],
    ['no point at all', [start()]],
  ])('withdraws it over %s, with a bootstrap or without', (_name, specs) => {
    expectWithdrawn(sent(HELD, judgedLedgerOf(TEAMS, specs)));
    expectWithdrawn(sent(HELD, judgedLedgerOf(TEAMS, specs), false, TEAMS));
  });

  it('withdraws one held on top of this phone’s +3 that never reached the ledger', () => {
    const onTop = { ...HELD, base: 27_000_021 };
    expectWithdrawn(sent(onTop, judgedLedgerOf(TEAMS, PLAYED)));
    const landed = [...PLAYED, { ...points('H', 3), link: PHONE_LINK }];
    expect(sent(onTop, judgedLedgerOf(TEAMS, landed))).toEqual({});
  });

  it('withdraws one with no sides, or with sides the ledger does not know', () => {
    const { sides: _sides, ...bare } = HELD;
    expectWithdrawn(sent(bare, judgedLedgerOf(TEAMS, PLAYED)));
    const others = { ...HELD, sides: { home: 'ent-new-home', away: 'ent-new-away' } };
    expectWithdrawn(sent(others, judgedLedgerOf(TEAMS, PLAYED)));
  });

  it('sends a copied one over any ledger, with sides or without', () => {
    const { sides: _sides, ...bare } = HELD;
    const moved = judgedLedgerOf(TEAMS, [...PLAYED, points('A', 1)]);
    for (const queued of [HELD, bare]) {
      expect(sent(queued, moved, true)).toBe(queued.payload);
      expect(sent(queued, [], true)).toBe(queued.payload);
    }
  });

  it('sends a typed score, a winner, a point and an Undo over any tally', () => {
    const specs: readonly Spec[] = [
      final(42, 38),
      { type: 'generic.result', payload: { winnerId: 'ent-home' } },
      { type: 'generic.result', payload: { isDraw: true } },
      points('H', 3),
      voiding(2),
      start(),
    ];
    for (const spec of specs) {
      const queued = { ...queuedOf('k', spec), sides: SIDES };
      for (const ledger of [[], ledgerOf(PLAYED)]) {
        expect(sent(queued, ledger)).toBe(queued.payload);
      }
    }
  });

  it('only a result is ever judged: a base on another tap is not a tally', () => {
    const queued = { ...queuedOf('k', points('H', 3)), base: 7, sides: SIDES };
    expect(sent(queued, ledgerOf(PLAYED))).toBe(queued.payload);
  });

  it('gives the same answer to two sends over one ledger', () => {
    const still = judgedLedgerOf(TEAMS, PLAYED);
    const moved = judgedLedgerOf(TEAMS, [...PLAYED, points('A', 1)]);
    expect(sent(HELD, still)).toBe(sent(HELD, still));
    expect(sent(HELD, moved)).toEqual(sent(HELD, moved));
  });

  it('tells the record no name, no id and no number', () => {
    const answer = sent(HELD, judgedLedgerOf(TEAMS, [...PLAYED, points('A', 1)]));
    if (!isWithdrawal(answer)) throw new Error('it was sent');
    // The whole line, exactly: `toMatchObject` above would forgive one more field.
    expect(answer.line).toEqual(WITHDRAWN.line);
    expect(JSON.stringify(answer.line)).not.toMatch(/ent-|Northgate|Riverside|\d/);
  });
});

describe('a result sent once, its answer lost, through the match runtime', () => {
  /** The background sender's sport: generic's send behind a fold it never asks (`judge: 'trust'`). */
  const sender: ScoringSport<FirstTo3> = {
    ...firstTo3,
    key: 'generic',
    payloadForSend: genericPayloadForSend,
  };
  /** A match reopened with the End waiting, once tried; every save lands, then `events` is what the server gives. */
  const reopened = (bootstrap: Bootstrap | null, ledger: LedgerEvent[], events: LedgerEvent[]) => {
    const opened = openMatch(
      {
        sport: sender,
        queue: queueOf({ fixtureId: TEAMS.fixtureId, pending: [{ ...HELD, attempts: 1 }] }),
        ledger,
        bootstrap,
        toss: null,
        judge: 'trust',
        foreground: true,
        rulesVersion: 1,
        decidedAt: null,
      },
      NOW,
    );
    let state = opened.state;
    const effects: MatchEffect[] = [];
    const run = (event: MatchEvent<FirstTo3>) => {
      const next = step(state, event, NOW);
      state = next.state;
      effects.push(...next.effects);
      for (const save of savesOf(next.effects)) run({ kind: 'saved', n: save.n });
    };
    run({ kind: 'fetched', events });
    return { state, effects };
  };
  const RECENT = '2026-12-23T10:30:00.000Z';
  const byPhone = { ...settle(), link: PHONE_LINK };

  it.each([
    ['held', TEAMS],
    ['missing', null],
  ])('goes again when the score has not moved, the bootstrap %s', (_name, bootstrap) => {
    const { state, effects } = reopened(bootstrap, ledgerOf(PLAYED, RECENT), []);
    expect(sendsOf(effects).map((send) => [send.body.idempotency_key, send.body.payload])).toEqual([
      ['k-end', {}],
    ]);
    expect(state.line).toBeNull();
  });

  it('goes again when the server had taken it and the score moved since: never hold again', () => {
    // The server took it at 24–21; the organiser then voided it and gave the other side a point.
    const all = judgedLedgerOf(TEAMS, [...PLAYED, byPhone], RECENT);
    const more = ledgerOf([...PLAYED, byPhone, voiding(4), points('A', 1)], RECENT).map((event) =>
      // Timed before the tap was made, so the reconnect question does not stand in front of the send.
      event.seq === 6 ? { ...event, recordedAt: '2026-12-23T10:00:00.000Z' } : event,
    );
    const { state, effects } = reopened(TEAMS, all.slice(0, 3), more.slice(3));
    expect(effects.filter((effect) => effect.kind === 'withdrawn')).toEqual([]);
    expect(sendsOf(effects).map((send) => send.body.idempotency_key)).toEqual(['k-end']);
    expect(state.line).toBeNull();
  });

  it('is withdrawn when the server never had it and the score moved', () => {
    const moved = ledgerOf([...PLAYED, points('A', 1)]);
    const { state, effects } = reopened(null, moved, []);
    expect(sendsOf(effects)).toEqual([]);
    expect(state.sync.queue.pending).toEqual([]);
    expect(state.line).toEqual({ kind: 'refusal', key: 'scoring.generic.refusal.scoreChanged' });
  });
});

describe('what the phone sends, over every tap it can make', () => {
  const SEATS = ['first', 'second'] as const;
  const scored: readonly GenericTap[] = [
    ...SEATS.flatMap((side) =>
      [1, 2, 3, 5, -1].map((count) => ({ kind: 'points', side, points: count }) as const),
    ),
    END,
    { kind: 'final', score: { first: 42, second: 38 } },
  ];
  const winLoss = (['first', 'second', 'draw'] as const).map(
    (winner) => ({ kind: 'result', winner }) as const,
  );
  const cases: readonly {
    readonly tap: GenericTap;
    readonly on: readonly Spec[];
    readonly bootstrap: Bootstrap;
  }[] = [
    { tap: { kind: 'start' }, on: [], bootstrap: TEAMS },
    ...scored.map((tap) => ({ tap, on: PLAYED, bootstrap: TEAMS })),
    ...winLoss.map((tap) => ({
      tap,
      on: [start()],
      bootstrap: withCfg(TEAMS, WIN_LOSS_CFG),
    })),
  ];
  /** Every shape a phone may write, by event (Global Constraints). */
  const SHAPES: Readonly<Record<string, readonly string[]>> = {
    'core.start': [''],
    'generic.score': ['by,points'],
    'generic.result': ['', 'p1Score,p2Score', 'winnerId', 'isDraw'],
  };

  it('is one of three events, in one of its own shapes, never with a null', () => {
    const seen = cases.map(({ tap, bootstrap }) => {
      const event = eventFor(tap, LIVE, bootstrap);
      if (event === null) throw new Error('a tap the pad offers gave no event');
      const payload = event.payload as Record<string, unknown>;
      const shape = Object.keys(payload).join(',');
      expect(SHAPES[event.type]).toContain(shape);
      expect(Object.values(payload)).not.toContain(null);
      return `${event.type}:${shape}`;
    });
    expect([...new Set(seen)].sort()).toEqual(
      Object.entries(SHAPES)
        .flatMap(([type, shapes]) => shapes.map((shape) => `${type}:${shape}`))
        .sort(),
    );
  });

  it('is taken by the real engine, every time', () => {
    for (const { tap, on, bootstrap } of cases) {
      const event = eventFor(tap, LIVE, bootstrap);
      const { home, away } = bootstrap.sides;
      const read = genericCfgOf(bootstrap.cfg);
      if (event === null || home === null || away === null || read === null)
        throw new Error('the seed is whole, and the pad offers the tap');
      const match = {
        fixtureId: bootstrap.fixtureId,
        cfg: read,
        lineups: { home: lineupOf(home), away: lineupOf(away) },
      };
      const envelopes = ledgerOf([...on, event]).map((e) => envelopeOf(match.fixtureId, e));
      expect(genericRefusalOf(match, envelopes)).toBeNull();
    }
  });
});

describe('tallyBase', () => {
  it('tells two scores apart that read alike', () => {
    expect(tallyBase({ first: 0, second: 0 })).toBe(0);
    expect(tallyBase({ first: 1, second: 11 })).toBe(1_000_011);
    expect(tallyBase({ first: 11, second: 1 })).toBe(11_000_001);
  });
});
