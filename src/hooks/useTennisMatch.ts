import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { refusalLine, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide, PadView } from '@/domain/scoring/padView';
import type { MatchPad } from '@/domain/scoring/scoringMatchView';
import type { HalfFlash } from '@/domain/scoring/tapFlash';
import { tennisPeopleOf, violationDone, type TennisPeople } from '@/domain/scoring/tennisSanction';
import { tennisSport } from '@/domain/scoring/tennisSport';
import { chipOf, chipTools, type TennisPointKind } from '@/domain/scoring/tennisPointDetails';
import type { TennisDisplay, TennisPadKey, TennisTypes } from '@/domain/scoring/tennisTypes';
import type { PadActions, PadScreenModel, ScoringMatch } from '@/hooks/padScreenModel';
import type { RunnerSnapshot, ScoringRunner } from '@/hooks/scoringRunner';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useAskActions, useClosedByDeadLink, usePeopleSheet } from '@/hooks/usePadMatchParts';
import { useGuardedTool, useSettle, useTaps, type PadTapDriver } from '@/hooks/usePadTaps';
import { useTossStart, useUndoWithToss } from '@/hooks/usePadToss';
import { usePointCallFault } from '@/hooks/usePointCallFault';
import type { Ports } from '@/hooks/usePorts';
import { useLinks, useScoringMatch, useSender, type MatchSender } from '@/hooks/useScoringMatch';
import { useBackToHome } from '@/hooks/useStreamLinks';
import { useTennisPointDetails, type TennisPointDetails } from '@/hooks/useTennisPointDetails';
import {
  useTennisSheets,
  type TennisSheetDriver,
  type TennisSheetSnapshot,
  type TennisSheetView,
} from '@/hooks/useTennisSheets';
import type { MessageKey } from '@/i18n/messages';

/**
 * A tennis match on the pad screen (S2-7 Task 9): the generic match (`useScoringMatch`) with tennis's pad hook, as
 * `useVolleyballMatch` is volleyball's. What is tennis's here: a half is a point, and Start asks who serves first (ruling 233)
 * and queues the toss before the start; Violation, Break, Award game and Set score open sheets (`useTennisSheets`), and a sheet that lists
 * people asks the match to read its teams again; a violation's consequence (the point or the game the scorer taps next) is
 * said in the last-tap line (ruling 218). There is no ending prompt: the organiser's endings are the web's (ruling 225).
 */

/** Tennis's own buttons, beside every pad's (`PadActions`). */
export type TennisPadActions = PadActions & {
  /** A choice on the sheet open: a side, a level, a player, a kind or a confirm. */
  readonly choose: (id: string) => void;
  /** Back from a step of a sheet to the step before; from its first step, it closes. */
  readonly back: () => void;
  /** Set score's Save: the games, then (for a tie-break set) the tie-break's points. */
  readonly saveScore: (first: string, second: string) => void;
  /** The Start screen: the pick of who serves first (ruling 233), then Start match, which queues the toss before the start. */
  readonly pickServer: (side: PadSide) => void;
  readonly start: () => void;
  /** The match's "Point details" switch, in Match details (ruling 234). */
  readonly togglePointDetails: () => void;
  /** The reconnect question (owner ruling 43): Send my taps, Discard them (which asks again) and its confirm's Discard. */
  readonly sendTaps: () => void;
  readonly askDiscard: () => void;
  readonly confirmDiscard: () => void;
};

/** What the tennis pad screen is drawn from. */
export type TennisPadModel = PadScreenModel<TennisPadKey, TennisSheetView> & {
  /** The Start screen's pick of who serves first; none until the scorer picks, and none once the match starts. */
  readonly toss: PadSide | null;
  /** The match's "Point details" switch (ruling 234): on, a point is held for its chips, which stand in the tools' place. */
  readonly pointDetails: boolean;
  readonly actions: TennisPadActions;
};

export function useTennisMatch(fixtureId: string): ScoringMatch<TennisPadModel> {
  return useScoringMatch(fixtureId, tennisSport, useTennisPad);
}

type PadFacts = MatchPad<TennisTypes>;
type Sender = MatchSender<TennisTypes>;

function useTennisPad(
  ports: Ports,
  runner: ScoringRunner | null,
  pad: PadFacts | null,
): TennisPadModel | null {
  const sender = useSender<TennisTypes>(ports, runner);
  usePointCallFault(ports.logger, pad?.display.callFault);
  const [flash, setFlash] = useState<HalfFlash>(null);
  const [cardNote, setCardNote] = useState<MessageKey | null>(null);
  const settle = useSettle(sender.say);
  const undoStart = useUndoWithToss(
    sender,
    {
      startIsLast: pad?.display.lastTap?.kind === 'start',
      notStarted: pad?.display.phase === 'notStarted',
    },
    ports.logger,
  );
  const details = useTennisPointDetails(ports, runner);
  const rally = usePoint(sender, details, pad?.display);
  const driver = useMemo<PadTapDriver>(() => ({ rally, undo: undoStart }), [rally, undoStart]);
  const taps = useTaps(driver, settle, sender.say, setFlash);
  const people = usePeople(runner);
  const sheets = useSheets(ports, runner, sender, taps.opening, pad, people);
  const actions = useActions({
    sender,
    runner,
    pad,
    taps,
    sheets,
    setCardNote,
    details,
    logger: ports.logger,
  });
  useBackCloses(sheets.open, sheets.back);
  const { chips } = details;
  const view = useMemo(
    () => (pad === null ? null : withChips(withViolationNote(pad.view, pad.display), chips)),
    [pad, chips],
  );
  return useMemo(
    () =>
      pad === null || view === null
        ? null
        : {
            kind: 'pad',
            view,
            sheet: sheets.view,
            line: pad.line,
            cardNote,
            flash,
            toss: pad.toss,
            pointDetails: details.on,
            actions,
          },
    [pad, view, sheets.view, cardNote, flash, actions, details.on],
  );
}

/**
 * A point to the side: with the Point details switch on (ruling 234), held for its chips, which are judged on the view the
 * point was made on (`pointed`: who served it); off, `{by}` alone, sent at once (ruling 217).
 */
function usePoint(
  sender: Sender,
  details: TennisPointDetails,
  display: TennisDisplay | undefined,
): (side: PadSide) => PadOutcome {
  const { on, pointed } = details;
  return useCallback(
    (side: PadSide) => {
      const outcome = sender.tap({ kind: 'point', side, details: on });
      if (outcome.ok && display !== undefined) pointed(side, display);
      return outcome;
    },
    [sender, on, pointed, display],
  );
}

/** While a point is held for its chips, they stand in the tools' place, sharing the row (no fixed slots). */
function withChips(
  view: PadView<TennisPadKey>,
  chips: readonly TennisPointKind[] | null,
): PadView<TennisPadKey> {
  if (chips === null) return view;
  const { toolSlots: _slots, ...rest } = view;
  return { ...rest, tools: chipTools(chips) };
}

/**
 * After a violation whose consequence is the scorer's to tap (a point penalty gives the other side the point, a game
 * penalty the game: ruling 218), that line stands in the last tap's place; a warning says nothing more than the tap did.
 */
function withViolationNote(
  view: PadView<TennisPadKey>,
  display: TennisDisplay,
): PadView<TennisPadKey> {
  const last = display.lastTap;
  if (
    last === null ||
    last.kind !== 'violation' ||
    last.level === 'default' ||
    view.lastTap === null
  )
    return view;
  const text = violationDone(last.level, last.side, display);
  return text === null ? view : { ...view, lastTap: { ...view.lastTap, text } };
}

const NOBODY: TennisPeople = { first: [], second: [] };

/** The people the sheets list: the bootstrap's team sheets as the match holds them now, read again when a sheet asks. */
function usePeople(runner: ScoringRunner | null): TennisPeople {
  const snapshot = useSyncExternalStore(
    runner?.subscribe ?? noSubscribe,
    runner?.snapshot ?? loading,
  );
  const bootstrap = snapshot.kind === 'ready' ? snapshot.state.bootstrap : null;
  return useMemo(() => (bootstrap === null ? NOBODY : tennisPeopleOf(bootstrap)), [bootstrap]);
}

const noSubscribe = (): (() => void) => () => undefined;
const LOADING: RunnerSnapshot = { kind: 'loading' };
const loading = (): RunnerSnapshot => LOADING;

/**
 * The sheets over the pad: what each button asks of the match, as taps (a violation, an award, a break, a set's score).
 * Closed at once when the link dies, since the bad-link card then shows. A sheet another scorer's point overtook says one
 * line and the record one (never silent: AGENTS §10, failure class 3).
 */
function useSheets(
  ports: Ports,
  runner: ScoringRunner | null,
  sender: Sender,
  opening: ReturnType<typeof useTaps>['opening'],
  pad: PadFacts | null,
  people: TennisPeople,
) {
  const { tap, say } = sender;
  const peopleSheet = usePeopleSheet(runner);
  const { logger } = ports;
  const driver = useMemo<TennisSheetDriver>(
    () => ({
      peopleSheet,
      violation: tap,
      award: tap,
      interruption: tap,
      setScore: (first, second, tb) => tap({ kind: 'setScore', first, second, tb }),
      movedOn: (sheet) => {
        say(refusalLine('scoring.refusal.notCounted'));
        logger.warn('scoring.sheet-dropped', { reason: 'moved-on', sheet });
      },
    }),
    [peopleSheet, tap, say, logger],
  );
  const refuseScore = useCallback(
    () => say(refusalLine('scoring.tennis.refusal.invalidScore')),
    [say],
  );
  const snapshot = useMemo<TennisSheetSnapshot | null>(
    () =>
      pad === null
        ? null
        : { display: pad.display, history: pad.history, card: pad.view.card, ask: pad.ask, people },
    [pad, people],
  );
  const sheets = useTennisSheets(driver, snapshot, opening, refuseScore);
  useClosedByDeadLink(pad?.view, sheets.open, sheets.cancel);
  return sheets;
}

type Parts = {
  readonly sender: Sender;
  readonly runner: ScoringRunner | null;
  readonly pad: PadFacts | null;
  readonly taps: ReturnType<typeof useTaps>;
  readonly sheets: ReturnType<typeof useSheets>;
  readonly setCardNote: (note: MessageKey | null) => void;
  readonly details: TennisPointDetails;
  readonly logger: Ports['logger'];
};

function useActions(parts: Parts): TennisPadActions {
  const { taps, sheets, sender, runner, pad, details, logger } = parts;
  const home = useBackToHome();
  const { pickServer, start } = useTossStart(
    runner,
    sender,
    { toss: pad?.toss ?? null, needsToss: pad?.view.start?.needsToss ?? false },
    taps.opening,
    logger,
  );
  const asked = useAskActions(
    sender.answer,
    taps.opening,
    sheets.justShown,
    sheets.actions.askDiscard,
  );
  const links = useLinks(runner, parts.setCardNote);
  const open = useToolOrChip(sheets.actions.tool, details.chip);
  const tool = useGuardedTool(taps.secondTouch, open);
  const togglePointDetails = details.toggle;
  const { tapHalf, undo } = taps;
  return useMemo(
    () => ({
      home,
      tapHalf,
      undo,
      ...sheets.actions,
      tool,
      ...asked,
      ...links,
      pickServer,
      start,
      togglePointDetails,
    }),
    [
      home,
      tapHalf,
      undo,
      tool,
      sheets.actions,
      asked,
      links,
      pickServer,
      start,
      togglePointDetails,
    ],
  );
}

/** A tool in the row: a chip tags the held point (ruling 234); any other opens its sheet. */
function useToolOrChip(
  open: (id: string) => void,
  chip: (kind: TennisPointKind) => void,
): (id: string) => void {
  return useCallback(
    (id: string) => {
      const kind = chipOf(id);
      if (kind === null) open(id);
      else chip(kind);
    },
    [open, chip],
  );
}
