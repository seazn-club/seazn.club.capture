import { foldMatch } from '@seazn/engine/core';
import { carromPadRules } from '@seazn/engine/pad';
import { carrom } from '@seazn/engine/sports/carrom';
import { describe, expect, it } from 'vitest';
import {
  carromCfgOf,
  carromRefusalOf,
  type CarromEngineMatch,
} from '@/domain/scoring/carromEngine';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap } from '@/domain/scoring/wire';
import { CLUB29_CFG, ICF_CFG } from '@/services/fakeCarromPad';
import {
  DOUBLES,
  SINGLES,
  abandon,
  adjust,
  board,
  forfeit,
  judgedLedgerOf,
  ledgerOf,
  start,
  timeCalled,
  toss,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/carromLedger';

// The engine facts carrom's pad stands on (S2-9 plan Task 3): an engine bump that moves one fails here. Every number is
// written out from the design (§6, §7) and the two formats' rules, never read back from the fold. Club 29 unless said.

const matchOf = (bootstrap: Bootstrap): CarromEngineMatch => {
  const { home, away } = bootstrap.sides;
  const cfg = carromCfgOf(bootstrap.cfg);
  if (home === null || away === null || cfg === null) throw new Error('the seed is a whole match');
  return {
    fixtureId: bootstrap.fixtureId,
    cfg,
    lineups: { home: lineupOf(home), away: lineupOf(away) },
  };
};

/** The engine's state after a ledger it took. */
const stateOf = (bootstrap: Bootstrap, specs: readonly Spec[]) => {
  const match = matchOf(bootstrap);
  const events = judgedLedgerOf(bootstrap, specs).map((e) => envelopeOf(match.fixtureId, e));
  return foldMatch(carrom, match.cfg, match.lineups, events);
};

/** The engine's word on the last of `specs`; what stands before it is judged too, so only the last can be refused. */
const wordOn = (specs: readonly Spec[], bootstrap: Bootstrap = SINGLES): string | null => {
  judgedLedgerOf(bootstrap, specs.slice(0, -1));
  const match = matchOf(bootstrap);
  return carromRefusalOf(
    match,
    ledgerOf(specs).map((e) => envelopeOf(match.fixtureId, e)),
  );
};

const OPEN = [toss('H'), start()];

describe('carromCfgOf', () => {
  it('fills an empty config with the ICF’s numbers', () => {
    expect(carromCfgOf(ICF_CFG)).toMatchObject({
      gameTo: 25,
      maxBoards: 8,
      bestOf: 3,
      queenPoints: 3,
      queenCapAt: 22,
    });
  });

  it('keeps Club 29’s, and fills the rest', () => {
    expect(carromCfgOf(CLUB29_CFG)).toMatchObject({
      gameTo: 29,
      maxBoards: 8,
      bestOf: 3,
      queenPoints: 5,
      queenCapAt: 24,
    });
  });

  it('has Club 29’s numbers as the engine ships them', () => {
    expect(CLUB29_CFG).toEqual(carrom.variants['club-29']);
  });

  it.each([
    ['an even number of games', { bestOf: 2 }],
    ['nothing', null],
    ['a word for a number', { gameTo: 'x' }],
  ])('answers null, never a throw, for %s', (_name, raw) => {
    expect(carromCfgOf(raw)).toBeNull();
  });
});

describe('the engine’s pad rules', () => {
  it('has nine coins at most and three reasons', () => {
    expect(carromPadRules.opponentCoinsMax).toBe(9);
    expect(carromPadRules.adjustReasons).toEqual(['due_coins', 'foul', 'other']);
  });
});

describe('carromRefusalOf', () => {
  it('has no word on an empty stream', () => {
    expect(carromRefusalOf(matchOf(SINGLES), [])).toBeNull();
  });

  it.each([
    ['a toss after the start', [start(), toss('H')], 'WRONG_PHASE'],
    ['a second toss', [toss('H'), toss('A')], 'INVALID_EVENT'],
    ['a board before the start', [toss('H'), board('H', 4)], 'WRONG_PHASE'],
    ['a deduction at 0', [...OPEN, adjust('H', -1)], 'INVALID_EVENT'],
    ['an added 30, one past the game', [...OPEN, adjust('H', 30)], 'ADJUST_OUT_OF_RANGE'],
  ])('refuses %s', (_name, specs, word) => {
    expect(wordOn(specs)).toBe(word);
  });

  it.each([
    ['an added 29, the whole game', [...OPEN, adjust('H', 29)]],
    ['a board with 0 coins and no queen', [...OPEN, board('H', 0)]],
  ])('takes %s', (_name, specs) => {
    expect(wordOn(specs)).toBeNull();
  });
});

describe('what the queen is worth', () => {
  const lastBoard = (bootstrap: Bootstrap, spec: Spec) =>
    stateOf(bootstrap, [...OPEN, spec]).games[0]?.boards[0];

  it('to the board’s winner, 4 coins and her 5 score 9', () => {
    expect(lastBoard(SINGLES, board('H', 4, 'H'))).toMatchObject({ points: 9, queenScored: true });
  });

  it.each([
    [23, { points: 6, queenScored: true }],
    [24, { points: 1, queenScored: false }],
    [28, { points: 1, queenScored: false }],
  ])('to a winner already at %i, against the cap of 24', (at, scored) => {
    const specs = [...OPEN, adjust('H', at, 'other'), board('H', 1, 'H')];
    expect(stateOf(SINGLES, specs).games[0]?.boards[0]).toMatchObject(scored);
  });

  it('to the opponent, the coins alone score', () => {
    expect(lastBoard(SINGLES, board('H', 4, 'A'))).toMatchObject({ points: 4, queenScored: false });
  });

  it('to the opponent under the house rule, the winner has her', () => {
    const house = withCfg(SINGLES, { ...CLUB29_CFG, queenFollowsBoard: true });
    expect(lastBoard(house, board('H', 4, 'A'))).toMatchObject({ points: 9, queenScored: true });
  });
});

// The ledger the later tasks build on: each builder makes an event the engine takes, and means what it says.
describe('the ledger builders', () => {
  it('gives the first break to the side the toss names, singles and doubles', () => {
    expect(stateOf(SINGLES, [toss('A'), start(), board('H', 1)]).games[0]?.boards[0]?.breaker).toBe(
      'away',
    );
    // Tossed to the second side: the first breaks with no toss at all, so a toss to it would prove nothing.
    expect(stateOf(DOUBLES, [toss('A'), start()]).firstBreak).toBe('away');
  });

  it('ends a match against the side at fault, and by an abandon', () => {
    expect(
      stateOf(SINGLES, [...OPEN, board('A', 4), forfeit('A', 'retired')]).outcome,
    ).toMatchObject({
      kind: 'award',
      winner: 'ent-home',
      loser: 'ent-away',
    });
    expect(stateOf(SINGLES, [...OPEN, abandon()]).phase).toBe('abandoned');
  });

  it('calls time on a timed match only', () => {
    const played = [...OPEN, board('H', 4), timeCalled()];
    expect(wordOn(played, withCfg(SINGLES, { ...CLUB29_CFG, timed: true }))).toBeNull();
    expect(() => judgedLedgerOf(SINGLES, played)).toThrow(/refused core.time_called at seq 4/);
  });

  it('takes an event back', () => {
    const state = stateOf(SINGLES, [...OPEN, board('H', 4), voiding(3)]);
    expect(state.games).toEqual([{ boards: [], score: { home: 0, away: 0 }, winner: null }]);
  });
});
