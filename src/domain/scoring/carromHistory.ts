import type {
  CarromClosed,
  CarromDisplay,
  CarromDone,
  CarromEnding,
  CarromLastTap,
  CarromPadKey,
  CarromUndoneTap,
} from '@/domain/scoring/carromTypes';
import type { PadHistoryGroup, PadText } from '@/domain/scoring/padView';
import { setBasedHistory, type SetBasedHistoryEntry } from '@/domain/scoring/setBasedHistory';
import { sideNames } from '@/domain/scoring/setBasedSides';
import { timeCalledSaid } from '@/domain/scoring/timeCalled';

type Text = PadText<CarromPadKey>;
type Sides = CarromDisplay['sides'];

/** One entry on the match's sheet: what it did, its game, the game's score after it, and where it stands. */
export type CarromHistoryEntry = SetBasedHistoryEntry<CarromDone>;

/**
 * History (S2-9 design §6.6; view only): a heading a game, the latest first, each row in the last-tap line's words. A board
 * and an adjustment move the score, so they give the game's score after them; nothing else does. The grouping is
 * `setBasedHistory`'s, the words carrom's.
 */
export function carromHistory(
  entries: readonly CarromHistoryEntry[],
  sides: Sides,
): readonly PadHistoryGroup<CarromPadKey>[] {
  return setBasedHistory<CarromDone, CarromPadKey>(entries, {
    heading: (game) => ({ key: 'scoring.carrom.gameHeading', vars: { game } }),
    said: (did) => carromSaid(did, sides),
    scored: (did) => did.kind === 'board' || did.kind === 'adjust',
  });
}

/** What a tap did (design §6.4): the last-tap line says it of the last one, and History of every one. */
export function carromSaid(did: CarromLastTap, sides: Sides): Text {
  switch (did.kind) {
    case 'start':
      return { key: 'scoring.carrom.last.start' };
    case 'toss':
      return { key: 'scoring.carrom.last.toss', vars: { team: sideNames(sides[did.side]) } };
    case 'board':
    case 'adjust':
      return closedSaid(did.closed, scoredSaid(did, sideNames(sides[did.side])));
    case 'ending':
      return endingSaid(did.ending, sides);
    case 'timeCalled':
      return timeCalledSaid(did);
    case 'undone':
      return {
        key: `scoring.carrom.last.undone.${did.tap.kind}`,
        vars: { team: sideNames(sides[did.tap.side]) },
      };
  }
}

/** "Retired · Ravi Anand": the organiser's ending and the side at fault (plan ruling P4); with no side, the word alone. */
export function endingSaid({ kind, side }: CarromEnding, sides: Sides): Text {
  const ending: Text = { key: `scoring.carrom.ending.${kind}` };
  if (side === null) return ending;
  return { key: 'scoring.carrom.ending.by', vars: { ending, team: sideNames(sides[side]) } };
}

/** The tap's own words, with what it closed after them. */
const closedSaid = (closed: CarromClosed, what: Text): Text =>
  closed === 'none' ? what : { key: `scoring.carrom.last.closed.${closed}`, vars: { what } };

const BOARD_KEY = {
  none: 'scoring.carrom.last.board',
  scored: 'scoring.carrom.last.boardQueen',
  noPoints: 'scoring.carrom.last.boardQueenNone',
} as const;

function scoredSaid(did: CarromUndoneTap, team: string): Text {
  if (did.kind === 'adjust') {
    const vars = { delta: signed(did.delta), team, reason: reasonWord(did.reason) };
    return { key: 'scoring.carrom.last.adjust', vars };
  }
  const coins: Text = { key: 'scoring.carrom.count.coins.other', count: did.coins };
  const points: Text = { key: 'scoring.carrom.count.points.other', count: did.points };
  return { key: BOARD_KEY[did.queen], vars: { team, coins, points } };
}

/** "+2", or "−1" with the true minus (U+2212), as wide as the plus. */
const signed = (delta: number) => (delta < 0 ? `\u2212${-delta}` : `+${delta}`);

/** The reason in our words; one the engine adds later has none here, and reads as "other" (design §6.3). */
function reasonWord(reason: string): Text {
  const known = reason === 'due_coins' || reason === 'foul' ? reason : 'other';
  return { key: `scoring.carrom.last.reason.${known}` };
}
