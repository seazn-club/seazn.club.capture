import { memo } from 'react';
import { useGenericMatch } from '@/hooks/useGenericMatch';
import { GenericPadScreen } from '@/ui/screens/GenericPadScreen';
import { GenericResultScreen } from '@/ui/screens/GenericResultScreen';
import { ScoringStateScreen } from '@/ui/screens/ScoringStateScreen';

/**
 * A match of the engine's `generic` sport (S2-10 plan Task 9; owner ruling 38: pad per sport): the match through its own
 * hook, drawn by the pad its config asks for, scored or only won and lost, or, when it is not a pad, by the states every
 * sport shares. The route reaches it through the table in `scoringScreens.ts`, naming no sport.
 */
export const GenericMatchScreen = memo(function GenericMatchScreen({
  fixtureId,
}: {
  readonly fixtureId: string;
}) {
  const match = useGenericMatch(fixtureId);
  if (match.kind !== 'pad') return <ScoringStateScreen fixtureId={fixtureId} state={match} />;
  const { board } = match;
  return board.mode === 'score' ? (
    <GenericPadScreen model={match} board={board} />
  ) : (
    <GenericResultScreen model={match} board={board} />
  );
});
