import { memo, useMemo } from 'react';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { useClockTick } from '@/hooks/useClockTick';
import { useT } from '@/hooks/useLanguage';
import type { PeriodPadActions } from '@/hooks/usePeriodMatch';
import type { PeriodSheetView } from '@/hooks/usePeriodSheets';
import { AskSheet } from '@/ui/components/AskSheet';
import { ClockCorrectSheet, type ClockCorrectWords } from '@/ui/components/ClockCorrectSheet';
import {
  DiscardAsk,
  MatchDetailsView,
  MatchHistory,
  StepSheetView,
} from '@/ui/components/PadSheets';

type SheetProps = {
  readonly copy: PeriodSport['copy'];
  readonly sheet: PeriodSheetView | null;
  /** Whether the clock runs: More's rows and Correct's time move with it. */
  readonly running: boolean;
  readonly actions: PeriodPadActions;
};

/**
 * The sheet over the pad of a sport played in periods (S2-8 design §6.3); the hook knows which is open and what each of
 * its buttons means. It names no sport.
 */
export const PeriodPadSheet = memo(function PeriodPadSheet(props: SheetProps) {
  const { copy, sheet, running, actions } = props;
  if (sheet === null) return null;
  switch (sheet.kind) {
    case 'step':
      return (
        <StepSheetView
          sheet={sheet.sheet}
          onChoose={actions.choose}
          onCancel={actions.cancelSheet}
        />
      );
    case 'more':
      return <MoreView rows={sheet.rows} running={running} actions={actions} />;
    case 'correct':
      return <CorrectView copy={copy} now={sheet.now} running={running} actions={actions} />;
    case 'details':
      return <MatchDetailsView details={sheet.details} onClose={actions.dismiss} />;
    case 'history':
      return <MatchHistory groups={sheet.groups} onClose={actions.dismiss} />;
    case 'ask':
      return (
        <AskSheet
          ask={sheet.ask}
          onSend={actions.sendTaps}
          onDiscard={actions.askDiscard}
          onLeave={actions.home}
        />
      );
    case 'discard':
      return (
        <DiscardAsk
          queued={sheet.ask.queued}
          onKeep={actions.dismiss}
          onDiscard={actions.confirmDiscard}
        />
      );
  }
});

type Ticking<Kind extends PeriodSheetView['kind']> = Pick<SheetProps, 'running' | 'actions'> &
  Omit<Extract<PeriodSheetView, { kind: Kind }>, 'kind'>;

/** More: End early's rows go as their suspensions end, so it asks for its rows again each second. */
const MoreView = memo(function MoreView({ rows, running, actions }: Ticking<'more'>) {
  useClockTick(running);
  return <StepSheetView sheet={rows()} onChoose={actions.choose} onCancel={actions.cancelSheet} />;
});

/** Correct (design §6.4): the time it will be set to runs on with the clock while the sheet is open. */
const CorrectView = memo(function CorrectView({
  copy,
  now,
  running,
  actions,
}: Ticking<'correct'> & Pick<SheetProps, 'copy'>) {
  const { t } = useT();
  const words = useCorrectWords(copy);
  useClockTick(running);
  const { time, atFloor, earlier, floorTime } = now();
  return (
    <ClockCorrectSheet
      time={time}
      atFloor={atFloor}
      earlier={earlier}
      floorLine={t(`scoring.${copy}.correct.floor`, { time: floorTime })}
      words={words}
      onStep={actions.step}
      onSet={actions.set}
      onCancel={actions.cancelSheet}
    />
  );
});

/** Correct's words in the operator's language: the title, Set and the four steppers. */
function useCorrectWords(copy: PeriodSport['copy']): ClockCorrectWords {
  const { t } = useT();
  return useMemo<ClockCorrectWords>(
    () => ({
      title: t(`scoring.${copy}.correct.title`),
      set: t(`scoring.${copy}.correct.set`),
      steps: {
        [-60]: t(`scoring.${copy}.correct.back60`),
        [-10]: t(`scoring.${copy}.correct.back10`),
        10: t(`scoring.${copy}.correct.fwd10`),
        60: t(`scoring.${copy}.correct.fwd60`),
      },
    }),
    [t, copy],
  );
}
