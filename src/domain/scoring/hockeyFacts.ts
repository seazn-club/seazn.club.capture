import { hockeyPadRules } from '@seazn/engine/pad';
import { hockey } from '@seazn/engine/sports/hockey';
import { periodModule } from '@/domain/scoring/periodEngine';
import type { PeriodClassMark, PeriodSport } from '@/domain/scoring/periodTypes';

/** Field hockey, as the facts the shared period files read (S2-8 design §4, §7). */

/** The FIH's cards, drawn in their colours. A class the organiser added has no colour of its own. */
function markOf(suspensionClass: string): PeriodClassMark {
  if (suspensionClass === 'green') return 'advisory';
  if (suspensionClass === 'yellow') return 'caution';
  return suspensionClass === 'red' ? 'dismissal' : 'word';
}

export const HOCKEY: PeriodSport = {
  key: 'hockey',
  copy: 'hockey',
  module: periodModule(hockey),
  rules: hockeyPadRules,
  clock: { clockType: 'hockey.clock', periodType: 'hockey.period.advance' },
  keeperPosition: 'GK',
  ladder: ['green', 'yellow', 'red'],
  // Only a red card sends a player off, and the engine's config says so.
  dismissing: [],
  penalisesSentOff: false,
  markOf,
  // Its cards have colours, so no class has a short word.
  shortWordOf: () => null,
  direction: 'up',
  // A penalty corner has a button of its own, so More offers strokes only (ruling 289).
  corner: 'pc',
  morePiece: 'stroke',
  goalFirst: 'kind',
  // The carded player serves it: who else does is ice hockey's question (ruling 292).
  asksServer: () => false,
  keeperServes: true,
};
