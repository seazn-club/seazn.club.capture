import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { hockeySport } from '@/domain/scoring/hockeySport';
import type { ScoringMatch } from '@/hooks/padScreenModel';
import { usePeriodMatch, type PeriodPadModel } from '@/hooks/usePeriodMatch';

/** The real field hockey match behind the pad (S2-8 design §7): the periods' shared hook on field hockey's facts. */
export function useHockeyMatch(fixtureId: string): ScoringMatch<PeriodPadModel> {
  return usePeriodMatch(fixtureId, HOCKEY, hockeySport);
}
