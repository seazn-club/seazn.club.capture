import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { carromDetails } from '@/domain/scoring/carromPad';
import {
  carromBack,
  carromChoose,
  carromStep,
  type CarromFlow,
  type CarromStepSheet,
} from '@/domain/scoring/carromSheet';
import type {
  CarromDisplay,
  CarromPadKey,
  CarromQueenNotes,
  CarromTap,
} from '@/domain/scoring/carromTypes';
import type { PadOutcome } from '@/domain/scoring/padLine';
import type { PadHistoryGroup, PadMatchDetails, PadSide } from '@/domain/scoring/padView';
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
 * The sheets over the carrom pad (S2-9 plan Task 8; design §6.3): a board's coins and queen, More's points and why, Match
 * details, History, and the reconnect question over them all. `carromSheet.ts` says what each step shows and where a choice
 * leads; this holds which one is open, and records nothing until the last step.
 *
 * A step belongs to the board it opened on (ruling 306): one another scorer's event or Undo overtook closes, sends nothing
 * and says one line. Tennis's twin is `useTennisSheets`.
 */

/** What the sheets ask of the match, and what a tap came to at once. */
export type CarromSheetDriver = {
  readonly tap: (made: CarromTap) => PadOutcome;
  /** A step closed because the match moved on under it: the pad says one line, the record one. */
  readonly movedOn: (step: CarromFlow['step']) => void;
  /** The engine threw while the queen's notes were worked out: `cause` is its error's name. */
  readonly previewFault: (cause: string) => void;
};

/** What the sheets are drawn from: the display, the entrants it is for, History and the question. */
export type CarromSheetSnapshot = AskFacts & {
  readonly display: CarromDisplay;
  readonly pair: string;
  readonly history: readonly PadHistoryGroup<CarromPadKey>[];
};

/** What is over the pad. */
export type CarromSheetView =
  | { readonly kind: 'step'; readonly sheet: CarromStepSheet }
  | { readonly kind: 'details'; readonly details: PadMatchDetails<CarromPadKey> }
  | { readonly kind: 'history'; readonly groups: readonly PadHistoryGroup<CarromPadKey>[] }
  | AskView;

/** The match as a step opened on it: the entrants, and what tells whether it moved on. */
type OpenedOn = { readonly pair: string; readonly moves: number; readonly own: number };

type StepSheet = { readonly kind: 'step'; readonly flow: CarromFlow; readonly on: OpenedOn };

type Sheet =
  | StepSheet
  | { readonly kind: 'details' }
  | { readonly kind: 'history' }
  | { readonly kind: 'discard' }
  | null;

const DETAILS: Sheet = { kind: 'details' };
const HISTORY: Sheet = { kind: 'history' };
const DISCARD: Sheet = { kind: 'discard' };

/** A sheet's close in the bounce memory. */
const CLOSE_TAP = 'close';

type Parts = {
  readonly driver: CarromSheetDriver;
  readonly snapshot: CarromSheetSnapshot | null;
  /** The bounce memory's (`useTaps`): `record` for a choice that records, `arm` for a close. */
  readonly record: Recording;
  readonly arm: Arm;
};

export function useCarromSheets({ driver, snapshot, record, arm }: Parts) {
  const [sheet, setSheet] = useState<Sheet>(null);
  const latest = useLatest(snapshot);
  const cancel = useCallback(() => setSheet(null), []);
  const place = sheet === null ? 'stays' : placeOf(sheet, snapshot);
  const shown = place === 'stays' ? sheet : null;
  const notes = useQueenNotes(shown, snapshot, driver);
  const view = useMemo(() => sheetView(shown, snapshot, notes), [shown, snapshot, notes]);
  const justShown = useJustShown(guardedStep(shown, view));
  if (place === 'stale') setSheet(null);
  useMovedOn(place === 'movedOn' && sheet?.kind === 'step' ? sheet : null, cancel, driver);
  const held: Held = { sheet, setSheet, latest, record, justShown, driver };
  const opens = useOpens(held);
  const details = useCallback(() => setSheet(DETAILS), []);
  const history = useCallback(() => setSheet(HISTORY), []);
  const choose = useChoose(held);
  const back = useBack(sheet, setSheet);
  // Cancel, Close and the dim: not in the bounce window of the sheet appearing (a double tap on a square lands on the dim),
  // and a second touch on them never reaches Undo or More beneath.
  const dismiss = useCallback(() => {
    if (justShown()) return;
    arm(CLOSE_TAP);
    cancel();
  }, [justShown, arm, cancel]);
  const actions = useMemo(
    () => ({ choose, back, cancel: dismiss, dismiss, details, history }),
    [choose, back, dismiss, details, history],
  );
  return { open: sheet !== null, cancel, view, justShown, opens, actions };
}

/** The snapshot as the last render drew it, for a press that reaches a closure drawn before it. */
function useLatest(snapshot: CarromSheetSnapshot | null) {
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
  });
  return latest;
}

type Held = {
  readonly sheet: Sheet;
  readonly setSheet: (next: Sheet | ((now: Sheet) => Sheet)) => void;
  readonly latest: { readonly current: CarromSheetSnapshot | null };
  readonly record: Recording;
  readonly justShown: () => boolean;
  readonly driver: CarromSheetDriver;
};

// ---------------------------------------------------------------------------------------------------------------
// Whether an open sheet still has its place
// ---------------------------------------------------------------------------------------------------------------

/** `movedOn` closes with a line; `stale` closes silently, since what took its place says why. */
type Place = 'stays' | 'movedOn' | 'stale';

/**
 * Other entrants come first and are the runtime's to say. Then the match moving on, before a card or the question: another
 * scorer's event may bring those too, and the scorer is told the board was not recorded.
 */
function placeOf(sheet: NonNullable<Sheet>, snapshot: CarromSheetSnapshot | null): Place {
  if (snapshot === null) return 'stale';
  if (sheet.kind === 'step') {
    if (snapshot.pair !== sheet.on.pair) return 'stale';
    if (movedSince(sheet.on, snapshot.display)) return 'movedOn';
    if (snapshot.card !== null) return 'stale';
  }
  return staleByAsk(sheet.kind, snapshot) ? 'stale' : 'stays';
}

/**
 * Whether the match moved on (ruling 306, plan ruling P1): another link's event came in, or a queued tap of this phone's went.
 * This phone's own events coming in are no such move: a board whose answer was lost and the Undo waiting on it are left out
 * of the fold, and enter it together when the answer comes.
 */
const movedSince = (on: OpenedOn, { moves, own }: CarromDisplay): boolean =>
  moves - own !== on.moves - on.own || own < on.own;

/** Closes a step the match moved on under, and says so once. */
function useMovedOn(
  overtaken: StepSheet | null,
  cancel: () => void,
  { movedOn }: CarromSheetDriver,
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

/** What the match can refuse to open: a square's coins and More's rows, in play only, and the question's Discard. */
function useOpens({ setSheet, latest, justShown }: Held) {
  const step = useCallback(
    (flow: CarromFlow) => {
      const snapshot = latest.current;
      // A card or the question needs no check here: `placeOf` closes the step before it is drawn.
      if (snapshot === null || snapshot.display.phase !== 'live') return;
      const { pair, display } = snapshot;
      const on: OpenedOn = { pair, moves: display.moves, own: display.own };
      setSheet((now) => now ?? { kind: 'step', flow, on });
    },
    [setSheet, latest],
  );
  const board = useCallback((winner: PadSide) => step({ step: 'coins', winner }), [step]);
  const more = useCallback(() => step({ step: 'more' }), [step]);
  // Discard asks again before it deletes: quiet in the bounce window of the question appearing.
  const askDiscard = useCallback(() => {
    if (!justShown()) setSheet(DISCARD);
  }, [justShown, setSheet]);
  return useMemo(() => ({ board, more, askDiscard }), [board, more, askDiscard]);
}

/**
 * A choice on the step open: the next step, or the one tap it records. None in the bounce window of the step appearing (the
 * second touch of a double tap), nor on a match that has moved on, though the sheet is not yet drawn closed.
 */
function useChoose({ sheet, setSheet, latest, record, justShown, driver }: Held) {
  return useCallback(
    (id: string) => {
      const snapshot = latest.current;
      if (sheet?.kind !== 'step' || snapshot === null || justShown()) return;
      if (placeOf(sheet, snapshot) !== 'stays') return;
      const move = carromChoose(sheet.flow, id, snapshot.display);
      if (move.kind === 'flow') {
        // Only from the step it was chosen on: a second choice before the next step is drawn changes nothing.
        setSheet((now) => (now === sheet ? { ...sheet, flow: move.flow } : now));
      } else if (move.kind === 'tap') {
        setSheet(null);
        record(move.tap.kind, () => driver.tap(move.tap));
      }
    },
    [sheet, setSheet, latest, record, justShown, driver],
  );
}

/** Android Back: a step back, and closed from the first (plan ruling P6). It never records. */
function useBack(sheet: Sheet, setSheet: Held['setSheet']) {
  return useCallback(() => {
    const flow = sheet?.kind === 'step' ? carromBack(sheet.flow) : null;
    setSheet(sheet?.kind === 'step' && flow !== null ? { ...sheet, flow } : null);
  }, [sheet, setSheet]);
}

// ---------------------------------------------------------------------------------------------------------------
// What is drawn
// ---------------------------------------------------------------------------------------------------------------

/**
 * The queen step's notes, which cost the engine three folds: worked out as the step opens and when the match changes (a new
 * fold brings a new `queenNotes`), never on another render. A fault is told once for its cause.
 */
function useQueenNotes(
  sheet: Sheet,
  snapshot: CarromSheetSnapshot | null,
  { previewFault }: CarromSheetDriver,
): CarromQueenNotes | null {
  const flow = sheet?.kind === 'step' && sheet.flow.step === 'queen' ? sheet.flow : null;
  const queenNotes = snapshot?.display.queenNotes;
  const notes = useMemo(
    () => (flow === null || !queenNotes ? null : queenNotes(flow.winner, flow.coins)),
    [flow, queenNotes],
  );
  const told = useRef(new Set<string>());
  const fault = notes?.fault ?? null;
  useEffect(() => {
    if (fault === null || told.current.has(fault)) return;
    told.current.add(fault);
    previewFault(fault);
  }, [fault, previewFault]);
  return notes;
}

/** The step on screen a double tap can reach, by name. Not History: its one button is not under its icon. */
function guardedStep(sheet: Sheet, view: CarromSheetView | null): string | null {
  if (view === null || view.kind === 'history') return null;
  return view.kind === 'step' && sheet?.kind === 'step' ? sheet.flow.step : view.kind;
}

function sheetView(
  sheet: Sheet,
  snapshot: CarromSheetSnapshot | null,
  notes: CarromQueenNotes | null,
): CarromSheetView | null {
  if (snapshot === null) return null;
  // The reconnect question stands over everything while it stands, and its confirm over it, a card or none.
  const asked = askedView(sheet?.kind, snapshot);
  if (asked !== null) return asked;
  const { display, history } = snapshot;
  switch (sheet?.kind) {
    case 'step':
      return { kind: 'step', sheet: carromStep(sheet.flow, display, notes) };
    case 'details':
      return { kind: 'details', details: carromDetails(display) };
    case 'history':
      return { kind: 'history', groups: history };
    default:
      return null;
  }
}
