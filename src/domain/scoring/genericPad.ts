import { oncePerDisplay } from '@/domain/scoring/genericAsked';
import { endingSaid, genericSaid } from '@/domain/scoring/genericHistory';
import { genericRuleRows } from '@/domain/scoring/genericRules';
import type { GenericDisplay, GenericPadKey, GenericWinner } from '@/domain/scoring/genericTypes';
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
import { ZERO } from '@/domain/scoring/setBasedBoard';
import { padMarks, setBasedTally } from '@/domain/scoring/setBasedPad';
import { scoreText, sideNames } from '@/domain/scoring/setBasedSides';
import { timeResultText } from '@/domain/scoring/timeCalled';

/**
 * The two pads of a generic match as data (S2-10 plan Task 7; design §6): the kit's view of a `GenericDisplay`, and the
 * board the screen draws in its body, two columns of keys where the match is scored and two or three choices where it is
 * only won or lost. The engine, through `foldGeneric`, decides every field and whether a tap stands. The pad's own rules
 * only switch a tool off (rulings 327 and 329).
 */

type Text = PadText<GenericPadKey>;

const SYNCED: PadSync = { kind: 'synced' };

/** End match, the one held tool, and More. */
export const END_TOOL = 'end';
export const MORE_TOOL = 'more';

/** What the keys under the square add (ruling 316); the square itself adds 1. */
export const SCORE_KEYS = [2, 3, 5] as const;
const SQUARE_POINTS = 1;

const SIDES: readonly PadSide[] = ['first', 'second'];

export function genericPad(
  display: GenericDisplay,
  sync: PadSync = SYNCED,
): PadView<GenericPadKey> {
  const result = resultText(display);
  const view: PadView<GenericPadKey> = {
    halves: [halfOf(display, 'first'), halfOf(display, 'second')],
    // Drawn nowhere: each column carries its score, and the card the result. A screen reader hears it.
    tally: { shown: '', said: tallySaid(display, result) },
    details: genericDetails(display),
    start: startOf(display),
    strip: [],
    lastTap: lastTapOf(display),
    sync,
    tools: toolsOf(display),
    ...(result === null ? {} : { result }),
    card: null,
  };
  return withCard(
    view,
    result === null ? null : { kind: 'resultRecorded', undoLeft: null, title: result },
  );
}

/**
 * What the header says: the score, or in a match only won or lost its result, since a 0–0 there is no score. The header
 * stands over the Start screen too, so a tally another scorer wrote before the start waits for it (plan ruling P16).
 */
function tallySaid(display: GenericDisplay, result: Text | null): Text {
  if (!isScored(display)) return result ?? { key: 'scoring.generic.tallyNone' };
  const score = notStarted(display) ? ZERO : display.score;
  return setBasedTally<GenericPadKey>('scoring.generic.tallySaid', display.sides, score).said;
}

/** The match's context and its rules, for the Start screen and the Match details sheet. */
export function genericDetails(display: GenericDisplay): PadMatchDetails<GenericPadKey> {
  return { context: display.context, rules: genericRuleRows(display.cfg) };
}

const notStarted = ({ phase }: GenericDisplay): boolean => phase === 'notStarted';
/** Won, drawn or ended by the organiser: either way the match is over. */
export const isOver = ({ phase }: GenericDisplay): boolean =>
  phase === 'decided' || phase === 'ended';
const isScored = ({ cfg }: GenericDisplay): boolean => cfg.resultMode === 'score';

// ---------------------------------------------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------------------------------------------

/** One key: what it adds, its word ("+3"), and what a screen reader hears ("Add 3, Northgate Raiders, 24"). */
export type GenericKey = {
  readonly points: number;
  readonly word: Text;
  readonly said: Text;
};

/** One side of the score pad: its name, its score on the square that adds 1, and the keys under it. */
export type GenericColumn = {
  readonly side: PadSide;
  readonly label: string;
  /** The first side's edge is lit, the second's dim. */
  readonly bar: PadBar;
  readonly score: string;
  readonly square: GenericKey;
  readonly keys: readonly GenericKey[];
  readonly enabled: boolean;
};

/** One answer to Who won?. `note` is why it is off, when a tally on the ledger contradicts it (plan ruling P11). */
export type GenericChoice = {
  readonly id: GenericWinner;
  readonly word: Text;
  readonly enabled: boolean;
  readonly note: Text | null;
};

export type GenericBoard = {
  /** What the pad asks, over the match's rules; null once the match is over, when the card stands there (ruling 335). */
  readonly bar: { readonly title: Text; readonly line: Text } | null;
} & (
  | { readonly mode: 'score'; readonly columns: readonly [GenericColumn, GenericColumn] }
  | { readonly mode: 'winLoss'; readonly choices: readonly GenericChoice[] }
);

/** The body of generic's screens. `card` is the one the pad shows now, the runtime's included: nothing takes a tap under it. */
export function genericBoard(
  display: GenericDisplay,
  card: PadStateCard<string> | null,
): GenericBoard {
  const bar = isOver(display) ? null : barOf(display);
  const open = card === null && display.phase === 'live';
  if (!isScored(display)) return { bar, mode: 'winLoss', choices: choicesOf(display, open) };
  const columns = [columnOf(display, 'first', open), columnOf(display, 'second', open)] as const;
  return { bar, mode: 'score', columns };
}

function barOf(display: GenericDisplay): NonNullable<GenericBoard['bar']> {
  const scored = isScored(display);
  const mode: Text = {
    key: scored ? 'scoring.generic.mode.score' : 'scoring.generic.mode.winLoss',
  };
  const draws: Text = {
    key: display.cfg.allowDraws ? 'scoring.generic.draws.allowed' : 'scoring.generic.draws.none',
  };
  return {
    title: { key: scored ? 'scoring.generic.bar.inPlay' : 'scoring.generic.bar.whoWon' },
    line: { key: 'scoring.generic.bar.rules', vars: { mode, draws } },
  };
}

function columnOf(display: GenericDisplay, side: PadSide, enabled: boolean): GenericColumn {
  const team = sideNames(display.sides[side]);
  const score = String(display.score[side]);
  const keyOf = (points: number, word: Text): GenericKey => ({
    points,
    word,
    said: { key: 'scoring.generic.column.said', vars: { points, team, score } },
  });
  return {
    side,
    label: team,
    bar: BAR[side],
    score,
    square: keyOf(SQUARE_POINTS, { key: 'scoring.generic.column.plusOne' }),
    keys: SCORE_KEYS.map((points) =>
      keyOf(points, { key: 'scoring.generic.column.key', vars: { points } }),
    ),
    enabled,
  };
}

const BAR: Readonly<Record<PadSide, PadBar>> = { first: 'lit', second: 'dim' };

/** The choices the engine takes now: a tally a web pad wrote rules out the winners it contradicts. */
const takenChoices = oncePerDisplay(
  (display): ReadonlySet<GenericWinner> =>
    new Set(offeredTo(display).filter((winner) => display.takes({ kind: 'result', winner }))),
);

/** Draw is absent, not off, where none is allowed (design §6.5). */
const offeredTo = ({ cfg }: GenericDisplay): readonly GenericWinner[] =>
  cfg.allowDraws ? [...SIDES, 'draw'] : SIDES;

/**
 * Why a choice the engine does not take is off: the tally it contradicts. Where it takes none of them the tally is level
 * and no draw is allowed, so a choice waits for the deciding point (the controller's ruling on the Task 7 review).
 */
const refusedNote = (display: GenericDisplay): Text =>
  takenChoices(display).size === 0
    ? { key: 'scoring.generic.final.level' }
    : { key: 'scoring.generic.choice.tally', vars: { score: scoreText(display.score) } };

function choicesOf(display: GenericDisplay, open: boolean): readonly GenericChoice[] {
  return offeredTo(display).map((id) => {
    const enabled = open && takenChoices(display).has(id);
    const word = choiceWord(id, display);
    return { id, word, enabled, note: open && !enabled ? refusedNote(display) : null };
  });
}

const choiceWord = (winner: GenericWinner, { sides }: GenericDisplay): Text =>
  winner === 'draw'
    ? { key: 'scoring.generic.choice.draw' }
    : { key: 'scoring.generic.choice.won', vars: { team: sideNames(sides[winner]) } };

// ---------------------------------------------------------------------------------------------------------------
// The halves, the start, the last tap
// ---------------------------------------------------------------------------------------------------------------

/**
 * The kit's half: what the reconnect question reads of a side, its name and its score. A match only won or lost has none,
 * so its value is empty, unless a web pad wrote a tally. The board draws in its place.
 */
function halfOf(display: GenericDisplay, side: PadSide): PadHalf<GenericPadKey> {
  const scored = isScored(display);
  const { label, bar, score, square } = columnOf(display, side, false);
  return {
    side,
    label,
    value: scored || display.scored ? score : '',
    periods: null,
    sub: null,
    marks: padMarks<GenericPadKey>(null, null),
    serving: null,
    plate: null,
    action: null,
    bar,
    hint: scored ? square.word : choiceWord(side, display),
    tappable: scored && display.phase === 'live',
  };
}

/** Before the match starts: nothing to pick, so Start match is ready at once (ruling 326). */
function startOf(display: GenericDisplay): PadStart<GenericPadKey> | null {
  if (!notStarted(display)) return null;
  const { first, second } = display.sides;
  return {
    ask: { key: 'scoring.generic.start.ask' },
    needsToss: false,
    sides: [
      { side: 'first', label: sideNames(first) },
      { side: 'second', label: sideNames(second) },
    ],
  };
}

/** The last tap; none before the start, where another scorer's point may already stand (plan ruling P16). */
function lastTapOf(display: GenericDisplay): PadLastTap<GenericPadKey> | null {
  const { lastTap, sides, undoable } = display;
  if (lastTap === null || notStarted(display)) return null;
  return { text: genericSaid(lastTap, sides), undo: undoable };
}

// ---------------------------------------------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------------------------------------------

/** End match and More, on the score pad in play. A match only won or lost has neither (design §6.5). */
const toolsOf = (display: GenericDisplay): readonly PadTool<GenericPadKey>[] =>
  display.phase === 'live' && isScored(display) ? [endTool(display), MORE] : [];

/**
 * An outline, as every held tool: the hold's cream fill shows on night and is lost on a lime plate. Always with its note:
 * how it is used, or why it is off. A note that came and went would drop a hold in progress.
 */
function endTool(display: GenericDisplay): PadTool<GenericPadKey> {
  const off = endOff(display);
  return {
    id: END_TOOL,
    label: { key: 'scoring.generic.tool.end' },
    detail: null,
    kind: 'standard',
    enabled: off === null,
    note: { key: off ?? 'scoring.generic.hold.note' },
  };
}

/**
 * Why End match is off, or null. The first is ours (ruling 327): at 0–0 the engine would take an end once a point was
 * scored and taken off. The rest is the engine's word, and it refuses a standing tally for one reason: it is level where
 * no draw is allowed (ruling 329).
 */
const endOff = oncePerDisplay((display): GenericPadKey | null => {
  const { score, takes } = display;
  if (score.first === 0 && score.second === 0) return 'scoring.generic.end.noPoints';
  return takes({ kind: 'end', at: score }) ? null : 'scoring.generic.end.level';
});

const MORE: PadTool<GenericPadKey> = {
  id: MORE_TOOL,
  label: { key: 'scoring.generic.tool.more' },
  detail: null,
  kind: 'standard',
  enabled: true,
};

// ---------------------------------------------------------------------------------------------------------------
// The result
// ---------------------------------------------------------------------------------------------------------------

/**
 * The result in words, or null while the match is on: what a Time decided, how the organiser ended it, else who won. The
 * winner is always the engine's, never a comparison of scores. A win names its score, the winner's first, but not in a
 * match only won or lost (ruling 336), nor a level one the organiser settled, where "won 30–30" would read as a mistake.
 */
function resultText(display: GenericDisplay): Text | null {
  const { ending, timed, winner, score, sides } = display;
  if (!isOver(display)) return null;
  if (timed !== null) return timeResultText(timed, sides);
  if (ending !== null) return endingSaid(ending, sides);
  if (!isScored(display)) return choiceWord(winner ?? 'draw', display);
  if (winner === null) {
    return { key: 'scoring.generic.result.draw', vars: { score: scoreText(score) } };
  }
  if (score.first === score.second) return choiceWord(winner, display);
  const theirs = winner === 'first' ? score : { first: score.second, second: score.first };
  const vars = { team: sideNames(sides[winner]), score: scoreText(theirs) };
  return { key: 'scoring.generic.result.won', vars };
}
