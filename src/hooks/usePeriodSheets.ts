import { useCallback, useMemo, useState } from 'react';
import { TAKEN, refusing, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadHistoryGroup, PadMatchDetails } from '@/domain/scoring/padView';
import { periodBoard } from '@/domain/scoring/periodBoard';
import type { PeriodDisplay, PeriodPadKey, PeriodTap } from '@/domain/scoring/periodPadTypes';
import { periodChoose, periodOpen, periodStep, periodStepName } from '@/domain/scoring/periodSheet';
import type { PeriodFlow, PeriodMove, PeriodStepSheet } from '@/domain/scoring/periodSheetParts';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { MatchClockRead } from '@/hooks/useMatchClock';
import {
  askedView,
  staleByAsk,
  useJustShown,
  type AskFacts,
  type AskView,
  type Recording,
} from '@/hooks/usePadSheetParts';
import type { Arm } from '@/hooks/usePadTaps';
import {
  correctedTo,
  correctNow,
  correctStep,
  type ClockDelta,
  type CorrectNow,
} from '@/domain/scoring/periodCorrect';
import { moreItemsNow, type PeriodNow } from '@/hooks/usePeriodNow';

/**
 * The sheets over the pad of a sport played in periods (S2-8 design §6.3 to §6.6): a column's steps, More's and the steps
 * a More row opens, which record nothing until their last step (`periodSheet.ts` says what each step offers), Correct,
 * Match details, History, and the reconnect question over them all. A press captures the clock's stamp when it is
 * pressed, and the step's last choice records one tap with it; Cancel, the dim and Back record nothing. It names no
 * sport. Football's twin is `useFootballSheets`.
 */

/** What a sheet's last step asks the match to do, and what it came to at once. */
export type PeriodSheetDriver = {
  /** A step sheet opened, which lists people: the match reads its team sheets again (`usePeopleSheet`). */
  readonly peopleSheet: () => void;
  readonly tap: (made: PeriodTap) => PadOutcome;
  /** Correct's Set: the clock set to `elapsed`, running or stopped as it is. */
  readonly correct: (elapsed: number) => PadOutcome;
};

/** What the sheets are drawn from: the display, Match details and History as the pad has them, and the question. */
export type PeriodSheetSnapshot = AskFacts & {
  readonly display: PeriodDisplay;
  readonly details: PadMatchDetails<PeriodPadKey>;
  readonly history: readonly PadHistoryGroup<PeriodPadKey>[];
  readonly now: PeriodNow;
};

/** What is over the pad. More's rows and Correct's time move with the clock: the sheet's leaf asks again on its tick. */
export type PeriodSheetView =
  | { readonly kind: 'step'; readonly sheet: PeriodStepSheet }
  | { readonly kind: 'more'; readonly rows: () => PeriodStepSheet }
  | { readonly kind: 'correct'; readonly now: () => CorrectNow }
  | { readonly kind: 'details'; readonly details: PadMatchDetails<PeriodPadKey> }
  | { readonly kind: 'history'; readonly groups: readonly PadHistoryGroup<PeriodPadKey>[] }
  | AskView;

/**
 * Steps, More and Correct remember the phase they opened in, and steps the column button that opened them (none from
 * More): one closes when the phase moves, a card covers the pad, or that button goes off. Correct holds its move.
 */
type Sheet =
  | {
      readonly kind: 'step';
      readonly flow: PeriodFlow;
      readonly phase: string;
      readonly column: string | null;
    }
  | { readonly kind: 'more'; readonly phase: string }
  | { readonly kind: 'correct'; readonly delta: number; readonly phase: string }
  | { readonly kind: 'details' }
  | { readonly kind: 'history' }
  | { readonly kind: 'discard' }
  | null;

const DETAILS: Sheet = { kind: 'details' };
const HISTORY: Sheet = { kind: 'history' };
const DISCARD: Sheet = { kind: 'discard' };

const NOT_NOW: PadOutcome = refusing('notNow');

/** The names a sheet's last step and close have in the bounce memory. */
const STEP_TAP = 'step';
const CORRECT_TAP = 'correct';
const CLOSE_TAP = 'close';

type Parts = {
  readonly sport: PeriodSport;
  readonly driver: PeriodSheetDriver;
  readonly snapshot: PeriodSheetSnapshot | null;
  readonly clock: MatchClockRead;
  readonly record: Recording;
  readonly arm: Arm;
};

type Held = Parts & {
  readonly sheet: Sheet;
  readonly setSheet: (sheet: Sheet) => void;
  readonly justShown: () => boolean;
};

export function usePeriodSheets(parts: Parts) {
  const { sport, snapshot, clock } = parts;
  const [sheet, setSheet] = useState<Sheet>(null);
  const cancel = useCallback(() => setSheet(null), []);
  const view = useMemo(
    () => sheetView(sport, sheet, snapshot, clock),
    [sport, sheet, snapshot, clock],
  );
  const justShown = useJustShown(guardedStep(sheet, view));
  // No match to put a sheet over, the question over it, or nothing left for it to do: no sheet stays open behind it.
  if (sheet !== null && staleSheet(sport, sheet, snapshot)) setSheet(null);
  const held: Held = { ...parts, sheet, setSheet, justShown };
  const opens = useOpens(held);
  const steps = useSteps(held, cancel);
  const correct = useCorrect(held);
  return {
    open: sheet !== null,
    cancel,
    view,
    justShown,
    actions: useMemo(() => ({ ...opens, ...steps, ...correct }), [opens, steps, correct]),
  };
}

/**
 * What opens a sheet: a column's button (its first step, or its tap at once), More, Match details, History and the
 * question's Discard. The first two answer what they came to, for the bounce memory.
 */
function useOpens({ sport, setSheet, snapshot, clock, justShown, driver }: Held) {
  const column = useCallback(
    (id: string): PadOutcome => {
      // The question first: a corner records at once, and nothing is recorded under the question.
      if (snapshot === null || staleByAsk('step', snapshot)) return NOT_NOW;
      const move = periodOpen(sport, id, snapshot.display, clock.stampNow());
      if (move.kind === 'tap') return driver.tap(move.tap);
      if (move.kind !== 'flow') return NOT_NOW;
      driver.peopleSheet();
      setSheet(stepSheet(move.flow, snapshot, id));
      return TAKEN;
    },
    [sport, snapshot, clock, setSheet, driver],
  );
  // Over the question it opens too, and the render closes it at once (`staleSheet`).
  const more = useCallback((): PadOutcome => {
    if (snapshot === null) return NOT_NOW;
    setSheet({ kind: 'more', phase: snapshot.display.enginePhase });
    return TAKEN;
  }, [snapshot, setSheet]);
  const details = useCallback(() => setSheet(DETAILS), [setSheet]);
  const history = useCallback(() => setSheet(HISTORY), [setSheet]);
  // Discard asks again before it deletes: quiet in the bounce window of the question appearing.
  const askDiscard = useCallback(() => {
    if (snapshot !== null && !justShown()) setSheet(DISCARD);
  }, [snapshot, justShown, setSheet]);
  return useMemo(
    () => ({ column, more, details, history, askDiscard }),
    [column, more, details, history, askDiscard],
  );
}

const stepSheet = (
  flow: PeriodFlow,
  { display }: PeriodSheetSnapshot,
  column: string | null,
): Sheet => ({ kind: 'step', flow, phase: display.enginePhase, column });

/**
 * A choice on the sheet on screen, and the sheet's own close. A choice in the bounce window of its step appearing is the
 * second touch of a double tap and does nothing. The last step leaves the sheet through the bounce memory (`record`), so
 * a double tap there counts once; Cancel and the dim arm the same window on the way out (`arm`), and Back (`cancel`) is
 * not a touch on the pad.
 */
function useSteps(held: Held, cancel: () => void) {
  const { justShown, arm } = held;
  const choose = useChoose(held);
  const dismiss = useCallback(() => {
    if (justShown()) return;
    arm(CLOSE_TAP);
    cancel();
  }, [justShown, arm, cancel]);
  return useMemo(() => ({ choose, dismiss }), [choose, dismiss]);
}

/** A choice on a step or on More: the next step, the one tap it records, Correct or Match details, or nothing. */
function useChoose({ sport, sheet, setSheet, snapshot, clock, justShown, record, driver }: Held) {
  return useCallback(
    (id: string) => {
      if ((sheet?.kind !== 'step' && sheet?.kind !== 'more') || snapshot === null) return;
      if (justShown()) return;
      const move =
        sheet.kind === 'step'
          ? periodChoose(sport, sheet.flow, id, snapshot.display)
          : moreChosen(sport, id, snapshot, clock);
      switch (move.kind) {
        case 'flow':
          if (sheet.kind === 'step') return setSheet({ ...sheet, flow: move.flow });
          driver.peopleSheet();
          return setSheet(stepSheet(move.flow, snapshot, null));
        case 'tap':
          setSheet(null);
          return void record(STEP_TAP, () => driver.tap(move.tap));
        case 'other':
          return setSheet(
            move.id === 'details' ? DETAILS : { kind: 'correct', delta: 0, phase: sheet.phase },
          );
        case 'stay':
          return;
      }
    },
    [sport, sheet, setSheet, snapshot, clock, justShown, record, driver],
  );
}

/**
 * A More row pressed: what it opens, for a row More offers at this moment; nothing for any other id. One that is greyed
 * is offered, and `periodOpen` itself does nothing for it.
 */
function moreChosen(
  sport: PeriodSport,
  id: string,
  { display }: PeriodSheetSnapshot,
  clock: MatchClockRead,
): PeriodMove {
  const offered = moreItemsNow(sport, display, clock).some((item) => item.id === id);
  return offered ? periodOpen(sport, id, display, clock.stampNow()) : { kind: 'stay' };
}

/** Correct's steppers and Set (`periodCorrect.ts`): the move is held here; Set records one clock event at that time. */
function useCorrect({ sport, sheet, setSheet, snapshot, clock, justShown, record, driver }: Held) {
  const step = useCallback(
    (by: ClockDelta) => {
      if (sheet?.kind !== 'correct' || snapshot === null || justShown()) return;
      const reading = clock.readingNow();
      setSheet({ ...sheet, delta: correctStep(sport, snapshot.display, reading, sheet.delta, by) });
    },
    [sport, sheet, setSheet, snapshot, clock, justShown],
  );
  const set = useCallback(() => {
    if (sheet?.kind !== 'correct' || snapshot === null || justShown()) return;
    const elapsed = correctedTo(snapshot.display, clock.readingNow(), sheet.delta);
    setSheet(null);
    record(CORRECT_TAP, () => driver.correct(elapsed));
  }, [sheet, setSheet, snapshot, clock, justShown, record, driver]);
  return useMemo(() => ({ step, set }), [step, set]);
}

/** Whether a column's button is live now (`periodBoard`): one that went off closes its open sheet. */
const columnEnabled = (
  sport: PeriodSport,
  { display, card }: PeriodSheetSnapshot,
  id: string,
): boolean =>
  periodBoard(sport, display, card).columns.some((column) =>
    column.actions.some((action) => action.id === id && action.enabled),
  );

/**
 * Whether an open sheet has no place now: the question's rules (`staleByAsk`), or what it was for is gone. Steps, More
 * and Correct were for the period they opened in, and for a pad with no card over it: a result, a forfeit included, a
 * dead link or a view-only match takes their buttons away. Correct was for a clock: its Start taken back leaves none.
 */
function staleSheet(
  sport: PeriodSport,
  sheet: NonNullable<Sheet>,
  snapshot: PeriodSheetSnapshot | null,
): boolean {
  if (snapshot === null || staleByAsk(sheet.kind, snapshot)) return true;
  if (sheet.kind !== 'step' && sheet.kind !== 'more' && sheet.kind !== 'correct') return false;
  if (snapshot.card !== null || snapshot.display.enginePhase !== sheet.phase) return true;
  if (sheet.kind === 'correct' && !snapshot.display.clock.started) return true;
  return (
    sheet.kind === 'step' && sheet.column !== null && !columnEnabled(sport, snapshot, sheet.column)
  );
}

/**
 * The step on screen a double tap can reach, by name: each step of a step sheet (a choice moves it to the next, whose rows
 * lie under the same finger), More, Correct, Match details and the question. Not History: its button is not under its icon.
 */
function guardedStep(sheet: Sheet, view: PeriodSheetView | null): string | null {
  if (view === null || view.kind === 'history') return null;
  if (sheet?.kind === 'step' && view.kind === 'step') return periodStepName(sheet.flow);
  return view.kind;
}

function sheetView(
  sport: PeriodSport,
  sheet: Sheet,
  snapshot: PeriodSheetSnapshot | null,
  clock: MatchClockRead,
): PeriodSheetView | null {
  if (snapshot === null) return null;
  // The reconnect question stands over everything while it stands (nothing is sent until it is answered), and its
  // confirm over it, a card or none.
  const asked = askedView(sheet?.kind, snapshot);
  if (asked !== null) return asked;
  const { display, now, details, history } = snapshot;
  switch (sheet?.kind) {
    case 'step':
      return { kind: 'step', sheet: periodStep(sport, sheet.flow, display) };
    case 'more':
      return { kind: 'more', rows: now.more };
    case 'correct': {
      const { delta } = sheet;
      return { kind: 'correct', now: () => correctNow(sport, display, clock.readingNow(), delta) };
    }
    case 'details':
      return { kind: 'details', details };
    case 'history':
      return { kind: 'history', groups: history };
    default:
      return null;
  }
}
