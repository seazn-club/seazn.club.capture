import { icehockeyPadRules } from '@seazn/engine/pad';
import { icehockey } from '@seazn/engine/sports/icehockey';
import { periodModule } from '@/domain/scoring/periodEngine';
import type { PeriodPlayer, PeriodShortWord, PeriodSport } from '@/domain/scoring/periodTypes';

/** Ice hockey, as the facts the shared period files read (S2-8 design §4, §7). */

/**
 * How each class's mark is shortened (design §6.2; ruling R19). A minor's or a major's word is its length. A match
 * penalty's is its own, since its five minutes would read as a major. A map, so an organiser's class named like
 * something every object has (`constructor`) finds nothing, and shows its own key.
 */
const SHORT_WORDS: ReadonlyMap<string, PeriodShortWord> = new Map([
  ['minor', 'minutes'],
  ['bench_minor', 'minutes'],
  ['double_minor', 'minutes'],
  ['major', 'minutes'],
  ['misconduct', 'misconduct'],
  ['game_misconduct', 'game_misconduct'],
  ['match', 'match'],
]);

/** The one class that penalises the team and no player: its player step is itself Who serves it?. */
const BENCH = 'bench_minor';

/** Who serves is asked for a bench minor, for a player not known and for a goalkeeper, who never serves (ruling 292). */
const asksServer = (
  suspensionClass: string,
  person: PeriodPlayer | null,
  known: boolean,
): boolean => suspensionClass === BENCH || !known || person?.keeper === true;

export const ICE_HOCKEY: PeriodSport = {
  key: 'icehockey',
  copy: 'iceHockey',
  module: periodModule(icehockey),
  rules: icehockeyPadRules,
  clock: { clockType: 'icehockey.clock', periodType: 'icehockey.period.advance' },
  keeperPosition: 'G',
  ladder: [
    'minor',
    'bench_minor',
    'double_minor',
    'major',
    'misconduct',
    'game_misconduct',
    'match',
  ],
  // Five minutes for the team, and the player never comes back (the engine's `suspensions.js`: "player off for good").
  dismissing: ['match'],
  penalisesSentOff: true,
  // No class has a colour, as on the web.
  markOf: () => 'word',
  shortWordOf: (suspensionClass) => SHORT_WORDS.get(suspensionClass) ?? null,
  direction: 'down',
  // The column has no third button; Goal takes the room (ruling 289).
  corner: null,
  morePiece: 'ps',
  goalFirst: 'player',
  asksServer,
  keeperServes: false,
};
