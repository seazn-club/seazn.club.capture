import { foldMatch, type EventEnvelope } from '@seazn/engine/core';
import {
  carrom,
  type CarromBoardRecord,
  type CarromBoardSummary,
  type CarromState,
} from '@seazn/engine/sports/carrom';
import type { CarromEngineMatch } from '@/domain/scoring/carromEngine';
import type { CarromQueenNotes, CarromQueenRow } from '@/domain/scoring/carromTypes';
import type { PadSide } from '@/domain/scoring/padView';

/**
 * What a board would score in each of the queen sheet's rows (S2-9 design §7.2): the would-be event put on the end of the
 * stream and folded by the engine, as the point calls do, never a rule of ours. So the cap, the house rule, a queen worth
 * nothing and two points a coin all read right with no case here. Nothing is recorded.
 */

type Input = {
  readonly engine: CarromEngineMatch;
  readonly entrants: Readonly<Record<PadSide, string>>;
  /** The stream the pad is drawn from, this phone's unsent taps included, and the state it folds to. */
  readonly envelopes: readonly EventEnvelope[];
  readonly state: CarromState;
  readonly winner: PadSide;
  readonly coins: number;
};

/** The three rows' notes; when the engine throws, no rows and the error's name, never a throw. */
export function carromQueenNotes(input: Input): CarromQueenNotes {
  const { entrants, winner } = input;
  const opponent: PadSide = winner === 'first' ? 'second' : 'first';
  try {
    const nobody = boardAfter(input, 'nobody', {});
    const noteOf = (board: CarromBoardRecord) => {
      const queen = board.points - nobody.points;
      return { scores: board.points, queen: board.queenScored && queen > 0 ? queen : null };
    };
    return {
      rows: {
        winner: noteOf(boardAfter(input, 'winner', { queenTo: entrants[winner] })),
        opponent: noteOf(boardAfter(input, 'opponent', { queenTo: entrants[opponent] })),
        nobody: noteOf(nobody),
      },
      fault: null,
    };
  } catch (error) {
    return { rows: null, fault: errorName(error) };
  }
}

/**
 * The board as the engine would record it. It is read from the game open before it, since a board that wins its game opens
 * the next.
 */
function boardAfter(
  { engine, entrants, envelopes, state, winner, coins }: Input,
  row: CarromQueenRow,
  queen: Pick<CarromBoardSummary, 'queenTo'>,
): CarromBoardRecord {
  const last = envelopes[envelopes.length - 1];
  const payload: CarromBoardSummary = {
    winner: entrants[winner],
    opponentCoinsLeft: coins,
    ...queen,
  };
  const next: EventEnvelope = {
    id: `queen-preview:${row}`,
    fixtureId: engine.fixtureId,
    seq: (last?.seq ?? 0) + 1,
    type: 'carrom.board.summary',
    payload,
    recordedAt: last?.recordedAt ?? new Date(0).toISOString(),
    recordedBy: null,
  };
  const after = foldMatch(carrom, engine.cfg, engine.lineups, [...envelopes, next], {
    strictFromSeq: next.seq,
  });
  const board = after.games[openGameIndex(state)]?.boards.at(-1);
  if (board === undefined) throw new RangeError('the open game took no board');
  return board;
}

/** Where the open game stands in the engine's list, or the last one's once the match is over; 0 before the start. */
export const openGameIndex = (state: Pick<CarromState, 'games'>): number =>
  Math.max(0, state.games.length - 1);

/** The name of a thrown value, never its message (which can quote the server's bytes). */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error;
