import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import { iceHockeySport } from '@/domain/scoring/iceHockeySport';
import type { ScoringMatch } from '@/hooks/padScreenModel';
import { usePeriodMatch, type PeriodPadModel } from '@/hooks/usePeriodMatch';

/** The real ice hockey match behind the pad (S2-8 design §7): the periods' shared hook on ice hockey's facts. */
export function useIceHockeyMatch(fixtureId: string): ScoringMatch<PeriodPadModel> {
  return usePeriodMatch(fixtureId, ICE_HOCKEY, iceHockeySport);
}
