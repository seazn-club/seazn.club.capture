import type { FootballDisplay } from '@/domain/scoring/footballTypes';
import { useMatchClock, type MatchClockRead } from '@/hooks/useMatchClock';

export type FootballClockRead = MatchClockRead;

/** The football clock, read at the moment it is asked: the shared one (`useMatchClock`), on the anchor the fold found. */
export const useFootballClock = (display: FootballDisplay | null): FootballClockRead =>
  useMatchClock(display?.clock.anchor ?? null);
