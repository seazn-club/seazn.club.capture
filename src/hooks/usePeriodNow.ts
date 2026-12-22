import { useMemo } from 'react';
import type { ClockBarView } from '@/domain/scoring/clockBarView';
import type { PadSide } from '@/domain/scoring/padView';
import {
  marksNow,
  periodBoard,
  periodClockBar,
  periodMoreItems,
  strengthLine,
  type PeriodMoreItem,
} from '@/domain/scoring/periodBoard';
import type { PeriodDisplay, PeriodPadKey } from '@/domain/scoring/periodPadTypes';
import type { PeriodStepSheet } from '@/domain/scoring/periodSheetParts';
import { periodNow } from '@/domain/scoring/periodTime';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { MatchClockRead } from '@/hooks/useMatchClock';

/**
 * What the pad draws from the running clock, each a function that reads the clock when it is called and answers ready to
 * draw. The clock has two readings that are easily swapped, its own and the present moment (`periodNow`, ruling R17), so
 * neither is handed out for these: a leaf of the screen calls one on its own one-second tick, while `running`, and the
 * pad itself is never drawn again for it (AGENTS §8). The same object until the match or its clock changes.
 */
export type PeriodNow = {
  /** Whether any of these changes with time alone: a leaf ticks only while it does. */
  readonly running: boolean;
  readonly clockBar: () => ClockBarView<PeriodPadKey>;
  /** "11 v 10" under the clock, "10 v 10" with both teams short, or null while neither is. */
  readonly strength: () => string | null;
  /** A column's suspension marks, the soonest to end first, with the seconds each has left. */
  readonly marks: (side: PadSide) => ReturnType<typeof marksNow>;
  /** The More sheet, as the step sheet draws one. */
  readonly more: () => PeriodStepSheet;
};

/** More's items at the present moment: what the sheet draws, and what a choice on it is judged against. */
export const moreItemsNow = (
  sport: PeriodSport,
  display: PeriodDisplay,
  clock: MatchClockRead,
): readonly PeriodMoreItem[] =>
  periodMoreItems(sport, display, periodNow(display, clock.stampNow()));

export function usePeriodNow(
  sport: PeriodSport,
  display: PeriodDisplay | null,
  clock: MatchClockRead,
): PeriodNow | null {
  return useMemo(
    () => (display === null ? null : readingsOf(sport, display, clock)),
    [sport, display, clock],
  );
}

function readingsOf(sport: PeriodSport, display: PeriodDisplay, clock: MatchClockRead): PeriodNow {
  const present = () => periodNow(display, clock.stampNow());
  // The marks are the display's alone: a card over the pad turns the buttons off, never them.
  const [first, second] = periodBoard(sport, display, null).columns;
  return {
    running: display.clock.anchor?.running === true,
    clockBar: () => periodClockBar(sport, display, clock.readingNow()),
    strength: () => strengthLine(display, present()),
    marks: (side) => marksNow((side === 'first' ? first : second).marks, present(), display.phases),
    more: () => ({
      title: { key: `scoring.${sport.copy}.tool.more` },
      body: null,
      options: moreItemsNow(sport, display, clock).map((item) => ({ ...item, tone: 'standard' })),
    }),
  };
}
