import type { ComponentType } from 'react';
import type { ScoringMatch } from '@/hooks/padScreenModel';
import type { PeriodPadModel } from '@/hooks/usePeriodMatch';
import { ScoringStateScreen } from '@/ui/screens/ScoringStateScreen';

type PeriodMatchScreenProps = {
  readonly fixtureId: string;
  /** What the sport's own hook answers. */
  readonly match: ScoringMatch<PeriodPadModel>;
  /** The sport's own pad screen (owner ruling 38: a screen per sport). */
  readonly Pad: ComponentType<{ readonly model: PeriodPadModel }>;
};

/**
 * A match of a sport played in periods (S2-8 plan Task 10): its pad, or, when it is not a pad, the states every sport
 * shares. Each sport's match screen hands it its own hook's answer and its own pad, so this names none.
 */
export function PeriodMatchScreen({ fixtureId, match, Pad }: PeriodMatchScreenProps) {
  if (match.kind === 'pad') return <Pad model={match} />;
  return <ScoringStateScreen fixtureId={fixtureId} state={match} />;
}
