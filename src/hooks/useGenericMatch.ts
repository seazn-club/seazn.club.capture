import { useCallback, useMemo, useState } from 'react';
import { END_TOOL, genericBoard, MORE_TOOL, type GenericBoard } from '@/domain/scoring/genericPad';
import { genericSport } from '@/domain/scoring/genericSport';
import type { GenericPadKey, GenericTypes, GenericWinner } from '@/domain/scoring/genericTypes';
import { refusalLine, refusing, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide, PadText } from '@/domain/scoring/padView';
import type { MatchPad } from '@/domain/scoring/scoringMatchView';
import type { HalfFlash } from '@/domain/scoring/tapFlash';
import type { PadActions, PadScreenModel, ScoringMatch } from '@/hooks/padScreenModel';
import type { ScoringRunner } from '@/hooks/scoringRunner';
import { useBackCloses } from '@/hooks/useBackCloses';
import {
  useGenericSheets,
  type GenericSheetDriver,
  type GenericSheetSnapshot,
  type GenericSheetView,
} from '@/hooks/useGenericSheets';
import {
  useAskActions,
  useClosedByDeadLink,
  useClosedInBackground,
  useStartActions,
} from '@/hooks/usePadMatchParts';
import {
  useGuardedTool,
  useSettle,
  useTaps,
  type Opening,
  type PadTapDriver,
} from '@/hooks/usePadTaps';
import type { Ports } from '@/hooks/usePorts';
import { useLinks, useScoringMatch, useSender, type MatchSender } from '@/hooks/useScoringMatch';
import { useBackToHome } from '@/hooks/useStreamLinks';
import type { MessageKey } from '@/i18n/messages';

/**
 * A match of the engine's `generic` sport on the pad screen (S2-10 plan Task 8): the match runtime (`useScoringMatch`) with
 * generic's pad hook, as every sport has its own. What is generic's here: a key adds its points at once, End match is a hold
 * that carries the tally it began at, and a win/loss choice and More open a sheet (`useGenericSheets`).
 */

/** Generic's own buttons, beside every pad's (`PadActions`). `tapHalf` is a square: it adds 1. */
export type GenericPadActions = PadActions & {
  /** A key under a square: +2, +3 or +5. */
  readonly key: (side: PadSide, points: number) => void;
  /** An answer to Who won?: it opens the confirm. */
  readonly pick: (id: GenericWinner) => void;
  /** A choice on the step open. */
  readonly choose: (id: string) => void;
  /** The typed final score, as typed, and why two numbers are no result here. */
  readonly saveFinal: (first: string, second: string) => void;
  readonly finalRefusal: (first: number, second: number) => PadText<GenericPadKey> | null;
  /** Back from a step to the one before; from the first it closes. */
  readonly back: () => void;
  /** The Start screen: nothing to pick, so `pickServer` is the kit's only, then Start match. */
  readonly pickServer: (side: PadSide) => void;
  readonly start: () => void;
  /** The reconnect question (owner ruling 43): Send my taps, Discard them (which asks again) and its confirm's Discard. */
  readonly sendTaps: () => void;
  readonly askDiscard: () => void;
  readonly confirmDiscard: () => void;
};

/** What the generic pad screen is drawn from. */
export type GenericPadModel = PadScreenModel<GenericPadKey, GenericSheetView> & {
  readonly board: GenericBoard;
  /** Decided or ended by the organiser. */
  readonly over: boolean;
  /** There is no serve to pick (ruling 326). */
  readonly toss: null;
  readonly actions: GenericPadActions;
};

export function useGenericMatch(fixtureId: string): ScoringMatch<GenericPadModel> {
  return useScoringMatch(fixtureId, genericSport, useGenericPad);
}

type PadFacts = MatchPad<GenericTypes>;
type Sender = MatchSender<GenericTypes>;

const NOT_NOW: PadOutcome = refusing('notNow');
/** A square is a point under its own name (`usePressing`), never the kit's one-a-side rally. */
const noRally = (): PadOutcome => NOT_NOW;

function useGenericPad(
  ports: Ports,
  runner: ScoringRunner | null,
  pad: PadFacts | null,
): GenericPadModel | null {
  const sender = useSender<GenericTypes>(ports, runner);
  const [cardNote, setCardNote] = useState<MessageKey | null>(null);
  const [flash, setFlash] = useState<HalfFlash>(null);
  const driver = useMemo<PadTapDriver>(() => ({ rally: noRally, undo: sender.undo }), [sender]);
  const taps = useTaps(driver, useSettle(sender.say), sender.say, setFlash);
  const sheets = useSheets(ports, sender, taps, pad);
  // The card the pad shows, the runtime's included: under any, nothing takes a tap.
  const board = useMemo(
    () => (pad === null ? null : genericBoard(pad.display, pad.view.card)),
    [pad],
  );
  const actions = useActions({ sender, runner, pad, board, taps, sheets, setCardNote });
  useBackCloses(sheets.open, sheets.actions.back);
  return useMemo(
    () =>
      pad === null || board === null
        ? null
        : {
            kind: 'pad',
            view: pad.view,
            sheet: sheets.view,
            line: pad.line,
            cardNote,
            flash,
            board,
            over: genericSport.decided(pad.display),
            toss: null,
            actions,
          },
    [pad, board, sheets.view, cardNote, flash, actions],
  );
}

type Taps = ReturnType<typeof useTaps>;

/** The sheets over the pad: closed at once when the link dies, since the bad-link card then shows, or the app leaves. */
function useSheets(
  { logger }: Ports,
  { tap, say }: Sender,
  { opening: record, arm }: Taps,
  pad: PadFacts | null,
) {
  const driver = useMemo<GenericSheetDriver>(
    () => ({
      tap,
      movedOn: (kind) => {
        say(refusalLine('scoring.refusal.notCounted'));
        logger.warn('scoring.sheet-dropped', { reason: 'moved-on', kind });
      },
    }),
    [tap, say, logger],
  );
  const snapshot = useMemo<GenericSheetSnapshot | null>(() => {
    if (pad === null) return null;
    const { display, pair, history, ask, view } = pad;
    return { display, pair, history, ask, card: view.card };
  }, [pad]);
  const sheets = useGenericSheets({ driver, snapshot, record, arm });
  useClosedByDeadLink(pad?.view, sheets.open, sheets.cancel);
  useClosedInBackground(sheets.open, sheets.cancel);
  return sheets;
}

type ActionParts = {
  readonly sender: Sender;
  readonly runner: ScoringRunner | null;
  readonly pad: PadFacts | null;
  readonly board: GenericBoard | null;
  readonly taps: Taps;
  readonly sheets: ReturnType<typeof useSheets>;
  readonly setCardNote: (note: MessageKey | null) => void;
};

function useActions(parts: ActionParts): GenericPadActions {
  const { sender, runner, taps, sheets, setCardNote } = parts;
  const { opening, undo } = taps;
  const { tap } = sender;
  const home = useBackToHome();
  const startWith = useCallback(() => tap({ kind: 'start' }), [tap]);
  // The literal `false`: no serve to pick, so Start match starts at once (ruling 326).
  const starting = useStartActions(runner, null, startWith, opening, false);
  const answering = useAnswering(taps, sender);
  const asked = useAskActions(sender.answer, answering, sheets.justShown, sheets.opens.askDiscard);
  const links = useLinks(runner, setCardNote);
  const pressing = usePressing(parts);
  const sheet = sheets.actions;
  return useMemo(
    () => ({ home, undo, ...sheet, ...pressing, ...starting, ...asked, ...links }),
    [home, undo, sheet, pressing, starting, asked, links],
  );
}

/**
 * The question's answers through the bounce memory, as `opening` takes them, but the line is cleared before the answer and
 * not after it: Send may itself withdraw the End match held at another score, and its words must stand (ruling 346).
 */
function useAnswering({ bounced, arm }: Taps, { say }: Sender): Opening {
  return useCallback(
    (tap, make) => {
      if (bounced(tap)) return false;
      say(null);
      const { ok } = make();
      if (ok) arm(tap);
      return ok;
    },
    [bounced, arm, say],
  );
}

/** End match in the bounce memory: the board goes with it, and a second touch must not reach Undo. */
const END_TAP = 'end';

/** The keys, the choices and the tools: what each does on the pad as it was drawn when the finger went down. */
function usePressing({ sender: { tap }, pad, board, taps, sheets }: ActionParts) {
  const { point, opening, secondTouch } = taps;
  const { more, confirm } = sheets.opens;
  // One name a side and key: the same key inside the window counts once, another key counts (ruling 325).
  const key = useCallback(
    (side: PadSide, points: number) =>
      point(`${side}+${points}`, side, () => tap({ kind: 'points', side, points })),
    [point, tap],
  );
  const tapHalf = useCallback((side: PadSide) => key(side, 1), [key]);
  const pick = useCallback(
    (id: GenericWinner) => {
      const taken =
        board?.mode === 'winLoss' && board.choices.some((c) => c.id === id && c.enabled);
      if (taken && !secondTouch()) confirm(id);
    },
    [board, secondTouch, confirm],
  );
  const open = useCallback(
    (id: string) => {
      if (!pad?.view.tools.some((each) => each.id === id && each.enabled)) return;
      if (id === MORE_TOOL) more();
      // The tally in this render: the hold keeps the callback it was pressed on (`useHold`), so `at` is the score under the
      // finger as the hold began, and a score that moved since is refused (plan ruling P4).
      if (id === END_TOOL) opening(END_TAP, () => tap({ kind: 'end', at: pad.display.score }));
    },
    [pad, more, opening, tap],
  );
  const tool = useGuardedTool(secondTouch, open);
  return useMemo(() => ({ tapHalf, key, pick, tool }), [tapHalf, key, pick, tool]);
}
