import { FOOTBALL_CLOCK } from '@/domain/scoring/footballClock';
import type { ClockTap, StampNow } from '@/domain/scoring/matchClock';
import { resyncStep as stepWatch, type ResyncMemory } from '@/domain/scoring/matchClockResync';
import type { MatchState } from '@/domain/scoring/scoringMatchState';

export { NO_RESYNC, type ResyncMemory } from '@/domain/scoring/matchClockResync';

/** The watch for a Start accepted late (`matchClockResync.ts`), over football's clock events. */
export const resyncStep = (
  memory: ResyncMemory,
  state: MatchState,
  now: StampNow,
): { readonly memory: ResyncMemory; readonly taps: readonly ClockTap[] } =>
  stepWatch(memory, state, now, FOOTBALL_CLOCK);
