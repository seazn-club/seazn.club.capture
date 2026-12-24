import { genericPadRules } from '@seazn/engine/pad';
import { oncePerDisplay } from '@/domain/scoring/genericAsked';
import type { Tally } from '@/domain/scoring/genericEngine';
import type {
  GenericDisplay,
  GenericPadKey,
  GenericTap,
  GenericWinner,
} from '@/domain/scoring/genericTypes';
import type { PadSide, PadText, PadVar } from '@/domain/scoring/padView';
import { ZERO } from '@/domain/scoring/setBasedBoard';
import { sideNames } from '@/domain/scoring/setBasedSides';

/**
 * More, the typed final score and the win/loss confirm, step by step (S2-10 plan Task 7; design §6.4, §6.5). Pure steps
 * over a flow: `genericStep` is what a step shows, `genericChoose` where a choice leads, `genericBack` the step before. The
 * typed score has no rows: its two fields and Save are the sheet's, and `finalRefusal` says why Save is off. A match that
 * moved on closes the sheet (ruling 344), and the engine judges the tap.
 */
export type GenericFlow =
  | { readonly step: 'more' }
  | { readonly step: 'final' }
  | { readonly step: 'confirm'; readonly winner: GenericWinner };

export type GenericMove =
  | { readonly kind: 'flow'; readonly flow: GenericFlow }
  | { readonly kind: 'tap'; readonly tap: GenericTap }
  | { readonly kind: 'stay' };

type Text = PadText<GenericPadKey>;
type Option = {
  readonly id: string;
  readonly label: PadVar<GenericPadKey>;
  readonly tone: 'standard';
  readonly disabled?: boolean;
  readonly note?: PadVar<GenericPadKey> | null;
};

export type GenericStepSheet =
  | {
      readonly kind: 'choices';
      readonly title: Text;
      readonly body: null;
      readonly options: readonly Option[];
    }
  | {
      readonly kind: 'final';
      /** The two fields' names, home first. */
      readonly names: readonly [string, string];
      /** Where the fields start: the tally (plan ruling P12). */
      readonly initial: readonly [number, number];
      /** The most either field may hold: the engine's. */
      readonly bound: number;
    };

const choices = (title: Text, options: readonly Option[]): GenericStepSheet => ({
  kind: 'choices',
  title,
  body: null,
  options,
});

export function genericStep(flow: GenericFlow, display: GenericDisplay): GenericStepSheet {
  const { sides, score } = display;
  switch (flow.step) {
    case 'more':
      return choices({ key: 'scoring.generic.sheet.more' }, [
        ...OFF_ROWS.map((row) => offOption(row, display)),
        { id: FINAL_ID, label: { key: 'scoring.generic.sheet.final' }, tone: 'standard' },
      ]);
    case 'final':
      return {
        kind: 'final',
        names: [sideNames(sides.first), sideNames(sides.second)],
        initial: [score.first, score.second],
        bound: genericPadRules.maxPlausibleScore,
      };
    case 'confirm':
      return choices(confirmTitle(flow.winner, sides), [
        { id: RECORD_ID, label: { key: 'scoring.generic.confirm.record' }, tone: 'standard' },
      ]);
  }
}

const FINAL_ID = 'final';
const RECORD_ID = 'record';

type OffRow = { readonly id: string; readonly side: PadSide };

const OFF_ROWS: readonly OffRow[] = [
  { id: 'off.first', side: 'first' },
  { id: 'off.second', side: 'second' },
];

/** A side at 0 has its row off, with why (ruling 331): the engine refuses a tally below zero. */
function offOption({ id, side }: OffRow, { sides, score }: GenericDisplay): Option {
  const none = score[side] === 0;
  return {
    id,
    label: { key: 'scoring.generic.sheet.takeOff', vars: { team: sideNames(sides[side]) } },
    tone: 'standard',
    disabled: none,
    note: none ? { key: 'scoring.generic.sheet.nothingOff' } : null,
  };
}

const confirmTitle = (winner: GenericWinner, sides: GenericDisplay['sides']): Text =>
  winner === 'draw'
    ? { key: 'scoring.generic.confirm.draw' }
    : { key: 'scoring.generic.confirm.won', vars: { team: sideNames(sides[winner]) } };

/**
 * Whether the engine takes a level result here. It is asked of one level score and once a display: which one changes
 * nothing, and the fields are read on every render.
 */
const takesLevel = oncePerDisplay((display) => display.takes({ kind: 'final', score: ZERO }));

/** Why a typed score cannot be saved, or null (ruling 329): it is level, and the engine takes no level result here. */
export const finalRefusal = (display: GenericDisplay, score: Tally): Text | null =>
  score.first !== score.second || takesLevel(display)
    ? null
    : { key: 'scoring.generic.final.level' };

const STAY: GenericMove = { kind: 'stay' };

/** Where a choice leads: only a row the step offers now leads anywhere. */
export function genericChoose(flow: GenericFlow, id: string, display: GenericDisplay): GenericMove {
  switch (flow.step) {
    case 'more': {
      if (id === FINAL_ID) return { kind: 'flow', flow: { step: 'final' } };
      const row = OFF_ROWS.find((each) => each.id === id);
      if (row === undefined || offOption(row, display).disabled) return STAY;
      return { kind: 'tap', tap: { kind: 'points', side: row.side, points: -1 } };
    }
    case 'final':
      return STAY;
    case 'confirm':
      if (id !== RECORD_ID) return STAY;
      return { kind: 'tap', tap: { kind: 'result', winner: flow.winner } };
  }
}

/** The step before this one, or null from the first (the sheet closes). */
export const genericBack = (flow: GenericFlow): GenericFlow | null =>
  flow.step === 'final' ? { step: 'more' } : null;
