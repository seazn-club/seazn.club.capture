import { carromSaid, endingSaid } from '@/domain/scoring/carromHistory';
import { carromRuleRows } from '@/domain/scoring/carromRules';
import type { CarromDisplay, CarromPadKey } from '@/domain/scoring/carromTypes';
import {
  withCard,
  type PadBar,
  type PadHalf,
  type PadLastTap,
  type PadMatchDetails,
  type PadSide,
  type PadStart,
  type PadStateCard,
  type PadSync,
  type PadText,
  type PadTool,
  type PadView,
} from '@/domain/scoring/padView';
import { padMarks, setBasedTally } from '@/domain/scoring/setBasedPad';
import { scoreText, sideNames } from '@/domain/scoring/setBasedSides';
import { timeResultText } from '@/domain/scoring/timeCalled';

/**
 * Carrom on the pad (S2-9 plan Task 7; design §6): the kit's view of a `CarromDisplay`, and the bar and the two columns the
 * screen draws in its body. The engine, through `foldCarrom`, decides every field; this only words and places them. The
 * columns are the one reading of a side: the kit's halves are made from them, so the two never disagree.
 */

type Text = PadText<CarromPadKey>;

const SYNCED: PadSync = { kind: 'synced' };

/** More's id: the one tool, which opens the umpire's adjustment. */
export const MORE_TOOL = 'more';

export function carromPad(display: CarromDisplay, sync: PadSync = SYNCED): PadView<CarromPadKey> {
  const [first, second] = columnsOf(display, null);
  const result = resultText(display);
  const view: PadView<CarromPadKey> = {
    halves: [halfOf(first), halfOf(second)],
    // Drawn nowhere: each column carries its games won (design §6).
    tally: { ...setBasedTally(TALLY, display.sides, display.gamesWon), shown: '' },
    details: carromDetails(display),
    start: startOf(display),
    strip: [],
    lastTap: lastTapOf(display),
    sync,
    tools: display.phase === 'live' ? [MORE] : [],
    ...(result === null ? {} : { result }),
    card: null,
  };
  return withCard(
    view,
    result === null ? null : { kind: 'resultRecorded', undoLeft: null, title: result },
  );
}

const TALLY = 'scoring.carrom.tallySaid';

const MORE: PadTool<CarromPadKey> = {
  id: MORE_TOOL,
  label: { key: 'scoring.carrom.tool.more' },
  detail: null,
  kind: 'standard',
  enabled: true,
};

/** The match's context and its rules, for the Start screen and the Match details sheet. */
export function carromDetails(display: CarromDisplay): PadMatchDetails<CarromPadKey> {
  return { context: display.context, rules: carromRuleRows(display.cfg) };
}

// ---------------------------------------------------------------------------------------------------------------
// The bar and the columns
// ---------------------------------------------------------------------------------------------------------------

/** One side: its name, the Break mark, and the square that gives it the board. */
export type CarromColumn = {
  readonly side: PadSide;
  readonly label: string;
  /** The first side's edge is lit, the second's dim. */
  readonly bar: PadBar;
  readonly score: string;
  /** The games won, in brackets: "(1)". */
  readonly games: string;
  /** Whose break it is, by the engine: one side at most, and neither once the match is over. */
  readonly breaks: boolean;
  readonly word: Text;
  /** What a screen reader hears of the square: "Won board, Meena Arora, 8 points, 1 game". */
  readonly said: Text;
  readonly enabled: boolean;
};

export type CarromBoard = {
  /** The place in the match over the format; null once the match is over, when the card stands there (ruling 312). */
  readonly bar: { readonly place: Text; readonly format: Text } | null;
  readonly columns: readonly [CarromColumn, CarromColumn];
};

/** The body of carrom's screen. `card` is the one the pad shows now, the runtime's included: no square takes a tap under it. */
export function carromBoard(
  display: CarromDisplay,
  card: PadStateCard<string> | null,
): CarromBoard {
  return {
    bar: isOver(display) ? null : { place: placeText(display), format: formatText(display) },
    columns: columnsOf(display, card),
  };
}

const isOver = ({ phase }: CarromDisplay): boolean => phase === 'decided' || phase === 'ended';

function placeText({ game, board, extraBoard }: CarromDisplay): Text {
  return extraBoard
    ? { key: 'scoring.carrom.bar.extra', vars: { game } }
    : { key: 'scoring.carrom.bar.board', vars: { game, board } };
}

function formatText({ cfg }: CarromDisplay): Text {
  const points = cfg.gameTo;
  return cfg.bestOf === 1
    ? { key: 'scoring.carrom.bar.oneGame', vars: { points } }
    : { key: 'scoring.carrom.bar.bestOf', vars: { games: cfg.bestOf, points } };
}

const columnsOf = (
  display: CarromDisplay,
  card: PadStateCard<string> | null,
): CarromBoard['columns'] => [
  columnOf(display, 'first', card === null),
  columnOf(display, 'second', card === null),
];

function columnOf(display: CarromDisplay, side: PadSide, uncovered: boolean): CarromColumn {
  const team = sideNames(display.sides[side]);
  const score = display.score[side];
  const won = display.gamesWon[side];
  const points: Text = { key: 'scoring.carrom.count.points.other', count: score };
  const games: Text = { key: 'scoring.carrom.count.games.other', count: won };
  return {
    side,
    label: team,
    bar: side === 'first' ? 'lit' : 'dim',
    score: String(score),
    games: `(${won})`,
    breaks: display.breaker === side,
    word: { key: 'scoring.carrom.column.won' },
    said: { key: 'scoring.carrom.column.said', vars: { team, points, games } },
    enabled: uncovered && display.phase === 'live',
  };
}

/** The kit's half: what the reconnect question reads of a side (its name and score), and whether it takes a board. */
const halfOf = ({
  side,
  label,
  bar,
  score,
  word,
  enabled,
}: CarromColumn): PadHalf<CarromPadKey> => ({
  side,
  label,
  value: score,
  periods: null,
  sub: null,
  marks: padMarks<CarromPadKey>(null, null),
  serving: null,
  plate: null,
  action: null,
  bar,
  hint: word,
  tappable: enabled,
});

// ---------------------------------------------------------------------------------------------------------------
// Before the start, the last tap, the result
// ---------------------------------------------------------------------------------------------------------------

/**
 * Before the match starts: who breaks first. A toss that already stands is not asked again, since the engine takes one: Start
 * match is ready at once, and the side that breaks carries its mark (design §5).
 */
function startOf({ phase, sides, toss }: CarromDisplay): PadStart<CarromPadKey> | null {
  if (phase !== 'notStarted') return null;
  const seat = (side: PadSide) => ({
    side,
    label: sideNames(sides[side]),
    plate: toss === side ? ({ key: 'scoring.carrom.break' } as const) : null,
  });
  return {
    ask: { key: 'scoring.carrom.start.ask' },
    needsToss: toss === null,
    sides: [seat('first'), seat('second')],
  };
}

const lastTapOf = ({ lastTap, sides, undoable }: CarromDisplay): PadLastTap<CarromPadKey> | null =>
  lastTap === null ? null : { text: carromSaid(lastTap, sides), undo: undoable };

/**
 * The result in words, or null while the match is on: how the organiser ended it (an abandoned match is "Abandoned", though
 * the points were shared or a winner settled on: ruling 310), what a Time decided, else the winner and the games, theirs
 * first. The winner is always the engine's, never a comparison of games.
 *
 * A drawn match the organiser then settles has no words of its own here, because there is none: the web refuses to settle a
 * draw outside a knockout, and a knockout cannot end drawn.
 */
function resultText(display: CarromDisplay): Text | null {
  const { ending, timed, winner, gamesWon, sides } = display;
  if (!isOver(display)) return null;
  if (timed !== null) return timeResultText(timed, sides);
  if (ending !== null) return endingSaid(ending, sides);
  if (winner === null) {
    return { key: 'scoring.carrom.result.drawn', vars: { score: scoreText(gamesWon) } };
  }
  const loser = winner === 'first' ? 'second' : 'first';
  const score = scoreText({ first: gamesWon[winner], second: gamesWon[loser] });
  return { key: 'scoring.carrom.result.won', vars: { team: sideNames(sides[winner]), score } };
}
