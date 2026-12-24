import { AWARD_REASONS } from '@seazn/engine/core';
import { describe, expect, it } from 'vitest';
import { endingKindOf } from '@/domain/scoring/carromFold';
import { CLUB29_CFG } from '@/services/fakeCarromPad';
import {
  AWAY,
  SINGLES,
  abandon,
  board,
  forfeit,
  start,
  timeCalled,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/carromLedger';
import { displayOf } from '../../../test/carromPadFixtures';

// How a carrom match ends (S2-9 design §6.5; plan Task 5): games drawn under the house rule, the organiser's endings and a
// Time. Every expected value is written out from the design, the plan or the boards added by hand.

/** The first game of the match scored by hand, 29–17 (`carromFold.test.ts`). */
const G1: readonly Spec[] = [
  board('H', 4, 'H'),
  board('A', 6, 'A'),
  board('H', 7),
  board('A', 1, 'A'),
  board('H', 8, 'H'),
];

const DRAWS = withCfg(SINGLES, { gameTo: 25, maxBoards: 2, tieBoard: 'draw' });
const GAMES = {
  d: [board('H', 4), board('A', 4)],
  h: [board('H', 4), board('H', 4)],
  a: [board('A', 4), board('A', 4)],
} as const;
const gamesOf = (letters: string): readonly Spec[] => [
  start(),
  ...[...letters].flatMap((letter) => GAMES[letter as keyof typeof GAMES]),
];
const drawn = (letters: string, ...more: readonly Spec[]) =>
  displayOf([...gamesOf(letters), ...more], DRAWS);

describe('drawn games', () => {
  it('close as drawn', () => {
    expect(drawn('d')).toMatchObject({
      phase: 'live',
      games: [{ first: 4, second: 4 }],
      gamesWon: { first: 0, second: 0 },
      lastTap: { closed: 'gameDrawn' },
    });
  });

  it('leave a drawn match, its last tap the match’s end and not its win', () => {
    expect(drawn('dha')).toMatchObject({
      phase: 'decided',
      winner: null,
      ending: null,
      gamesWon: { first: 1, second: 1 },
      lastTap: { side: 'second', closed: 'matchOver' },
    });
  });

  it('can end a match with one win, on a tap that won no game', () => {
    expect(drawn('hdd')).toMatchObject({
      phase: 'decided',
      winner: 'first',
      gamesWon: { first: 1, second: 0 },
      lastTap: { closed: 'matchOver' },
    });
  });

  it('can end on a game won by the side that lost the match', () => {
    // Best of 5: two to the first, two drawn, the last to the second.
    const five = withCfg(SINGLES, { gameTo: 25, maxBoards: 2, tieBoard: 'draw', bestOf: 5 });
    expect(displayOf(gamesOf('hhdda'), five)).toMatchObject({
      phase: 'decided',
      winner: 'first',
      gamesWon: { first: 2, second: 1 },
      lastTap: { side: 'second', closed: 'matchOver' },
    });
  });

  it('and a last game won wins the match', () => {
    expect(drawn('ddh')).toMatchObject({ winner: 'first', lastTap: { closed: 'match' } });
  });
});

describe('the organiser’s endings', () => {
  it('a walkover before the start: the side at fault, the games credited, no score', () => {
    expect(displayOf([forfeit('H', 'walkover')])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'walkover', side: 'first' },
      winner: 'second',
      gamesWon: { first: 0, second: 2 },
      score: { first: 0, second: 0 },
      games: [],
      lastTap: { kind: 'ending', ending: { kind: 'walkover', side: 'first' } },
    });
  });

  it('retired a game up: the games it won stand beside the credited ones', () => {
    expect(displayOf([start(), ...G1, forfeit('H', 'retired')])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'retired', side: 'first' },
      winner: 'second',
      gamesWon: { first: 1, second: 2 },
      games: [{ first: 29, second: 17 }],
      breaker: null,
    });
  });

  it.each(['disqualified', 'withdrew'] as const)('%s, in the engine’s own word', (kind) => {
    expect(displayOf([start(), ...G1, forfeit('A', kind)])).toMatchObject({
      phase: 'ended',
      ending: { kind, side: 'second' },
      lastTap: { kind: 'ending', ending: { kind, side: 'second' } },
    });
  });

  it('has a word for every reason the engine lists (a new one fails here and is read on purpose)', () => {
    expect([...AWARD_REASONS]).toEqual(['walkover', 'retired', 'disqualified', 'withdrew', 'bye']);
  });

  it('a bye, and a reason this build does not know, are a walkover', () => {
    expect(['bye', 'sabbatical', '', 'toString'].map(endingKindOf)).toEqual([
      'walkover',
      'walkover',
      'walkover',
      'walkover',
    ]);
  });

  it('a double walkover is a walkover with no side', () => {
    const both: Spec = { type: 'core.forfeit', payload: { by: 'both', reason: 'walkover' } };
    expect(displayOf([both])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'walkover', side: null },
      winner: null,
      gamesWon: { first: 0, second: 0 },
      lastTap: { kind: 'ending', ending: { kind: 'walkover', side: null } },
    });
  });

  it.each([
    ['one that shares nothing', SINGLES],
    [
      'one the division shares the points of, a draw to the engine',
      withCfg(SINGLES, { ...CLUB29_CFG, tieBoard: 'draw', abandonPolicy: 'share' }),
    ],
  ])('an abandoned match is abandoned: %s', (_name, bootstrap) => {
    expect(displayOf([start(), board('H', 4), abandon()], bootstrap)).toMatchObject({
      phase: 'ended',
      ending: { kind: 'abandoned', side: null },
      winner: null,
      breaker: null,
      score: { first: 4, second: 0 },
      lastTap: { kind: 'ending', ending: { kind: 'abandoned', side: null } },
    });
  });

  it('an abandoned match the organiser settled stays abandoned, with the winner settled on', () => {
    const settle: Spec = { type: 'core.settle', payload: { winner: AWAY, method: 'lot' } };
    expect(displayOf([start(), board('H', 4), abandon(), settle])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'abandoned', side: null },
      winner: 'second',
      gamesWon: { first: 0, second: 0 },
      score: { first: 4, second: 0 },
    });
  });

  it('an abandon taken back leaves the match live, with no line for it', () => {
    expect(displayOf([start(), board('H', 4), abandon(), voiding(3)])).toMatchObject({
      phase: 'live',
      ending: null,
      breaker: 'second',
      lastTap: null,
    });
  });

  it('a withdrawal over a drawn match is an ending, with the games the engine credits', () => {
    expect(drawn('dha', forfeit('H', 'withdrew'))).toMatchObject({
      phase: 'ended',
      ending: { kind: 'withdrew', side: 'first' },
      winner: 'second',
      gamesWon: { first: 1, second: 2 },
    });
  });

  it('a drawn match the organiser settled has the winner settled on, and the games played', () => {
    const settle: Spec = {
      type: 'core.settle',
      payload: { winner: AWAY, method: 'lot' },
    };
    expect(drawn('dha', settle)).toMatchObject({
      phase: 'decided',
      ending: null,
      winner: 'second',
      gamesWon: { first: 1, second: 1 },
    });
  });
});

describe('time called', () => {
  const timed = withCfg(SINGLES, { ...CLUB29_CFG, timed: true });

  it('decides the match on the points of every game added, though the engine still says live', () => {
    // 29–17, then 0–12.
    expect(displayOf([start(), ...G1, board('A', 7, 'A'), timeCalled()], timed)).toMatchObject({
      phase: 'decided',
      timed: { winner: null, first: 29, second: 29 },
      winner: null,
      ending: null,
      breaker: null,
      lastTap: { kind: 'timeCalled', winner: null, first: 29, second: 29 },
    });
  });

  it('is won by the side with more points, not more games', () => {
    // 29–17, then 0–12 and 0–7.
    const specs = [start(), ...G1, board('A', 7, 'A'), board('A', 7), timeCalled()];
    expect(displayOf(specs, timed)).toMatchObject({
      phase: 'decided',
      timed: { winner: 'second', first: 29, second: 36 },
      winner: 'second',
      gamesWon: { first: 1, second: 0 },
      score: { first: 0, second: 19 },
    });
  });

  it('says no extra board, level or not', () => {
    const two = withCfg(SINGLES, { ...CLUB29_CFG, maxBoards: 2, timed: true });
    expect(displayOf([start(), ...GAMES.d, timeCalled()], two).extraBoard).toBe(false);
  });
});
