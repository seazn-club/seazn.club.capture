import { memo } from 'react';
import { useIceHockeyMatch } from '@/hooks/useIceHockeyMatch';
import { IceHockeyPadScreen } from '@/ui/screens/IceHockeyPadScreen';
import { PeriodMatchScreen } from '@/ui/screens/PeriodMatchScreen';

/**
 * An ice hockey match (S2-8 plan Task 10; owner ruling 38: pad per sport): the match through ice hockey's own hook, drawn
 * by its own pad screen. The route reaches it through the table in `scoringScreens.ts`, naming no sport.
 */
export const IceHockeyMatchScreen = memo(function IceHockeyMatchScreen({
  fixtureId,
}: {
  readonly fixtureId: string;
}) {
  const match = useIceHockeyMatch(fixtureId);
  return <PeriodMatchScreen fixtureId={fixtureId} match={match} Pad={IceHockeyPadScreen} />;
});
