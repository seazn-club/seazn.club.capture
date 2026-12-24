import { memo, useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import type {
  PadHistoryGroup,
  PadHistoryRow,
  PadMatchDetails,
  PadText,
  PadVar,
} from '@/domain/scoring/padView';
import { useT } from '@/hooks/useLanguage';
import { usePadText } from '@/hooks/usePadText';
import type { MessageKey } from '@/i18n/messages';
import { DetailsCard } from '@/ui/components/DetailsCard';
import { DismissSheet } from '@/ui/components/DismissSheet';
import { HistoryCover, type HistoryGroupWords } from '@/ui/components/HistoryCover';
import { MatchDetailsSheet } from '@/ui/components/MatchDetailsSheet';
import { ScoreEntrySheet } from '@/ui/components/ScoreEntrySheet';
import { StepSheet, type StepOption } from '@/ui/components/StepSheet';

/**
 * The sheets the set-based sports' screens draw alike (plan S2-2 Task 8, lifted from badminton's screen so table tennis's
 * does not copy them): a step sheet in the operator's language, Set score, Match details, History and Discard's confirm.
 * Each sport's screen keeps its own switch over its sheets, and which sheets it has.
 */

/** A step of choices: its words are the sport's, translated here; the choices' ids go back to the caller as they are. */
export type StepSheetFacts = {
  readonly title: PadText<MessageKey>;
  /** What is already chosen ("A. Sharma", "Warning"), or what the step means; none when the step needs no line. */
  readonly body: PadVar<MessageKey> | null;
  readonly options: readonly {
    readonly id: string;
    readonly label: PadVar<MessageKey>;
    readonly tone: StepOption['tone'];
    /** Not offered now: greyed, with its reason (`note`) under it (owner ruling 82). */
    readonly disabled?: boolean;
    readonly note?: PadVar<MessageKey> | null;
    /** At the right of the label, on its line (S2-9 ruling 309). */
    readonly sideNote?: PadVar<MessageKey> | null;
    /** The choice made, or the one suggested: the heavier lime border (owner ruling 82). */
    readonly chosen?: boolean;
    /** A heading between groups or a toggle; a choice when absent (`StepOption`). */
    readonly kind?: StepOption['kind'];
    readonly checked?: boolean;
  }[];
};

export const StepSheetView = memo(function StepSheetView({
  sheet,
  onChoose,
  onCancel,
}: {
  readonly sheet: StepSheetFacts;
  readonly onChoose: (id: string) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useT();
  const words = usePadText();
  const options = useMemo<readonly StepOption[]>(
    () =>
      sheet.options.map((option) => ({
        ...option,
        label: words(option.label),
        note: option.note == null ? null : words(option.note),
        sideNote: option.sideNote == null ? null : words(option.sideNote),
      })),
    [sheet.options, words],
  );
  return (
    <StepSheet
      title={words(sheet.title)}
      body={sheet.body === null ? null : words(sheet.body)}
      options={options}
      cancelLabel={t('scoring.sheet.cancel')}
      onChoose={onChoose}
      onCancel={onCancel}
    />
  );
});

/**
 * Set score, its title naming the game it sets: "Set score · Game 2" (the controller's call, 2026-10-31). `bound` is the
 * most either field may hold, when the sport's rules say; a sport that names none takes the sheet's own limit. A sport that
 * counts something else than points in a game (tennis's games of a set, S2-7 plan G4) gives its own `title` and the
 * dictionary key of its fields' label (`fieldKey`, filled with `{side}`); with neither, the shared words stand.
 */
export const SetScoreSheet = memo(function SetScoreSheet({
  game,
  names,
  points,
  bound,
  title,
  fieldKey = 'scoring.setScore.field',
  onSave,
  onCancel,
}: {
  readonly game: number;
  readonly names: readonly [string, string];
  readonly points: readonly [number, number];
  readonly bound?: number;
  readonly title?: string;
  readonly fieldKey?: MessageKey;
  readonly onSave: (first: string, second: string) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useT();
  const labels = useMemo(
    () => [t(fieldKey, { side: names[0] }), t(fieldKey, { side: names[1] })] as const,
    [names, t, fieldKey],
  );
  return (
    <ScoreEntrySheet
      title={title ?? t('scoring.setScore.title', { game })}
      labels={labels}
      initial={points}
      bound={bound}
      confirmLabel={t('scoring.setScore.confirm')}
      cancelLabel={t('scoring.sheet.cancel')}
      onSave={onSave}
      onCancel={onCancel}
    />
  );
});

/** Discard's confirm over the reconnect question (owner ruling 43): Keep, the plate and the way back, or Discard. */
export const DiscardAsk = memo(function DiscardAsk({
  queued,
  onKeep,
  onDiscard,
}: {
  readonly queued: number;
  readonly onKeep: () => void;
  readonly onDiscard: () => void;
}) {
  const { t, tp } = useT();
  return (
    <DismissSheet
      title={tp('scoring.ask.confirm.title', queued)}
      body={tp('scoring.ask.confirm.body', queued)}
      keepLabel={t('scoring.ask.confirm.keep')}
      dismissLabel={t('scoring.ask.confirm.discard')}
      onKeep={onKeep}
      onDismiss={onDiscard}
    />
  );
});

/**
 * History (owner ruling 21) in the operator's language: each row's sentence, score, recorder and "Undone". `uncapped`
 * (cricket's, S2-4 Task 18 fix round) lets a sentence wrap with no line cap; the other sports leave it off.
 */
export const MatchHistory = memo(function MatchHistory({
  groups,
  onClose,
  uncapped = false,
}: {
  readonly groups: readonly PadHistoryGroup<MessageKey>[];
  readonly onClose: () => void;
  readonly uncapped?: boolean;
}) {
  const { t } = useT();
  const words = usePadText();
  const said = useMemo<readonly HistoryGroupWords[]>(
    () =>
      groups.map((group) => ({
        heading: words(group.heading),
        rows: group.rows.map((row) => ({
          said: words(row.said),
          score: row.score,
          by: t(BY[row.by]),
          undone: row.undone ? t('scoring.history.undone') : null,
          sending: row.sending ? t('scoring.history.sending') : null,
        })),
      })),
    [groups, words, t],
  );
  return (
    <HistoryCover
      title={t('scoring.history.title')}
      closeLabel={t('panel.close')}
      empty={t('scoring.history.empty')}
      groups={said}
      onClose={onClose}
      uncapped={uncapped}
    />
  );
});

const BY = {
  thisPhone: 'scoring.history.thisPhone',
  otherScorer: 'scoring.history.otherScorer',
} as const satisfies Record<PadHistoryRow<MessageKey>['by'], MessageKey>;

/**
 * Match details (owner ruling 15, then 2026-11-01) in the kit's sheet: the match card and Close (option A), Close the
 * sheets' close. A sport may add one block of its own under the card (`sport`; cricket's scorecard, S2-4 Task 18), in the
 * same scroll; a sport that gives none (or a null) gets the sheet it always had, with no wrapper drawn.
 */
export const MatchDetailsView = memo(function MatchDetailsView({
  details,
  onClose,
  sport = null,
}: {
  readonly details: PadMatchDetails<MessageKey>;
  readonly onClose: () => void;
  readonly sport?: ReactNode;
}) {
  const { t } = useT();
  return (
    <MatchDetailsSheet closeLabel={t('panel.close')} onClose={onClose}>
      <DetailsCard details={details} />
      {sport === null ? null : <View testID="details-sport">{sport}</View>}
    </MatchDetailsSheet>
  );
});
