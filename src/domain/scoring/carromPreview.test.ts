import { foldMatch, type EventEnvelope } from '@seazn/engine/core';
import { carrom } from '@seazn/engine/sports/carrom';
import { describe, expect, it } from 'vitest';
import { carromCfgOf, type CarromEngineMatch } from '@/domain/scoring/carromEngine';
import { carromQueenNotes } from '@/domain/scoring/carromPreview';
import type { CarromQueenRow } from '@/domain/scoring/carromTypes';
import type { PadSide } from '@/domain/scoring/padView';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import type { Bootstrap } from '@/domain/scoring/wire';
import { CLUB29_CFG } from '@/services/fakeCarromPad';
import {
  AWAY,
  HOME,
  SINGLES,
  adjust,
  board,
  judgedLedgerOf,
  start,
  withCfg,
  type Seat,
  type Spec,
} from '../../../test/carromLedger';

// The queen preview (S2-9 design §7.2): what a board would score in each of the queen sheet's rows. Every number is written
// out from the design and the two formats' rules, and is asserted twice: in the note, and in the score once the board is
// really on the ledger, so the note can never promise what the board does not do.

function matchOf(bootstrap: Bootstrap): CarromEngineMatch {
  const { home, away } = bootstrap.sides;
  const cfg = carromCfgOf(bootstrap.cfg);
  if (home === null || away === null || cfg === null) throw new Error('the seed is a whole match');
  return {
    fixtureId: bootstrap.fixtureId,
    cfg,
    lineups: { home: lineupOf(home), away: lineupOf(away) },
  };
}

const envelopesOf = (specs: readonly Spec[], bootstrap: Bootstrap): readonly EventEnvelope[] =>
  judgedLedgerOf(bootstrap, specs).map((event) => envelopeOf(bootstrap.fixtureId, event));

const stateOf = (specs: readonly Spec[], bootstrap: Bootstrap) => {
  const { cfg, lineups } = matchOf(bootstrap);
  return foldMatch(carrom, cfg, lineups, envelopesOf(specs, bootstrap));
};

const notesOn = (
  specs: readonly Spec[],
  winner: PadSide,
  coins: number,
  bootstrap: Bootstrap = SINGLES,
) =>
  carromQueenNotes({
    engine: matchOf(bootstrap),
    entrants: { first: HOME, second: AWAY },
    envelopes: envelopesOf(specs, bootstrap),
    state: stateOf(specs, bootstrap),
    winner,
    coins,
  });

/** What the first game's score of `seat` really gains when the board is recorded. */
function gained(specs: readonly Spec[], seat: Seat, next: Spec, bootstrap: Bootstrap): number {
  const side = seat === 'H' ? 'home' : 'away';
  const score = (of: readonly Spec[]) => stateOf(of, bootstrap).games[0]?.score[side] ?? NaN;
  return score([...specs, next]) - score(specs);
}

/** H wins with `coins` of A's left: the three rows' numbers, `[scores, queen]`, the note's and the real board's alike. */
type Row = readonly [scores: number, queen: number | null];
type Case = {
  readonly name: string;
  readonly at?: number;
  readonly coins: number;
  readonly cfg?: object;
  readonly rows: Readonly<Record<CarromQueenRow, Row>>;
};

const CASES: readonly Case[] = [
  {
    name: 'at 0, 4 coins: she is worth 5 to the winner alone',
    coins: 4,
    rows: { winner: [9, 5], opponent: [4, null], nobody: [4, null] },
  },
  {
    name: 'at 23, still under the cap, though the board closes the game',
    at: 23,
    coins: 1,
    rows: { winner: [6, 5], opponent: [1, null], nobody: [1, null] },
  },
  {
    name: 'at 24, the cap: she adds nothing',
    at: 24,
    coins: 1,
    rows: { winner: [1, null], opponent: [1, null], nobody: [1, null] },
  },
  {
    name: 'the house rule: hers go to the winner whoever covered her',
    coins: 4,
    cfg: { queenFollowsBoard: true },
    rows: { winner: [9, 5], opponent: [9, 5], nobody: [4, null] },
  },
  {
    name: 'a queen worth 0',
    coins: 4,
    cfg: { queenPoints: 0 },
    rows: { winner: [4, null], opponent: [4, null], nobody: [4, null] },
  },
  {
    name: 'two points a coin',
    coins: 4,
    cfg: { pointsPerCoin: 2 },
    rows: { winner: [13, 5], opponent: [8, null], nobody: [8, null] },
  },
  {
    name: 'no coins left at all',
    coins: 0,
    rows: { winner: [5, 5], opponent: [0, null], nobody: [0, null] },
  },
];

describe('carromQueenNotes', () => {
  it.each(CASES)('$name', ({ at, coins, cfg, rows }) => {
    const bootstrap = withCfg(SINGLES, { ...CLUB29_CFG, ...cfg });
    const specs = [start(), ...(at === undefined ? [] : [adjust('H', at, 'other')])];
    expect(notesOn(specs, 'first', coins, bootstrap)).toEqual({
      rows: {
        winner: { scores: rows.winner[0], queen: rows.winner[1] },
        opponent: { scores: rows.opponent[0], queen: rows.opponent[1] },
        nobody: { scores: rows.nobody[0], queen: rows.nobody[1] },
      },
      fault: null,
    });
    expect(gained(specs, 'H', board('H', coins, 'H'), bootstrap)).toBe(rows.winner[0]);
    expect(gained(specs, 'H', board('H', coins, 'A'), bootstrap)).toBe(rows.opponent[0]);
    expect(gained(specs, 'H', board('H', coins), bootstrap)).toBe(rows.nobody[0]);
  });

  it('reads the second side’s own score, not the first’s, against the cap', () => {
    const specs = [start(), adjust('H', 24, 'other')];
    expect(notesOn(specs, 'second', 4).rows).toEqual({
      winner: { scores: 9, queen: 5 },
      opponent: { scores: 4, queen: null },
      nobody: { scores: 4, queen: null },
    });
  });

  it('reads the open game in the second game too', () => {
    const specs = [start(), adjust('H', 29, 'other'), board('A', 2)];
    expect(notesOn(specs, 'second', 3).rows?.winner).toEqual({ scores: 8, queen: 5 });
  });

  it('records nothing: a second ask over the same stream says the same', () => {
    const envelopes = envelopesOf([start()], SINGLES);
    const input = {
      engine: matchOf(SINGLES),
      entrants: { first: HOME, second: AWAY },
      envelopes,
      state: stateOf([start()], SINGLES),
      winner: 'first',
      coins: 4,
    } as const;
    expect(carromQueenNotes(input)).toEqual(carromQueenNotes(input));
    expect(envelopes).toHaveLength(1);
  });

  it('gives no rows and the error’s name when the engine throws, never a throw', () => {
    const engine = {
      ...matchOf(SINGLES),
      lineups: null as unknown as CarromEngineMatch['lineups'],
    };
    const notes = carromQueenNotes({
      engine,
      entrants: { first: HOME, second: AWAY },
      envelopes: envelopesOf([start()], SINGLES),
      state: stateOf([start()], SINGLES),
      winner: 'first',
      coins: 4,
    });
    expect(notes).toEqual({ rows: null, fault: 'TypeError' });
  });

  it('gives the engine’s refusal the same way: a board before the start', () => {
    expect(notesOn([], 'first', 4)).toEqual({ rows: null, fault: 'EngineError' });
  });

  it('gives no rows for a state that is not the stream’s: its open game took no board', () => {
    const notes = carromQueenNotes({
      engine: matchOf(SINGLES),
      entrants: { first: HOME, second: AWAY },
      envelopes: envelopesOf([start()], SINGLES),
      state: stateOf([start(), adjust('H', 29, 'other')], SINGLES),
      winner: 'first',
      coins: 4,
    });
    expect(notes).toEqual({ rows: null, fault: 'RangeError' });
  });
});
