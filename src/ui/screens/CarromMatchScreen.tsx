import { memo } from 'react';
import { useCarromMatch } from '@/hooks/useCarromMatch';
import { CarromPadScreen } from '@/ui/screens/CarromPadScreen';
import { ScoringStateScreen } from '@/ui/screens/ScoringStateScreen';

/**
 * A carrom match (S2-9 Task 9; owner ruling 38: pad per sport): the match through carrom's own hook, drawn by its own pad
 * screen, or, when it is not a pad, by the states every sport shares. The route reaches it through the table in
 * `scoringScreens.ts`, naming no sport.
 */
export const CarromMatchScreen = memo(function CarromMatchScreen({
  fixtureId,
}: {
  readonly fixtureId: string;
}) {
  const match = useCarromMatch(fixtureId);
  if (match.kind === 'pad') return <CarromPadScreen model={match} />;
  return <ScoringStateScreen fixtureId={fixtureId} state={match} />;
});
