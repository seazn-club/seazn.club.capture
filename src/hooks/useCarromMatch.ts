import { useCallback, useMemo, useState } from 'react';
import { carromBoard, MORE_TOOL, type CarromBoard } from '@/domain/scoring/carromPad';
import { carromSport } from '@/domain/scoring/carromSport';
import type { CarromPadKey, CarromTypes } from '@/domain/scoring/carromTypes';
import { refusalLine, refusing, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide } from '@/domain/scoring/padView';
import type { MatchPad } from '@/domain/scoring/scoringMatchView';
import type { PadActions, PadScreenModel, ScoringMatch } from '@/hooks/padScreenModel';
import type { ScoringRunner } from '@/hooks/scoringRunner';
import { useBackCloses } from '@/hooks/useBackCloses';
import {
  useCarromSheets,
  type CarromSheetDriver,
  type CarromSheetSnapshot,
  type CarromSheetView,
} from '@/hooks/useCarromSheets';
import {
  useAskActions,
  useClosedByDeadLink,
  useClosedInBackground,
} from '@/hooks/usePadMatchParts';
import { useGuardedTool, useSettle, useTaps, type PadTapDriver } from '@/hooks/usePadTaps';
import { useTossStart, useUndoWithToss } from '@/hooks/usePadToss';
import type { Ports } from '@/hooks/usePorts';
import { useLinks, useScoringMatch, useSender, type MatchSender } from '@/hooks/useScoringMatch';
import { useBackToHome } from '@/hooks/useStreamLinks';
import type { MessageKey } from '@/i18n/messages';

/**
 * A carrom match on the pad screen (S2-9 plan Task 8): the generic match (`useScoringMatch`) with carrom's pad hook, as
 * `useTennisMatch` is tennis's. What is carrom's here: a square opens the coins sheet and records nothing itself, More opens
 * the umpire's adjustment (`useCarromSheets`), and Start asks who breaks first and queues the toss before the start.
 */

/** Carrom's own buttons, beside every pad's (`PadActions`). `tapHalf` is a square: it opens the coins sheet. */
export type CarromPadActions = PadActions & {
  /** A choice on the step open: a number, a row or a reason. */
  readonly choose: (id: string) => void;
  /** Back from a step to the one before; from the first it closes. */
  readonly back: () => void;
  /** The Start screen: the pick of who breaks first, then Start match. */
  readonly pickServer: (side: PadSide) => void;
  readonly start: () => void;
  /** The reconnect question (owner ruling 43): Send my taps, Discard them (which asks again) and its confirm's Discard. */
  readonly sendTaps: () => void;
  readonly askDiscard: () => void;
  readonly confirmDiscard: () => void;
};

/** What the carrom pad screen is drawn from. */
export type CarromPadModel = PadScreenModel<CarromPadKey, CarromSheetView> & {
  readonly board: CarromBoard;
  /** Decided or ended by the organiser: the card and the squares then scroll together (plan ruling P7). */
  readonly over: boolean;
  /** The Start screen's pick of who breaks first; none until the scorer picks, and none once the match starts. */
  readonly toss: PadSide | null;
  readonly actions: CarromPadActions;
};

export function useCarromMatch(fixtureId: string): ScoringMatch<CarromPadModel> {
  return useScoringMatch(fixtureId, carromSport, useCarromPad);
}

type PadFacts = MatchPad<CarromTypes>;
type Sender = MatchSender<CarromTypes>;

/** No half flashes and none records: a square only opens its sheet. */
const ignoreFlash = (): void => undefined;
const NOT_NOW: PadOutcome = refusing('notNow');
const noRally = (): PadOutcome => NOT_NOW;

function useCarromPad(
  ports: Ports,
  runner: ScoringRunner | null,
  pad: PadFacts | null,
): CarromPadModel | null {
  const sender = useSender<CarromTypes>(ports, runner);
  const [cardNote, setCardNote] = useState<MessageKey | null>(null);
  const taps = useCarromTaps(ports, sender, pad);
  const sheets = useSheets(ports, sender, taps, pad);
  const actions = useActions({ ports, sender, runner, pad, taps, sheets, setCardNote });
  useBackCloses(sheets.open, sheets.actions.back);
  return useMemo(
    () =>
      pad === null
        ? null
        : {
            kind: 'pad',
            view: pad.view,
            sheet: sheets.view,
            line: pad.line,
            cardNote,
            flash: null,
            // The card the pad shows, the runtime's included: under any, no square takes a tap.
            board: carromBoard(pad.display, pad.view.card),
            over: carromSport.decided(pad.display),
            toss: pad.toss,
            actions,
          },
    [pad, sheets.view, cardNote, actions],
  );
}

/** The bounce memory, over an Undo that takes this phone's toss with its start (ruling 303). */
function useCarromTaps({ logger }: Ports, sender: Sender, pad: PadFacts | null) {
  // Both false while there is no display.
  const stands = {
    startIsLast: pad?.display.lastTap?.kind === 'start',
    notStarted: pad?.display.phase === 'notStarted',
  };
  const undo = useUndoWithToss(sender, stands, logger);
  const driver = useMemo<PadTapDriver>(() => ({ rally: noRally, undo }), [undo]);
  return useTaps(driver, useSettle(sender.say), sender.say, ignoreFlash);
}

type Taps = ReturnType<typeof useCarromTaps>;

/** The sheets over the pad: closed at once when the link dies, since the bad-link card then shows, or the app leaves. */
function useSheets(
  { logger }: Ports,
  { tap, say }: Sender,
  { opening: record, arm }: Taps,
  pad: PadFacts | null,
) {
  const driver = useMemo<CarromSheetDriver>(
    () => ({
      tap,
      movedOn: (sheet) => {
        say(refusalLine('scoring.refusal.notCounted'));
        logger.warn('scoring.sheet-dropped', { reason: 'moved-on', sheet });
      },
      previewFault: (cause) => logger.warn('scoring.carrom.preview-fault', { cause }),
    }),
    [tap, say, logger],
  );
  const snapshot = useMemo<CarromSheetSnapshot | null>(() => {
    if (pad === null) return null;
    const { display, pair, history, ask, view } = pad;
    return { display, pair, history, ask, card: view.card };
  }, [pad]);
  const sheets = useCarromSheets({ driver, snapshot, record, arm });
  useClosedByDeadLink(pad?.view, sheets.open, sheets.cancel);
  useClosedInBackground(sheets.open, sheets.cancel);
  return sheets;
}

type ActionParts = {
  readonly ports: Ports;
  readonly sender: Sender;
  readonly runner: ScoringRunner | null;
  readonly pad: PadFacts | null;
  readonly taps: Taps;
  readonly sheets: ReturnType<typeof useSheets>;
  readonly setCardNote: (note: MessageKey | null) => void;
};

function useActions(parts: ActionParts): CarromPadActions {
  const { ports, sender, runner, pad, taps, sheets, setCardNote } = parts;
  const { opening, undo } = taps;
  const { board, more, askDiscard } = sheets.opens;
  const home = useBackToHome();
  const toss = { toss: pad?.toss ?? null, needsToss: pad?.view.start?.needsToss ?? false };
  const starting = useTossStart(runner, sender, toss, opening, ports.logger);
  const asked = useAskActions(sender.answer, opening, sheets.justShown, askDiscard);
  const links = useLinks(runner, setCardNote);
  const pressing = usePressing(taps, board, more);
  const sheet = sheets.actions;
  return useMemo(
    () => ({ home, undo, ...sheet, ...pressing, ...starting, ...asked, ...links }),
    [home, undo, sheet, pressing, starting, asked, links],
  );
}

/** A square and More: neither opens on the second touch of a tap whose sheet has just left the screen. */
function usePressing({ secondTouch }: Taps, board: (winner: PadSide) => void, more: () => void) {
  const tapHalf = useCallback(
    (side: PadSide) => {
      if (!secondTouch()) board(side);
    },
    [secondTouch, board],
  );
  const open = useCallback(
    (id: string) => {
      if (id === MORE_TOOL) more();
    },
    [more],
  );
  const tool = useGuardedTool(secondTouch, open);
  return useMemo(() => ({ tapHalf, tool }), [tapHalf, tool]);
}
