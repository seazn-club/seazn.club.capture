import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PeriodTypes } from '@/domain/scoring/periodPadTypes';
import { periodSportOf } from '@/domain/scoring/periodSportOf';
import type { ScoringSport } from '@/domain/scoring/scoringSport';

/** Field hockey, as the match runtime scores it (S2-8 design §7): the pair's shared parts on field hockey's facts. */
export const hockeySport: ScoringSport<PeriodTypes> = periodSportOf(HOCKEY);
