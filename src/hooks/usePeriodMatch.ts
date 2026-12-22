import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { refusing, type PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide } from '@/domain/scoring/padView';
import { periodBoard } from '@/domain/scoring/periodBoard';
import type { ClockDelta } from '@/domain/scoring/periodCorrect';
import { PERIOD_TOOL } from '@/domain/scoring/periodPad';
import type { PeriodDisplay, PeriodPadKey, PeriodTypes } from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { resyncStep } from '@/domain/scoring/matchClockResync';
import type { MatchPad } from '@/domain/scoring/scoringMatchView';
import type { ScoringSport } from '@/domain/scoring/scoringSport';
import type { PadActions, PadScreenModel, ScoringMatch } from '@/hooks/padScreenModel';
import type { ScoringRunner } from '@/hooks/scoringRunner';
import { useBackCloses } from '@/hooks/useBackCloses';
import { useMatchClock, type MatchClockRead } from '@/hooks/useMatchClock';
import { useMatchClockResync, type ResyncWatch } from '@/hooks/useMatchClockResync';
import {
  useAskActions,
  useClosedByDeadLink,
  useClosedInBackground,
  usePeopleSheet,
  useStartActions,
} from '@/hooks/usePadMatchParts';
import { useSettle, useTaps, type PadTapDriver } from '@/hooks/usePadTaps';
import { usePeriodArm } from '@/hooks/usePeriodArm';
import { usePeriodNow, type PeriodNow } from '@/hooks/usePeriodNow';
import {
  usePeriodSheets,
  type PeriodSheetDriver,
  type PeriodSheetSnapshot,
  type PeriodSheetView,
} from '@/hooks/usePeriodSheets';
import type { Ports } from '@/hooks/usePorts';
import { useLinks, useScoringMatch, useSender, type MatchSender } from '@/hooks/useScoringMatch';
import { useBackToHome } from '@/hooks/useStreamLinks';
import type { MessageKey } from '@/i18n/messages';

/**
 * A match of a sport played in periods on the pad screen (S2-8 design §6, §7): the generic match (`useScoringMatch`) with
 * the pad hook the hockeys share, on one sport's facts. Here: the columns' buttons and More open step sheets that record
 * nothing until their last step (`usePeriodSheets`), but the corner records at once; the clock's Start and Pause; End of
 * period; the resync after a Start accepted late. No serve: Start match starts at once. It names no sport.
 */

/** The periods' own buttons, beside every pad's (`PadActions`). Correct opens from More alone. */
export type PeriodPadActions = PadActions & {
  /** Start match, with no pick; `pickServer` is the kit's unused picker. */
  readonly start: () => void;
  readonly pickServer: (side: PadSide) => void;
  /** A column's button (`goal.first`): its sheet, or its tap at once. */
  readonly column: (id: string) => void;
  /** The clock bar's Start, Pause or Resume. */
  readonly clock: () => void;
  /** A choice on the step sheet or on More, whichever is on screen. */
  readonly choose: (id: string) => void;
  /** Correct's steppers, in seconds of the face, and Set. */
  readonly step: (by: ClockDelta) => void;
  readonly set: () => void;
  /** A sheet's Cancel and dim: quiet in the bounce window of the sheet appearing, and arming it on the way out. */
  readonly cancelSheet: () => void;
  /** The reconnect question (owner ruling 43): Send my taps, Discard them (which asks again) and its confirm's Discard. */
  readonly sendTaps: () => void;
  readonly askDiscard: () => void;
  readonly confirmDiscard: () => void;
};

type Board = ReturnType<typeof periodBoard>;
type Column = Omit<Board['columns'][number], 'marks'>;
/** The board as the screen has it (`periodBoard`), with no marks: only `now.marks` knows which are over. */
export type PeriodPadBoard = Omit<Board, 'columns'> & {
  readonly columns: readonly [Column, Column];
};

/** What the pad screen of a sport played in periods is drawn from. */
export type PeriodPadModel = PadScreenModel<PeriodPadKey, PeriodSheetView> & {
  readonly display: PeriodDisplay;
  /** The two columns' buttons and the shoot-out's attempts. The marks move with the clock: `now.marks` alone has them. */
  readonly board: PeriodPadBoard;
  /** The Start screen's pick of a side: there is none to make. */
  readonly toss: PadSide | null;
  /** What moves with the clock, ready to draw. */
  readonly now: PeriodNow;
  /** The clock's own reading, in whole seconds of its period. Nothing drawn needs it: `now` has judged it already. */
  readonly readingNow: () => number;
  readonly actions: PeriodPadActions;
};

export function usePeriodMatch(
  fixtureId: string,
  facts: PeriodSport,
  sport: ScoringSport<PeriodTypes>,
): ScoringMatch<PeriodPadModel> {
  function usePad(ports: Ports, runner: ScoringRunner | null, pad: PadFacts | null) {
    return usePeriodPad(facts, ports, runner, pad);
  }
  return useScoringMatch(fixtureId, sport, usePad);
}

type PadFacts = MatchPad<PeriodTypes>;
type Sender = MatchSender<PeriodTypes>;

/**
 * The session record's lines, under the sport's prefix: a clock tap, `{action: start | pause | correct | resync |
 * resyncRefused, phase}`, and a period ended, `{phase}`, the one it ended. Never a person, a name, or a row's id, which
 * can hold a person's.
 */
const clockEvent = ({ copy }: PeriodSport) => `scoring.${copy}.clock`;
const periodEvent = ({ copy }: PeriodSport) => `scoring.${copy}.period`;

/** No half flashes and none takes a tap: the columns' buttons are the pad. */
const ignoreFlash = (): void => undefined;
const ignoreHalf = (): void => undefined;

const NOT_NOW: PadOutcome = refusing('notNow');

function usePeriodPad(
  sport: PeriodSport,
  ports: Ports,
  runner: ScoringRunner | null,
  pad: PadFacts | null,
): PeriodPadModel | null {
  const sender = useSender<PeriodTypes>(ports, runner);
  const [cardNote, setCardNote] = useState<MessageKey | null>(null);
  const clock = useMatchClock(pad?.display.clock.anchor ?? null);
  const now = usePeriodNow(sport, pad?.display ?? null, clock);
  const taps = useTaps(usePeriodDriver(sender), useSettle(sender.say), sender.say, ignoreFlash);
  useResync(sport, ports, runner, sender, pad);
  const facts = { sport, ports, sender, runner, pad, now, taps, clock };
  const sheets = useSheets(facts);
  const armed = usePeriodArm(endablePhase(pad));
  const actions = useActions({ ...facts, sheets, setCardNote, armed });
  const board = useBoard(sport, pad);
  useBackCloses(sheets.open, sheets.cancel);
  useClosedInBackground(sheets.open, sheets.cancel);
  return useMemo(
    () =>
      pad === null || now === null || board === null
        ? null
        : {
            kind: 'pad',
            view: armed ? pad.view : withPeriodOff(pad.view),
            sheet: sheets.view,
            line: pad.line,
            cardNote,
            flash: null,
            display: pad.display,
            board,
            toss: pad.toss,
            now,
            readingNow: clock.readingNow,
            actions,
          },
    [pad, now, board, sheets.view, cardNote, clock, actions, armed],
  );
}

/** The board with its marks left out, so that none can be drawn unjudged. The same object until the match changes. */
function useBoard(sport: PeriodSport, pad: PadFacts | null): PeriodPadBoard | null {
  const { display, view } = pad ?? {};
  const card = view?.card;
  return useMemo(() => {
    if (display === undefined || card === undefined) return null;
    const { columns, kicks } = periodBoard(sport, display, card);
    const bare = ({ side, actions }: Column): Column => ({ side, actions });
    return { columns: [bare(columns[0]), bare(columns[1])], kicks };
  }, [sport, display, card]);
}

/**
 * The period End of period would end now: none while the tool is not offered, unknown while the pad is loading. The arm
 * is keyed on it and not on the tool's label: two overtimes the dictionary has no word for share one.
 */
const endablePhase = (pad: PadFacts | null): string | null | undefined =>
  pad === null
    ? undefined
    : pad.view.tools.some((tool) => tool.id === PERIOD_TOOL)
      ? pad.display.enginePhase
      : null;

/** The pad with End of period offered but off, while it re-arms. */
const withPeriodOff = (view: PadFacts['view']): PadFacts['view'] => ({
  ...view,
  tools: view.tools.map((tool) => (tool.id === PERIOD_TOOL ? { ...tool, enabled: false } : tool)),
});

/** The taps the bounce memory drives: no half to tap, and Undo takes this phone's last standing tap back alone. */
function usePeriodDriver({ undo }: Sender): PadTapDriver {
  return useMemo(() => ({ rally: () => NOT_NOW, undo }), [undo]);
}

/** The resync after a Start accepted late, on the sport's clock events. */
function useResync(
  sport: PeriodSport,
  ports: Ports,
  runner: ScoringRunner | null,
  { tap }: Sender,
  pad: PadFacts | null,
): void {
  const watch = useCallback<ResyncWatch>(
    (memory, state, now) => resyncStep(memory, state, now, sport.clock),
    [sport],
  );
  const phase = pad?.display.enginePhase ?? '';
  useMatchClockResync(ports, runner, { watch, event: clockEvent(sport), tap, phase });
}

type Facts = {
  readonly sport: PeriodSport;
  readonly ports: Ports;
  readonly sender: Sender;
  readonly runner: ScoringRunner | null;
  readonly pad: PadFacts | null;
  readonly now: PeriodNow | null;
  readonly taps: ReturnType<typeof useTaps>;
  readonly clock: MatchClockRead;
};

/** The sheets over the pad, closed at once when the link dies, since the bad-link card then shows. */
function useSheets(facts: Facts) {
  const { sport, pad, now, taps, clock } = facts;
  const driver = useSheetDriver(facts);
  const snapshot = useMemo<PeriodSheetSnapshot | null>(
    () =>
      pad === null || now === null
        ? null
        : {
            display: pad.display,
            details: pad.view.details,
            history: pad.history,
            card: pad.view.card,
            ask: pad.ask,
            now,
          },
    [pad, now],
  );
  const { opening: record, arm } = taps;
  const sheets = usePeriodSheets({ sport, driver, snapshot, clock, record, arm });
  useClosedByDeadLink(pad?.view, sheets.open, sheets.cancel);
  return sheets;
}

/** What a sheet records through: a step's tap, and Correct's Set, said in the record when it is taken. */
function useSheetDriver({ sport, ports, sender, runner, pad }: Facts): PeriodSheetDriver {
  const { tap } = sender;
  const { logger } = ports;
  const peopleSheet = usePeopleSheet(runner);
  return useMemo<PeriodSheetDriver>(
    () => ({
      tap,
      peopleSheet,
      correct: (elapsed) => {
        const running = pad?.display.clock.anchor?.running === true;
        const outcome = tap({ kind: 'clock', running, elapsed });
        const phase = pad?.display.enginePhase ?? '';
        if (outcome.ok) logger.info(clockEvent(sport), { action: 'correct', phase });
        return outcome;
      },
    }),
    [sport, tap, peopleSheet, logger, pad],
  );
}

type Parts = Facts & {
  readonly sheets: ReturnType<typeof useSheets>;
  readonly setCardNote: (note: MessageKey | null) => void;
  /** End of period takes a press (`usePeriodArm`). */
  readonly armed: boolean;
};

function useActions(parts: Parts): PeriodPadActions {
  const { taps, sheets } = parts;
  const home = useBackToHome();
  const start = useStart(parts);
  const asked = useAskActions(
    parts.sender.answer,
    taps.opening,
    sheets.justShown,
    sheets.actions.askDiscard,
  );
  const links = useLinks(parts.runner, parts.setCardNote);
  const pressing = usePressing(parts);
  const sheet = useSheetActions(parts);
  return useMemo(
    () => ({ home, tapHalf: ignoreHalf, ...sheet, ...pressing, ...asked, ...links, ...start }),
    [home, sheet, pressing, asked, links, start],
  );
}

/** Undo, and what the sheets' own buttons do: a choice, Correct's steps and Set, a close, Match details and History. */
function useSheetActions({ taps, sheets }: Parts) {
  const { cancel } = sheets;
  const { undo } = taps;
  const { choose, step, set, dismiss, details, history } = sheets.actions;
  return useMemo(
    () => ({ undo, cancel, choose, step, set, dismiss, cancelSheet: dismiss, details, history }),
    [undo, cancel, choose, step, set, dismiss, details, history],
  );
}

/** Start match is a tap with no side, through the bounce memory; the kit's picker is never drawn. */
function useStart({ sender, runner, pad, taps }: Parts) {
  const { tap } = sender;
  const startWith = useCallback(() => tap({ kind: 'start' }), [tap]);
  // The literal `false` is load-bearing: it is what makes Start match start at once, with no pick (S2-3 Task 2).
  return useStartActions(runner, pad?.toss ?? null, startWith, taps.opening, false);
}

/** The opening taps' names in the bounce memory: a repeat of one counts once, and so does any tap on the heels of it. */
const COLUMN_TAP = 'column';
const CLOCK_TAP = 'clock';
const MORE_TAP = 'more';
const PERIOD_TAP = 'period';

/** More's tool cell, as the pad names it (`periodPad.ts`). */
const MORE_TOOL = 'more';

/**
 * What a column's button, the clock bar and a tool do. Each is an opening tap (`useTaps`): the second touch of a double
 * tap counts once, a corner's too, and so does any tap on the heels of a sheet's recording.
 */
function usePressing(parts: Parts) {
  const { taps, sheets, armed } = parts;
  const { opening } = taps;
  const sheetActions = sheets.actions;
  const startPause = useStartPause(parts);
  const endPeriod = useEndPeriod(parts);
  const column = useCallback(
    (id: string) => void opening(COLUMN_TAP, () => sheetActions.column(id)),
    [opening, sheetActions],
  );
  const tool = useCallback(
    (id: string) => {
      if (id === PERIOD_TOOL && armed) void opening(PERIOD_TAP, endPeriod);
      else if (id === MORE_TOOL) void opening(MORE_TAP, sheetActions.more);
    },
    [opening, endPeriod, sheetActions, armed],
  );
  return useMemo(() => ({ column, clock: startPause, tool }), [column, startPause, tool]);
}

/** Start or Pause, whichever the clock takes now, at the reading when pressed, and said in the record when taken. */
function useStartPause({ sport, ports, sender, pad, taps, clock }: Parts) {
  const { opening } = taps;
  const { tap } = sender;
  const { logger } = ports;
  const running = pad?.display.clock.anchor?.running === true;
  const phase = pad?.display.enginePhase ?? '';
  return useCallback(
    () =>
      void opening(CLOCK_TAP, () => {
        const outcome = tap({ kind: 'clock', running: !running, elapsed: clock.readingNow() });
        const action = running ? 'pause' : 'start';
        if (outcome.ok) logger.info(clockEvent(sport), { action, phase });
        return outcome;
      }),
    [sport, opening, tap, running, phase, clock, logger],
  );
}

/**
 * End of period, and the period it ended said in the record when taken. The hold acts as the pad was drawn when the
 * finger went down, 3 s ago, so what another phone moved since is read as the finger lifts (`latest`): if it ended that
 * period, this ends nothing, where a clock never started has no stamp that would say so; and the stamp is the time the
 * pad then shows, whoever paused, corrected or started the clock meanwhile.
 */
function useEndPeriod({ sport, ports, sender, pad, clock }: Parts) {
  const { tap } = sender;
  const { logger } = ports;
  const phase = pad?.display.enginePhase ?? '';
  const latest = useRef({ phase, clock });
  useEffect(() => {
    latest.current = { phase, clock };
  }, [phase, clock]);
  return useCallback((): PadOutcome => {
    const now = latest.current;
    if (now.phase !== phase) return NOT_NOW;
    const outcome = tap({ kind: 'period', stamp: now.clock.stampNow() });
    if (outcome.ok) logger.info(periodEvent(sport), { phase });
    return outcome;
  }, [sport, tap, phase, logger]);
}
