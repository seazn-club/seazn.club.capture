import type { CarromCfg } from '@/domain/scoring/carromEngine';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { PadSide } from '@/domain/scoring/padView';
import type { SetBasedSide } from '@/domain/scoring/setBasedSides';
import type { TimeCalledDone, TimeCalledKey, TimedEnd } from '@/domain/scoring/timeCalled';

/**
 * Carrom's types (S2-9 plan Task 4; design §5 to §7), tennis's `tennisTypes.ts` in a file of its own so the fold, the events
 * and the pad can name them. The engine decides every field of the display: the pad only draws them. The first side is
 * `home`, the second `away`.
 */

/**
 * One tap the scorer can make (ruling 302). `board.coins` is what the winner's opponent had left, and `board.queen` the side
 * that covered the queen, null for nobody. `adjust.delta` is negative to deduct; `reason` is the engine's word for it.
 */
export type CarromTap =
  | { readonly kind: 'start' }
  | { readonly kind: 'toss'; readonly side: PadSide }
  | {
      readonly kind: 'board';
      readonly winner: PadSide;
      readonly coins: number;
      readonly queen: PadSide | null;
    }
  | {
      readonly kind: 'adjust';
      readonly side: PadSide;
      readonly delta: number;
      readonly reason: string;
    };

/**
 * What a tap closed. `match` is a game whose winner is the match's; any other tap that ended the match is `matchOver`, since
 * a game won last can leave a drawn match (plan ruling P2).
 */
export type CarromClosed = 'none' | 'game' | 'gameDrawn' | 'match' | 'matchOver';

/** How the organiser ended the match; `side` is the side at fault, null when neither is (plan ruling P4). */
export type CarromEnding = {
  readonly kind: 'walkover' | 'retired' | 'disqualified' | 'withdrew' | 'abandoned';
  readonly side: PadSide | null;
};

/** What a tap did when it was recorded: never an Undo. The ending and the called time are the organiser's. */
export type CarromDone =
  | { readonly kind: 'start' }
  | { readonly kind: 'toss'; readonly side: PadSide }
  | {
      readonly kind: 'board';
      readonly side: PadSide;
      readonly coins: number;
      /** `noPoints`: covered, and she added nothing (at the cap, for the board's loser, or worth 0: plan ruling P3). */
      readonly queen: 'none' | 'scored' | 'noPoints';
      readonly points: number;
      readonly closed: CarromClosed;
    }
  | {
      readonly kind: 'adjust';
      readonly side: PadSide;
      readonly delta: number;
      readonly reason: string;
      readonly closed: CarromClosed;
    }
  | { readonly kind: 'ending'; readonly ending: CarromEnding }
  | TimeCalledDone;

/** A tap Undo took back, as the last-tap line names it: never the start, whose Undo returns to the Start screen with its toss. */
export type CarromUndoneTap = Extract<CarromDone, { readonly kind: 'board' | 'adjust' }>;

export type CarromLastTap = CarromDone | { readonly kind: 'undone'; readonly tap: CarromUndoneTap };

/** The queen sheet's rows, in order: the board's winner, its opponent, nobody. */
export type CarromQueenRow = 'winner' | 'opponent' | 'nobody';

/**
 * What the board would score in each row, as the engine says it (design §7.2). `rows` is null when the engine threw, and
 * `fault` its error's name. `queen` is what she adds, null when nothing.
 */
export type CarromQueenNotes = {
  readonly rows: Readonly<
    Record<CarromQueenRow, { readonly scores: number; readonly queen: number | null }>
  > | null;
  readonly fault: string | null;
};

export type CarromDisplay = {
  readonly sides: Readonly<Record<PadSide, SetBasedSide>>;
  readonly context: MatchContext;
  readonly cfg: CarromCfg;
  /** `ended` is the organiser's ending; `decided` with no `winner` is a draw. */
  readonly phase: 'notStarted' | 'live' | 'decided' | 'ended';
  /** The Time that ended the match, if one did (`timeCalled`). */
  readonly timed: TimedEnd | null;
  readonly winner: PadSide | null;
  readonly ending: CarromEnding | null;
  readonly game: number;
  readonly board: number;
  /** Every board of the open game is played and it is level (design §6.1). */
  readonly extraBoard: boolean;
  /** Whose break it is, by the engine; null unless live. */
  readonly breaker: PadSide | null;
  /** Who won the standing toss, null while there is none. */
  readonly toss: PadSide | null;
  /** The open game's score, or the last one's once the match is over. */
  readonly score: Readonly<Record<PadSide, number>>;
  readonly gamesWon: Readonly<Record<PadSide, number>>;
  /** The closed games, first to last. */
  readonly games: readonly { readonly first: number; readonly second: number }[];
  /** The events in the stream the pad is drawn from, every link's and this phone's queued taps; what is not `own` is others'. */
  readonly moves: number;
  /**
   * How many of `moves` are this phone's, sent or queued. The match moved on when `moves - own` changes or `own` falls (ruling
   * 306, plan ruling P1). Accepting a queued tap changes neither. `own` falls when one is refused or no longer legal, and rises
   * when a tap whose answer was lost and the Undo waiting on it, both left out of the stream until then, come in.
   */
  readonly own: number;
  readonly queenNotes: (winner: PadSide, coins: number) => CarromQueenNotes;
  readonly lastTap: CarromLastTap | null;
  readonly undoable: boolean;
};

/** The dictionary keys carrom's words name; a counted one by its `.other` form (`PadCounted`). */
export type CarromPadKey =
  | TimeCalledKey
  | 'scoring.carrom.start.ask'
  | 'scoring.carrom.break'
  | 'scoring.carrom.gameHeading'
  | 'scoring.carrom.bar.board'
  | 'scoring.carrom.bar.extra'
  | 'scoring.carrom.bar.bestOf'
  | 'scoring.carrom.bar.oneGame'
  | 'scoring.carrom.column.won'
  | 'scoring.carrom.column.said'
  | 'scoring.carrom.count.coins.other'
  | 'scoring.carrom.count.points.other'
  | 'scoring.carrom.count.games.other'
  | 'scoring.carrom.tallySaid'
  | 'scoring.carrom.tool.more'
  | 'scoring.carrom.sheet.more'
  | 'scoring.carrom.sheet.boardTo'
  | 'scoring.carrom.sheet.coinsLeft'
  | 'scoring.carrom.sheet.whoQueen'
  | 'scoring.carrom.sheet.nobody'
  | 'scoring.carrom.sheet.boardCoins.other'
  | 'scoring.carrom.sheet.scores'
  | 'scoring.carrom.sheet.queenScores'
  | 'scoring.carrom.sheet.add'
  | 'scoring.carrom.sheet.deduct'
  | 'scoring.carrom.sheet.nothingOff'
  | 'scoring.carrom.sheet.howMany'
  | 'scoring.carrom.sheet.why'
  | 'scoring.carrom.sheet.adding.other'
  | 'scoring.carrom.sheet.deducting.other'
  | 'scoring.carrom.reason.due_coins'
  | 'scoring.carrom.reason.foul'
  | 'scoring.carrom.reason.other'
  | 'scoring.carrom.last.reason.due_coins'
  | 'scoring.carrom.last.reason.foul'
  | 'scoring.carrom.last.reason.other'
  | 'scoring.carrom.last.start'
  | 'scoring.carrom.last.toss'
  | 'scoring.carrom.last.board'
  | 'scoring.carrom.last.boardQueen'
  | 'scoring.carrom.last.boardQueenNone'
  | 'scoring.carrom.last.adjust'
  | 'scoring.carrom.last.closed.game'
  | 'scoring.carrom.last.closed.gameDrawn'
  | 'scoring.carrom.last.closed.match'
  | 'scoring.carrom.last.closed.matchOver'
  | 'scoring.carrom.last.undone.board'
  | 'scoring.carrom.last.undone.adjust'
  | 'scoring.carrom.result.won'
  | 'scoring.carrom.result.drawn'
  | 'scoring.carrom.ending.walkover'
  | 'scoring.carrom.ending.retired'
  | 'scoring.carrom.ending.disqualified'
  | 'scoring.carrom.ending.withdrew'
  | 'scoring.carrom.ending.abandoned'
  | 'scoring.carrom.ending.by'
  | 'scoring.carrom.rules.match'
  | 'scoring.carrom.rules.bestOf'
  | 'scoring.carrom.rules.oneGame'
  | 'scoring.carrom.rules.game'
  | 'scoring.carrom.rules.firstTo'
  | 'scoring.carrom.rules.queen'
  | 'scoring.carrom.rules.queenUntil.other'
  | 'scoring.carrom.rules.noPoints'
  | 'scoring.carrom.rules.boards'
  | 'scoring.carrom.rules.atMost'
  | 'scoring.carrom.rules.coins'
  | 'scoring.carrom.rules.each'
  | 'scoring.carrom.rules.house'
  | 'scoring.carrom.rules.follows'
  | 'scoring.carrom.rules.level'
  | 'scoring.carrom.rules.levelDrawn';

/** Carrom's row of types, for the generic screen and hooks. */
export type CarromTypes = {
  readonly tap: CarromTap;
  readonly display: CarromDisplay;
  readonly padKey: CarromPadKey;
  readonly undone: CarromUndoneTap;
};
