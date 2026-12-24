import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { genericDetails } from '@/domain/scoring/genericPad';
import {
  finalRefusal as finalRefusalOf,
  genericBack,
  genericChoose,
  genericStep,
  type GenericFlow,
  type GenericStepSheet,
} from '@/domain/scoring/genericSheet';
import type {
  GenericDisplay,
  GenericPadKey,
  GenericTap,
  GenericWinner,
} from '@/domain/scoring/genericTypes';
import type { PadOutcome } from '@/domain/scoring/padLine';
import type { PadHistoryGroup, PadMatchDetails, PadText } from '@/domain/scoring/padView';
import { parseWholeNumber } from '@/domain/scoring/wholeNumber';
import {
  askedView,
  staleByAsk,
  useJustShown,
  type AskFacts,
  type AskView,
  type Recording,
} from '@/hooks/usePadSheetParts';
import type { Arm } from '@/hooks/usePadTaps';

/**
 * The sheets over the generic pads (S2-10 plan Task 8; design §6.4, §6.5): More with its typed final score, the win/loss
 * confirm, Match details, History, and the reconnect question over them all. `genericSheet.ts` says what each step shows
 * and where a choice leads; this holds which one is open, and records nothing until the last step.
 *
 * A step belongs to the match it opened on (ruling 344): one another scorer's event or Undo overtook closes, sends nothing
 * and says one line.
 */

/** What the sheets ask of the match, and what a tap came to at once. */
export type GenericSheetDriver = {
  readonly tap: (made: GenericTap) => PadOutcome;
  /** A step closed because the match moved on under it: the pad says one line, the record one. */
  readonly movedOn: (step: GenericFlow['step']) => void;
};

/** What the sheets are drawn from: the display, the entrants it is for, History and the question. */
export type GenericSheetSnapshot = AskFacts & {
  readonly display: GenericDisplay;
  readonly pair: string;
  readonly history: readonly PadHistoryGroup<GenericPadKey>[];
};

/** What is over the pad. */
export type GenericSheetView =
  | { readonly kind: 'step'; readonly sheet: GenericStepSheet }
  | { readonly kind: 'details'; readonly details: PadMatchDetails<GenericPadKey> }
  | { readonly kind: 'history'; readonly groups: readonly PadHistoryGroup<GenericPadKey>[] }
  | AskView;

/** The match as a step opened on it: the entrants, and what tells whether it moved on. */
type OpenedOn = { readonly pair: string; readonly moves: number; readonly own: number };

type StepSheet = { readonly kind: 'step'; readonly flow: GenericFlow; readonly on: OpenedOn };

type Sheet =
  | StepSheet
  | { readonly kind: 'details' }
  | { readonly kind: 'history' }
  | { readonly kind: 'discard' }
  | null;

const DETAILS: Sheet = { kind: 'details' };
const HISTORY: Sheet = { kind: 'history' };
const DISCARD: Sheet = { kind: 'discard' };

/** A sheet's close and the typed score's Save, in the bounce memory. */
const CLOSE_TAP = 'close';
const SAVE_TAP = 'final';

type Parts = {
  readonly driver: GenericSheetDriver;
  readonly snapshot: GenericSheetSnapshot | null;
  /** The bounce memory's (`useTaps`): `record` for a choice that records, `arm` for a close. */
  readonly record: Recording;
  readonly arm: Arm;
};

export function useGenericSheets({ driver, snapshot, record, arm }: Parts) {
  const [sheet, setSheet] = useState<Sheet>(null);
  const latest = useLatest(snapshot);
  const cancel = useCallback(() => setSheet(null), []);
  const place = sheet === null ? 'stays' : placeOf(sheet, snapshot);
  const shown = place === 'stays' ? sheet : null;
  const view = useMemo(() => sheetView(shown, snapshot), [shown, snapshot]);
  const justShown = useJustShown(guardedStep(shown, view));
  if (place === 'stale') setSheet(null);
  useMovedOn(place === 'movedOn' && sheet?.kind === 'step' ? sheet : null, cancel, driver);
  const held: Held = { sheet, setSheet, latest, record, justShown, driver };
  const opens = useOpens(held);
  const details = useCallback(() => setSheet(DETAILS), []);
  const history = useCallback(() => setSheet(HISTORY), []);
  const choose = useChoose(held);
  const saveFinal = useSaveFinal(held);
  const finalRefusal = useFinalRefusal(snapshot?.display ?? null);
  const back = useBack(sheet, setSheet);
  // Cancel, Close and the dim: not in the bounce window of the sheet appearing, and a second touch on them never reaches a
  // scoring key or Undo beneath.
  const dismiss = useCallback(() => {
    if (justShown()) return;
    arm(CLOSE_TAP);
    cancel();
  }, [justShown, arm, cancel]);
  const actions = useMemo(
    () => ({
      choose,
      saveFinal,
      finalRefusal,
      back,
      cancel: dismiss,
      dismiss,
      details,
      history,
    }),
    [choose, saveFinal, finalRefusal, back, dismiss, details, history],
  );
  return { open: sheet !== null, cancel, view, justShown, opens, actions };
}

/** The snapshot as the last render drew it, for a press that reaches a closure drawn before it. */
function useLatest(snapshot: GenericSheetSnapshot | null) {
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
  });
  return latest;
}

type Held = {
  readonly sheet: Sheet;
  readonly setSheet: (next: Sheet | ((now: Sheet) => Sheet)) => void;
  readonly latest: { readonly current: GenericSheetSnapshot | null };
  readonly record: Recording;
  readonly justShown: () => boolean;
  readonly driver: GenericSheetDriver;
};

// ---------------------------------------------------------------------------------------------------------------
// Whether an open sheet still has its place
// ---------------------------------------------------------------------------------------------------------------

/** `movedOn` closes with a line; `stale` closes silently, since what took its place says why. */
type Place = 'stays' | 'movedOn' | 'stale';

/**
 * Other entrants come first and are the runtime's to say. Then the match moving on, before a card or the question: another
 * scorer's event may bring those too, and the scorer is told the result was not recorded.
 */
function placeOf(sheet: NonNullable<Sheet>, snapshot: GenericSheetSnapshot | null): Place {
  if (snapshot === null) return 'stale';
  if (sheet.kind === 'step') {
    if (snapshot.pair !== sheet.on.pair) return 'stale';
    if (movedSince(sheet.on, snapshot.display)) return 'movedOn';
    if (snapshot.card !== null) return 'stale';
  }
  return staleByAsk(sheet.kind, snapshot) ? 'stale' : 'stays';
}

/**
 * Whether the match moved on (ruling 344): another link's event came in, or a queued tap of this phone's went. This phone's
 * own events coming in are no such move: a point whose answer was lost and the Undo waiting on it are left out of the
 * fold, and enter it together when the answer comes.
 */
const movedSince = (on: OpenedOn, { moves, own }: GenericDisplay): boolean =>
  moves - own !== on.moves - on.own || own < on.own;

/** Closes a step the match moved on under, and says so once. */
function useMovedOn(
  overtaken: StepSheet | null,
  cancel: () => void,
  { movedOn }: GenericSheetDriver,
): void {
  const step = overtaken?.flow.step;
  useEffect(() => {
    if (step === undefined) return;
    cancel();
    movedOn(step);
  }, [step, cancel, movedOn]);
}

// ---------------------------------------------------------------------------------------------------------------
// What opens a sheet, and what a choice does
// ---------------------------------------------------------------------------------------------------------------

/** What the match can refuse to open: More's rows and the confirm, in play only, and the question's Discard. */
function useOpens({ setSheet, latest, justShown }: Held) {
  const step = useCallback(
    (flow: GenericFlow) => {
      const snapshot = latest.current;
      // A card or the question needs no check here: `placeOf` closes the step before it is drawn.
      if (snapshot === null || snapshot.display.phase !== 'live') return;
      const { pair, display } = snapshot;
      const on: OpenedOn = { pair, moves: display.moves, own: display.own };
      setSheet((now) => now ?? { kind: 'step', flow, on });
    },
    [setSheet, latest],
  );
  const more = useCallback(() => step({ step: 'more' }), [step]);
  const confirm = useCallback((winner: GenericWinner) => step({ step: 'confirm', winner }), [step]);
  // Discard asks again before it deletes: quiet in the bounce window of the question appearing.
  const askDiscard = useCallback(() => {
    if (!justShown()) setSheet(DISCARD);
  }, [justShown, setSheet]);
  return useMemo(() => ({ more, confirm, askDiscard }), [more, confirm, askDiscard]);
}

/**
 * The step a press may act on now: none in the bounce window of the step appearing (the second touch of a double tap), nor
 * on a match that has moved on, though the sheet is not yet drawn closed.
 */
function useActing({ sheet, latest, justShown }: Held) {
  return useCallback(() => {
    const snapshot = latest.current;
    if (sheet?.kind !== 'step' || snapshot === null || justShown()) return null;
    return placeOf(sheet, snapshot) === 'stays'
      ? { sheet, flow: sheet.flow, display: snapshot.display }
      : null;
  }, [sheet, latest, justShown]);
}

/** A choice on the step open: the next step, or the one tap it records. */
function useChoose(held: Held) {
  const { setSheet, record, driver } = held;
  const acting = useActing(held);
  return useCallback(
    (id: string) => {
      const on = acting();
      if (on === null) return;
      const move = genericChoose(on.flow, id, on.display);
      if (move.kind === 'flow') {
        // Only from the step it was chosen on: a second choice before the next step is drawn changes nothing.
        setSheet((now) => (now === on.sheet ? { ...on.sheet, flow: move.flow } : now));
      } else if (move.kind === 'tap') {
        setSheet(null);
        record(move.tap.kind, () => driver.tap(move.tap));
      }
    },
    [acting, setSheet, record, driver],
  );
}

/**
 * Save on the typed score. A field that does not read as a whole number within the engine's bound, or a level score no
 * result can have here, leaves the sheet as it is: its Save is off for the same reasons, and what was typed stays to be put
 * right.
 */
function useSaveFinal(held: Held) {
  const { setSheet, record, driver } = held;
  const acting = useActing(held);
  return useCallback(
    (top: string, bottom: string) => {
      const on = acting();
      const step = on === null ? null : genericStep(on.flow, on.display);
      if (on === null || step?.kind !== 'final') return;
      const [first, second] = [parseWholeNumber(top), parseWholeNumber(bottom)];
      if (first === null || second === null || Math.max(first, second) > step.bound) return;
      const score = { first, second };
      if (finalRefusalOf(on.display, score) !== null) return;
      setSheet(null);
      record(SAVE_TAP, () => driver.tap({ kind: 'final', score }));
    },
    [acting, setSheet, record, driver],
  );
}

/** Why the typed score is no result here, or null: a new function when the match changes, so the sheet asks again. */
function useFinalRefusal(display: GenericDisplay | null) {
  return useCallback(
    (first: number, second: number): PadText<GenericPadKey> | null =>
      display === null ? null : finalRefusalOf(display, { first, second }),
    [display],
  );
}

/** Android Back: a step back, and closed from the first. It never records. */
function useBack(sheet: Sheet, setSheet: Held['setSheet']) {
  return useCallback(() => {
    const flow = sheet?.kind === 'step' ? genericBack(sheet.flow) : null;
    setSheet(sheet?.kind === 'step' && flow !== null ? { ...sheet, flow } : null);
  }, [sheet, setSheet]);
}

// ---------------------------------------------------------------------------------------------------------------
// What is drawn
// ---------------------------------------------------------------------------------------------------------------

/** The step on screen a double tap can reach, by name. Not History: its one button is not under its icon. */
function guardedStep(sheet: Sheet, view: GenericSheetView | null): string | null {
  if (view === null || view.kind === 'history') return null;
  return view.kind === 'step' && sheet?.kind === 'step' ? sheet.flow.step : view.kind;
}

function sheetView(sheet: Sheet, snapshot: GenericSheetSnapshot | null): GenericSheetView | null {
  if (snapshot === null) return null;
  // The reconnect question stands over everything while it stands, and its confirm over it, a card or none.
  const asked = askedView(sheet?.kind, snapshot);
  if (asked !== null) return asked;
  const { display, history } = snapshot;
  switch (sheet?.kind) {
    case 'step':
      return { kind: 'step', sheet: genericStep(sheet.flow, display) };
    case 'details':
      return { kind: 'details', details: genericDetails(display) };
    case 'history':
      return { kind: 'history', groups: history };
    default:
      return null;
  }
}
