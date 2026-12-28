import { memo, useCallback } from 'react';
import type { GenericPadActions } from '@/hooks/useGenericMatch';
import type { GenericSheetView } from '@/hooks/useGenericSheets';
import { useT } from '@/hooks/useLanguage';
import { usePadText } from '@/hooks/usePadText';
import { AskSheet } from '@/ui/components/AskSheet';
import {
  DiscardAsk,
  MatchDetailsView,
  MatchHistory,
  StepSheetView,
} from '@/ui/components/PadSheets';
import { ScoreEntrySheet } from '@/ui/components/ScoreEntrySheet';

type SheetProps<View> = { readonly sheet: View; readonly actions: GenericPadActions };

type StepView = Extract<GenericSheetView, { readonly kind: 'step' }>['sheet'];
type FinalView = Extract<StepView, { readonly kind: 'final' }>;

/**
 * The sheet over either of generic's pads (S2-10 design §6.4, §6.5): More, the typed final score, the win/loss confirm,
 * Match details, History and the reconnect question. The hook knows which is open and what each choice of it means.
 */
export const GenericSheets = memo(function GenericSheets({
  sheet,
  actions,
}: SheetProps<GenericSheetView | null>) {
  if (sheet === null) return null;
  switch (sheet.kind) {
    case 'step':
      return sheet.sheet.kind === 'final' ? (
        <FinalScore sheet={sheet.sheet} actions={actions} />
      ) : (
        <StepSheetView sheet={sheet.sheet} onChoose={actions.choose} onCancel={actions.cancel} />
      );
    case 'details':
      return <MatchDetailsView details={sheet.details} onClose={actions.dismiss} />;
    case 'history':
      // A row says its score at its end (ruling 338): it wraps in full rather than lose it.
      return <MatchHistory groups={sheet.groups} onClose={actions.cancel} uncapped />;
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

/** The typed final score: a field a side, named by its team, on the phone's own number pad (plan ruling P12). */
const FinalScore = memo(function FinalScore({ sheet, actions }: SheetProps<FinalView>) {
  const { t } = useT();
  const words = usePadText();
  const { finalRefusal, saveFinal, cancel } = actions;
  const refusalOf = useCallback(
    (first: number, second: number) => {
      const why = finalRefusal(first, second);
      return why === null ? null : words(why);
    },
    [finalRefusal, words],
  );
  return (
    <ScoreEntrySheet
      title={t('scoring.generic.final.title')}
      labels={sheet.names}
      initial={sheet.initial}
      bound={sheet.bound}
      confirmLabel={t('scoring.generic.final.save')}
      cancelLabel={t('scoring.sheet.cancel')}
      onSave={saveFinal}
      onCancel={cancel}
      refusalOf={refusalOf}
    />
  );
});
