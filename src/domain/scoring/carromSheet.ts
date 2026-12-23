import { carromPadRules } from '@seazn/engine/pad';
import type {
  CarromDisplay,
  CarromPadKey,
  CarromQueenNotes,
  CarromQueenRow,
  CarromTap,
} from '@/domain/scoring/carromTypes';
import type { PadSide, PadText, PadVar } from '@/domain/scoring/padView';
import { sideNames } from '@/domain/scoring/setBasedSides';

/**
 * A board and an adjustment, step by step (S2-9 plan Task 6; design §6.3): the coins, then the queen; or More, the points,
 * then why. Pure steps over a flow: `carromStep` is what a step shows, `carromChoose` where a choice leads, `carromBack` the
 * step before. A choice is taken only while its step offers it on the display given, so an id of another step and points the
 * score no longer allows stay. The why step does not read the score again: a match that moved on closes the sheet (ruling
 * 306), and the engine judges the tap. Every range and list is the engine's, never ours.
 */
export type CarromFlow =
  | { readonly step: 'coins'; readonly winner: PadSide }
  | { readonly step: 'queen'; readonly winner: PadSide; readonly coins: number }
  | { readonly step: 'more' }
  | { readonly step: 'points'; readonly side: PadSide; readonly sign: 1 | -1 }
  | {
      readonly step: 'why';
      readonly side: PadSide;
      readonly sign: 1 | -1;
      readonly points: number;
    };

export type CarromMove =
  | { readonly kind: 'flow'; readonly flow: CarromFlow }
  | { readonly kind: 'tap'; readonly tap: CarromTap }
  | { readonly kind: 'stay' };

type Text = PadText<CarromPadKey>;
type Option = {
  readonly id: string;
  readonly label: PadVar<CarromPadKey>;
  readonly tone: 'standard';
  readonly disabled?: boolean;
  readonly note?: PadVar<CarromPadKey> | null;
  readonly sideNote?: PadVar<CarromPadKey> | null;
};

export type CarromStepSheet =
  | {
      readonly kind: 'numbers';
      readonly title: Text;
      readonly line: Text;
      readonly numbers: readonly number[];
    }
  | {
      readonly kind: 'choices';
      readonly title: Text;
      readonly body: Text | null;
      readonly options: readonly Option[];
    };

type Flow<S extends CarromFlow['step']> = Extract<CarromFlow, { readonly step: S }>;

// ---------------------------------------------------------------------------------------------------------------
// What a step shows
// ---------------------------------------------------------------------------------------------------------------

/** The step as a sheet. `notes` is the queen step's preview (`display.queenNotes`), or null when there is none. */
export function carromStep(
  flow: CarromFlow,
  display: CarromDisplay,
  notes: CarromQueenNotes | null,
): CarromStepSheet {
  const team = (side: PadSide) => sideNames(display.sides[side]);
  switch (flow.step) {
    case 'coins':
      return {
        kind: 'numbers',
        title: { key: 'scoring.carrom.sheet.boardTo', vars: { team: team(flow.winner) } },
        line: { key: 'scoring.carrom.sheet.coinsLeft', vars: { team: team(other(flow.winner)) } },
        numbers: numbersOf(flow, display),
      };
    case 'queen':
      return {
        kind: 'choices',
        title: { key: 'scoring.carrom.sheet.whoQueen' },
        body: {
          key: 'scoring.carrom.sheet.boardCoins.other',
          count: flow.coins,
          vars: { team: team(flow.winner) },
        },
        options: queenOptions(flow, display, notes),
      };
    case 'more':
      return {
        kind: 'choices',
        title: { key: 'scoring.carrom.sheet.more' },
        body: null,
        options: MORE.map((row) => moreOption(row, display)),
      };
    case 'points':
      return {
        kind: 'numbers',
        title: { key: ADJUST_KEY[flow.sign], vars: { team: team(flow.side) } },
        line: { key: 'scoring.carrom.sheet.howMany' },
        numbers: numbersOf(flow, display),
      };
    case 'why':
      return {
        kind: 'choices',
        title: { key: 'scoring.carrom.sheet.why' },
        body: { key: DOING_KEY[flow.sign], count: flow.points, vars: { team: team(flow.side) } },
        options: carromPadRules.adjustReasons.map((reason) => ({
          id: reason,
          label: reasonWord(reason),
          tone: 'standard',
        })),
      };
  }
}

const other = (side: PadSide): PadSide => (side === 'first' ? 'second' : 'first');

/** The keys of a number step: the coins from 0; the points from 1, to the engine's own bound for that sign. */
function numbersOf(flow: Flow<'coins' | 'points'>, display: CarromDisplay): readonly number[] {
  if (flow.step === 'coins') return range(0, carromPadRules.opponentCoinsMax);
  return range(1, flow.sign === 1 ? carromPadRules.gameTo(display.cfg) : display.score[flow.side]);
}

const range = (from: number, to: number): readonly number[] =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

/** The queen sheet's rows, in the design's order. */
const QUEEN_ROWS: readonly CarromQueenRow[] = ['winner', 'opponent', 'nobody'];

/** The side each row gives the queen to, null for nobody. */
const queenOf = (row: CarromQueenRow, winner: PadSide): PadSide | null =>
  row === 'nobody' ? null : row === 'winner' ? winner : other(winner);

function queenOptions(
  { winner }: Flow<'queen'>,
  { sides }: CarromDisplay,
  notes: CarromQueenNotes | null,
): readonly Option[] {
  const rows = notes?.rows ?? null;
  return QUEEN_ROWS.map((row) => {
    const side = queenOf(row, winner);
    return {
      id: row,
      label: side === null ? { key: 'scoring.carrom.sheet.nobody' } : sideNames(sides[side]),
      tone: 'standard',
      sideNote: rows === null ? null : scoresNote(rows[row]),
    };
  });
}

const scoresNote = ({
  scores,
  queen,
}: {
  readonly scores: number;
  readonly queen: number | null;
}): Text =>
  queen === null
    ? { key: 'scoring.carrom.sheet.scores', vars: { points: scores } }
    : { key: 'scoring.carrom.sheet.queenScores', vars: { queen, points: scores } };

const ADJUST_KEY = {
  [1]: 'scoring.carrom.sheet.add',
  [-1]: 'scoring.carrom.sheet.deduct',
} as const;

const DOING_KEY = {
  [1]: 'scoring.carrom.sheet.adding.other',
  [-1]: 'scoring.carrom.sheet.deducting.other',
} as const;

type MoreRow = { readonly id: string; readonly side: PadSide; readonly sign: 1 | -1 };

const MORE: readonly MoreRow[] = [
  { id: 'add.first', side: 'first', sign: 1 },
  { id: 'add.second', side: 'second', sign: 1 },
  { id: 'deduct.first', side: 'first', sign: -1 },
  { id: 'deduct.second', side: 'second', sign: -1 },
];

/** A deduction from a side at 0 is greyed with its reason: the engine refuses a score below zero. */
function moreOption({ id, side, sign }: MoreRow, { sides, score }: CarromDisplay): Option {
  const nothingOff = sign === -1 && score[side] === 0;
  return {
    id,
    label: { key: ADJUST_KEY[sign], vars: { team: sideNames(sides[side]) } },
    tone: 'standard',
    disabled: nothingOff,
    note: nothingOff ? { key: 'scoring.carrom.sheet.nothingOff' } : null,
  };
}

/** The reason in our words; one the engine adds later has none here, and reads as "Other" (design §6.3). */
function reasonWord(reason: string): Text {
  const known = reason === 'due_coins' || reason === 'foul' ? reason : 'other';
  return { key: `scoring.carrom.reason.${known}` };
}

// ---------------------------------------------------------------------------------------------------------------
// Where a choice leads
// ---------------------------------------------------------------------------------------------------------------

const STAY: CarromMove = { kind: 'stay' };

export function carromChoose(flow: CarromFlow, id: string, display: CarromDisplay): CarromMove {
  switch (flow.step) {
    case 'coins': {
      const coins = numberChosen(flow, id, display);
      return coins === undefined ? STAY : to({ step: 'queen', winner: flow.winner, coins });
    }
    case 'queen': {
      const row = QUEEN_ROWS.find((each) => each === id);
      if (row === undefined) return STAY;
      const { winner, coins } = flow;
      return record({ kind: 'board', winner, coins, queen: queenOf(row, winner) });
    }
    case 'more': {
      const row = MORE.find((each) => each.id === id);
      if (row === undefined || moreOption(row, display).disabled) return STAY;
      return to({ step: 'points', side: row.side, sign: row.sign });
    }
    case 'points': {
      const points = numberChosen(flow, id, display);
      return points === undefined ? STAY : to({ ...flow, step: 'why', points });
    }
    case 'why': {
      const { side, sign, points } = flow;
      if (!carromPadRules.adjustReasons.includes(id)) return STAY;
      return record({ kind: 'adjust', side, delta: sign * points, reason: id });
    }
  }
}

const to = (flow: CarromFlow): CarromMove => ({ kind: 'flow', flow });
const record = (tap: CarromTap): CarromMove => ({ kind: 'tap', tap });

/** The number an id names, if the step offers it now. */
const numberChosen = (flow: Flow<'coins' | 'points'>, id: string, display: CarromDisplay) =>
  numbersOf(flow, display).find((each) => String(each) === id);

/** The step before this one, or null from the first (the sheet closes; plan ruling P6). */
export function carromBack(flow: CarromFlow): CarromFlow | null {
  switch (flow.step) {
    case 'coins':
    case 'more':
      return null;
    case 'queen':
      return { step: 'coins', winner: flow.winner };
    case 'points':
      return { step: 'more' };
    case 'why':
      return { step: 'points', side: flow.side, sign: flow.sign };
  }
}
