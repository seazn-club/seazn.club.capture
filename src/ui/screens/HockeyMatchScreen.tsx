import { memo } from 'react';
import { useHockeyMatch } from '@/hooks/useHockeyMatch';
import { HockeyPadScreen } from '@/ui/screens/HockeyPadScreen';
import { ScoringStateScreen } from '@/ui/screens/ScoringStateScreen';

/**
 * A field hockey match (S2-8 plan Task 8; owner ruling 38: pad per sport): the match through field hockey's own hook,
 * drawn by its own pad screen, or, when it is not a pad, by the states every sport shares. The route reaches it through
 * the table in `scoringScreens.ts`, naming no sport.
 */
export const HockeyMatchScreen = memo(function HockeyMatchScreen({
  fixtureId,
}: {
  readonly fixtureId: string;
}) {
  const match = useHockeyMatch(fixtureId);
  if (match.kind === 'pad') return <HockeyPadScreen model={match} />;
  return <ScoringStateScreen fixtureId={fixtureId} state={match} />;
});
