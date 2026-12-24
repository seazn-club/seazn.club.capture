import { foldMatch } from '@seazn/engine/core';
import { carrom } from '@seazn/engine/sports/carrom';
import { describe, expect, it } from 'vitest';
import { carromCfgOf } from '@/domain/scoring/carromEngine';
import { undoneTap } from '@/domain/scoring/carromFold';
import type { CarromDone } from '@/domain/scoring/carromTypes';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import { CLUB29_CFG } from '@/services/fakeCarromPad';
import {
  DOUBLES,
  PHONE_LINK,
  SINGLES,
  adjust,
  board,
  eventId,
  judgedLedgerOf,
  ledgerOf,
  queuedOf,
  start,
  toss,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/carromLedger';
import { displayOf, folded, folding } from '../../../test/carromPadFixtures';

// Carrom's fold (S2-9 plan Task 5; design §5 to §7). Every expected value is written out from the design, the plan or a
// match scored by hand, never read back from the fold.

/** The hand-scored Club 29 match, 29–17 and 29–12: each event, the open game's score after it, and who breaks before it. */
const G1: readonly Spec[] = [
  board('H', 4, 'H'),
  board('A', 6, 'A'),
  board('H', 7),
  board('A', 1, 'A'),
  board('H', 8, 'H'),
];
const G2: readonly Spec[] = [
  board('A', 7, 'A'),
  board('H', 9, 'H'),
  board('H', 5, 'H'),
  board('H', 3, 'H'),
];
const DUE = adjust('H', 2, 'due_coins');
const WHOLE: readonly Spec[] = [start(), ...G1, ...G2, DUE];

const LEVEL: readonly Spec[] = [board('H', 4), board('A', 4)];

describe('a match scored by hand', () => {
  it('has each board’s score', () => {
    // The fifth board wins the first game, so the open game is the second's.
    const scores = WHOLE.slice(1).map((_, i) => {
      const { score } = displayOf(WHOLE.slice(0, i + 2));
      return `${score.first}–${score.second}`;
    });
    expect(scores).toEqual([
      '9–0',
      '9–11',
      '16–11',
      '16–17',
      '0–0',
      '0–12',
      '14–12',
      '24–12',
      '27–12',
      '29–12',
    ]);
  });

  it('gives the score of each row in History, the game a board won included', () => {
    const { history } = folded({ ledger: judgedLedgerOf(SINGLES, WHOLE) });
    expect(history.map((group) => group.heading)).toEqual([
      { key: 'scoring.carrom.gameHeading', vars: { game: 2 } },
      { key: 'scoring.carrom.gameHeading', vars: { game: 1 } },
    ]);
    expect(history.map((group) => group.rows.map((row) => row.score))).toEqual([
      ['29–12', '27–12', '24–12', '14–12', '0–12'],
      ['29–17', '16–17', '16–11', '9–11', '9–0', null],
    ]);
  });

  it('is won 2–0', () => {
    expect(displayOf(WHOLE)).toMatchObject({
      phase: 'decided',
      winner: 'first',
      ending: null,
      timed: null,
      gamesWon: { first: 2, second: 0 },
      games: [
        { first: 29, second: 17 },
        { first: 29, second: 12 },
      ],
      score: { first: 29, second: 12 },
      breaker: null,
      extraBoard: false,
    });
  });

  const BREAKS = [
    'first',
    'second',
    'first',
    'second',
    'first',
    'second',
    'first',
    'second',
    'first',
  ];
  const breaksOf = (opening: readonly Spec[]) =>
    BREAKS.map((_, i) => displayOf([...opening, ...[...G1, ...G2].slice(0, i)]).breaker);

  it('has the break before each board, the second game opened by the other side', () => {
    expect(breaksOf([start()])).toEqual(BREAKS);
  });

  it('has every break the other side’s with the toss won by the second', () => {
    expect(breaksOf([toss('A'), start()])).toEqual(
      BREAKS.map((side) => (side === 'first' ? 'second' : 'first')),
    );
  });

  it('has the game and board the engine counts', () => {
    const at = (boards: number) => {
      const { game, board: place } = displayOf([start(), ...[...G1, ...G2].slice(0, boards)]);
      return [game, place];
    };
    expect([at(0), at(4), at(5), at(7)]).toEqual([
      [1, 1],
      [1, 5],
      [2, 1],
      [2, 3],
    ]);
  });
});

describe('the last tap', () => {
  const after = (events: number) => displayOf(WHOLE.slice(0, events)).lastTap;

  it('is the start, then a board and what the queen did', () => {
    expect(after(1)).toEqual({ kind: 'start' });
    expect(after(2)).toEqual({
      kind: 'board',
      side: 'first',
      coins: 4,
      queen: 'scored',
      points: 9,
      closed: 'none',
    });
    expect(after(4)).toMatchObject({ coins: 7, queen: 'none', points: 7 });
  });

  it('is the board that won the first game', () => {
    expect(after(6)).toEqual({
      kind: 'board',
      side: 'first',
      coins: 8,
      queen: 'scored',
      points: 13,
      closed: 'game',
    });
  });

  it('has no points for a queen covered at the cap', () => {
    expect(after(10)).toMatchObject({ coins: 3, queen: 'noPoints', points: 3, closed: 'none' });
  });

  it('has none for the board’s loser, nor for a queen worth 0', () => {
    expect(displayOf([start(), board('H', 4, 'A')]).lastTap).toMatchObject({
      queen: 'noPoints',
      points: 4,
    });
    const worthless = withCfg(SINGLES, { ...CLUB29_CFG, queenPoints: 0 });
    expect(displayOf([start(), board('H', 4, 'H')], worthless).lastTap).toMatchObject({
      queen: 'noPoints',
      points: 4,
    });
  });

  it('is the adjustment that won the match', () => {
    expect(after(11)).toEqual({
      kind: 'adjust',
      side: 'first',
      delta: 2,
      reason: 'due_coins',
      closed: 'match',
    });
  });
});

describe('an extra board', () => {
  const two = withCfg(SINGLES, { ...CLUB29_CFG, maxBoards: 2 });
  const level = [start(), ...LEVEL];

  it('is said once every board is played and the game is level, and not before', () => {
    expect(displayOf(level.slice(0, 2), two).extraBoard).toBe(false);
    expect(displayOf(level, two)).toMatchObject({ extraBoard: true, game: 1, board: 3 });
  });

  it('is still one after a board of nothing', () => {
    expect(displayOf([...level, board('H', 0)], two)).toMatchObject({ extraBoard: true, board: 4 });
  });

  it('is over with a point', () => {
    expect(displayOf([...level, board('H', 1)], two)).toMatchObject({
      extraBoard: false,
      game: 2,
      board: 1,
      games: [{ first: 5, second: 4 }],
      lastTap: { side: 'first', closed: 'game' },
    });
  });

  // Ruling 313 (design §6.2): the break goes on alternating board by board, and each game opens with the other side. Both
  // games here need two extra boards, the first of them scoring nothing.
  const BOARDS: readonly Spec[] = [
    ...LEVEL,
    board('H', 0),
    board('H', 1),
    ...LEVEL,
    board('H', 0),
    board('H', 0),
  ];
  const EXTRA = [false, false, true, true, false, false, true, true];

  it.each([
    [
      'first',
      [toss('H'), start()],
      ['first', 'second', 'first', 'second', 'second', 'first', 'second', 'first'],
    ],
    [
      'second',
      [toss('A'), start()],
      ['second', 'first', 'second', 'first', 'first', 'second', 'first', 'second'],
    ],
  ])('keeps the engine’s break, the %s side breaking first', (_side, opening, breaks) => {
    const before = BOARDS.map((_, i) => displayOf([...opening, ...BOARDS.slice(0, i)], two));
    expect(before.map((one) => one.extraBoard)).toEqual(EXTRA);
    expect(before.map((one) => one.breaker)).toEqual(breaks);
    expect(recordedBreaks([...opening, ...BOARDS])).toEqual(breaks);
  });

  /** Who broke each board, as the engine itself recorded it. */
  function recordedBreaks(specs: readonly Spec[]) {
    const { home, away } = two.sides;
    const cfg = carromCfgOf(two.cfg);
    if (home === null || away === null || cfg === null) throw new Error('the seed is whole');
    const lineups = { home: lineupOf(home), away: lineupOf(away) };
    const envelopes = ledgerOf(specs).map((event) => envelopeOf(two.fixtureId, event));
    return foldMatch(carrom, cfg, lineups, envelopes).games.flatMap((game) =>
      game.boards.map((one) => (one.breaker === 'home' ? 'first' : 'second')),
    );
  }

  it('is over with a deduction, which wins the game for the other side', () => {
    expect(displayOf([...level, adjust('A', -1)], two)).toMatchObject({
      extraBoard: false,
      gamesWon: { first: 1, second: 0 },
      games: [{ first: 4, second: 3 }],
      lastTap: { kind: 'adjust', side: 'second', delta: -1, closed: 'game' },
    });
  });
});

describe('the toss', () => {
  it('is null with none, though the first side breaks', () => {
    expect(displayOf([])).toMatchObject({
      phase: 'notStarted',
      toss: null,
      breaker: null,
      moves: 0,
      lastTap: null,
    });
    expect(displayOf([start()])).toMatchObject({ phase: 'live', toss: null, breaker: 'first' });
  });

  it('is the ledger’s, whichever link wrote it', () => {
    for (const link of [PHONE_LINK, 'link-console', null]) {
      expect(displayOf([{ ...toss('A'), link }])).toMatchObject({
        phase: 'notStarted',
        toss: 'second',
        lastTap: { kind: 'toss', side: 'second' },
      });
    }
  });

  it('is in game 1 of History, with the start', () => {
    const { history } = folded({ ledger: judgedLedgerOf(SINGLES, [toss('A'), start()]) });
    expect(history).toEqual([
      {
        heading: { key: 'scoring.carrom.gameHeading', vars: { game: 1 } },
        rows: [
          expect.objectContaining({ said: { key: 'scoring.carrom.last.start' }, score: null }),
          expect.objectContaining({
            said: { key: 'scoring.carrom.last.toss', vars: { team: 'Ravi Anand' } },
            score: null,
          }),
        ],
      },
    ]);
  });

  it('is null again once taken back, and its Undo has no line', () => {
    expect(displayOf([toss('A'), voiding(1)])).toMatchObject({ toss: null, lastTap: null });
  });
});

describe('Undo', () => {
  it('keeps the words of the board it took back and the score it had left', () => {
    const { display, history } = folded({
      ledger: judgedLedgerOf(SINGLES, [start(), ...G1, voiding(6)]),
      ownEventIds: [eventId(6)],
    });
    expect(display).toMatchObject({
      score: { first: 16, second: 17 },
      gamesWon: { first: 0, second: 0 },
      lastTap: {
        kind: 'undone',
        tap: { kind: 'board', side: 'first', coins: 8, points: 13, closed: 'game' },
      },
    });
    expect(history).toHaveLength(1);
    expect(history[0]?.rows[0]).toMatchObject({ score: '29–17', undone: true, by: 'thisPhone' });
    expect(history[0]?.rows[1]).toMatchObject({ score: '16–17', undone: false, by: 'otherScorer' });
  });

  it('is there only for this phone’s own last event', () => {
    const ledger = judgedLedgerOf(SINGLES, [start(), board('H', 4)]);
    expect(folded({ ledger, ownEventIds: [eventId(2)] }).display.undoable).toBe(true);
    expect(folded({ ledger, ownEventIds: [eventId(1)] }).display.undoable).toBe(false);
  });

  it('names a board or an adjustment, and nothing else', () => {
    const tap = {
      kind: 'adjust',
      side: 'first',
      delta: 1,
      reason: 'foul',
      closed: 'none',
    } as const;
    expect(undoneTap(tap)).toBe(tap);
    const silent: readonly CarromDone[] = [
      { kind: 'start' },
      { kind: 'toss', side: 'first' },
      { kind: 'ending', ending: { kind: 'abandoned', side: null } },
      { kind: 'timeCalled', winner: null, first: 1, second: 1 },
    ];
    expect(silent.map(undoneTap)).toEqual([null, null, null, null]);
  });
});

describe('whether the match moved on (P1)', () => {
  const played = [start(), board('H', 4)];
  const moves = (specs: readonly Spec[], queued: readonly Spec[] = []) =>
    folded({
      ledger: judgedLedgerOf(SINGLES, specs),
      queued: queued.map((spec, i) => queuedOf(`tap-${i}`, spec)),
    }).display.moves;

  it('does not change when this phone’s queued board becomes a ledger event', () => {
    expect(moves(played, [board('A', 2)])).toBe(3);
    expect(moves([...played, { ...board('A', 2), link: PHONE_LINK }])).toBe(3);
  });

  it('is one more after another link’s board, and one more after a void', () => {
    expect(moves([...played, board('A', 2)])).toBe(3);
    expect(moves([...played, board('A', 2), voiding(3)])).toBe(4);
    expect(moves([...played, board('A', 2)], [voiding(3)])).toBe(4);
  });

  // Two Undos of one board, this phone's queued and the console's in the ledger: the second to land is illegal.
  it('can hide a move that `own` shows: another’s event in, this phone’s queued one out', () => {
    const mine = [...played, board('A', 2)];
    const after = (...more: readonly Spec[]) =>
      folded({
        ledger: judgedLedgerOf(SINGLES, [...mine, ...more]),
        queued: [queuedOf('undo', voiding(3))],
        ownEventIds: [eventId(3)],
      }).display;
    expect(after()).toMatchObject({ moves: 4, own: 2 });
    expect(after(voiding(3))).toMatchObject({ moves: 4, own: 1 });
  });

  it('`own` stays as this phone’s queued board becomes a ledger event, and leaves out other links’', () => {
    const ledger = judgedLedgerOf(SINGLES, played);
    const landed = judgedLedgerOf(SINGLES, [...played, board('A', 2)]);
    const queued = [queuedOf('tap', board('A', 2))];
    expect(folded({ ledger, queued }).display.own).toBe(1);
    expect(folded({ ledger: landed, ownEventIds: [eventId(3)] }).display.own).toBe(1);
    expect(folded({ ledger: landed }).display.own).toBe(0);
  });
});

describe('this phone’s queued taps', () => {
  it('an illegal one is skipped and the next kept', () => {
    const { display, legalQueued, history } = folded({
      ledger: judgedLedgerOf(SINGLES, [start()]),
      queued: [queuedOf('bad', adjust('H', -1)), queuedOf('good', board('H', 4))],
    });
    expect(legalQueued).toEqual(['good']);
    expect(display).toMatchObject({ score: { first: 4, second: 0 }, moves: 2, undoable: true });
    expect(history[0]?.rows[0]).toMatchObject({ sending: true, by: 'thisPhone' });
  });

  it('a damaged one alone is skipped too, and the match still folds', () => {
    const refuse = () => {
      throw new TypeError('damaged');
    };
    const payload = new Proxy({}, { get: refuse, ownKeys: refuse });
    const { legalQueued, display } = folded({
      ledger: judgedLedgerOf(SINGLES, [start()]),
      queued: [
        queuedOf('bad', { type: 'carrom.board.summary', payload }),
        queuedOf('good', board('H', 4)),
      ],
    });
    expect(legalQueued).toEqual(['good']);
    expect(display.score).toEqual({ first: 4, second: 0 });
  });

  it('an illegal one leaves Undo nothing to take back', () => {
    const { display } = folded({
      ledger: judgedLedgerOf(SINGLES, [start()]),
      queued: [queuedOf('bad', adjust('H', -1))],
    });
    expect(display.undoable).toBe(false);
  });

  it('an undo of what is already undone is not legal', () => {
    const { legalQueued } = folded({
      ledger: judgedLedgerOf(SINGLES, [start(), board('H', 4), voiding(2)]),
      queued: [queuedOf('again', voiding(2))],
    });
    expect(legalQueued).toEqual([]);
  });
});

describe('the display’s queen notes', () => {
  it('are asked over the whole stream, the queued taps included', () => {
    const { display } = folded({
      ledger: judgedLedgerOf(SINGLES, [start()]),
      queued: [queuedOf('up', adjust('H', 24, 'other'))],
    });
    expect(display.queenNotes('first', 1).rows?.winner).toEqual({ scores: 1, queen: null });
    expect(display.queenNotes('second', 1).rows?.winner).toEqual({ scores: 6, queen: 5 });
  });
});

describe('the sides', () => {
  it('are the players, two in doubles', () => {
    expect(displayOf([], DOUBLES).sides).toEqual({
      first: { players: ['Meena Arora', 'Kavya Iyer'] },
      second: { players: ['Ravi Anand', 'Dev Bose'] },
    });
  });
});

describe('a match that cannot be folded', () => {
  it('has a seat with no entrant', () => {
    const { home } = SINGLES.sides;
    expect(folding({ bootstrap: { ...SINGLES, sides: { home, away: null } } })).toEqual({
      kind: 'unfoldable',
      reason: 'sides',
    });
  });

  it('has a config the engine refuses', () => {
    expect(folding({ bootstrap: withCfg(SINGLES, { bestOf: 2 }) })).toEqual({
      kind: 'unfoldable',
      reason: 'cfg',
    });
  });

  it('has a ledger the engine refuses, by its code', () => {
    expect(folding({ ledger: ledgerOf([board('H', 4)]) })).toEqual({
      kind: 'unfoldable',
      reason: 'ledger',
      detail: 'engine:WRONG_PHASE',
    });
  });

  it('has damaged data, by the error’s name and not its words, a queued tap on top or not', () => {
    const refuse = () => {
      throw new TypeError('damaged');
    };
    const ledger = ledgerOf([start(), board('H', 4)]).map((event) => ({
      ...event,
      payload: new Proxy({}, { get: refuse, ownKeys: refuse }),
    }));
    const unfoldable = { kind: 'unfoldable', reason: 'ledger', detail: 'damaged:TypeError' };
    expect(folding({ ledger })).toEqual(unfoldable);
    expect(folding({ ledger, queued: [queuedOf('tap', board('H', 4))] })).toEqual(unfoldable);
  });
});
