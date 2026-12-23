import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import type { PeriodTypes } from '@/domain/scoring/periodPadTypes';
import { periodSportOf } from '@/domain/scoring/periodSportOf';
import type { ScoringSport } from '@/domain/scoring/scoringSport';

/** Ice hockey, as the match runtime scores it (S2-8 design §7): the pair's shared parts on ice hockey's facts. */
export const iceHockeySport: ScoringSport<PeriodTypes> = periodSportOf(ICE_HOCKEY);
