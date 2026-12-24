import type {
  GenericDisplay,
  GenericDone,
  GenericEnding,
  GenericLastTap,
  GenericPadKey,
  GenericUndoneTap,
  GenericWinner,
} from '@/domain/scoring/genericTypes';
import type { PadHistoryGroup, PadText } from '@/domain/scoring/padView';
import { setBasedHistory, type SetBasedHistoryEntry } from '@/domain/scoring/setBasedHistory';
import { scoreText, sideNames } from '@/domain/scoring/setBasedSides';
import { timeCalledSaid } from '@/domain/scoring/timeCalled';

type Text = PadText<GenericPadKey>;
type Sides = GenericDisplay['sides'];

/** One entry on the match's sheet. The sport has no games, so every entry's `game` is the same one. */
export type GenericHistoryEntry = SetBasedHistoryEntry<GenericDone>;

/**
 * History (S2-10 plan ruling P13; view only): one group, "Match", the latest first, each row in the last-tap line's words.
 * Those carry the score (ruling 338), so no row gives one of its own. The grouping is `setBasedHistory`'s, the words ours.
 */
export function genericHistory(
  entries: readonly GenericHistoryEntry[],
  sides: Sides,
): readonly PadHistoryGroup<GenericPadKey>[] {
  return setBasedHistory<GenericDone, GenericPadKey>(entries, {
    heading: () => ({ key: 'scoring.generic.history.heading' }),
    said: (did) => genericSaid(did, sides),
    scored: () => false,
  });
}

/** What a tap did (ruling 338): the last-tap line says it of the last one, and History of every one. */
export function genericSaid(did: GenericLastTap, sides: Sides): Text {
  switch (did.kind) {
    case 'start':
      return { key: 'scoring.generic.last.start' };
    case 'points': {
      const vars = {
        delta: signed(did.points),
        team: sideNames(sides[did.side]),
        score: scoreText(did.after),
      };
      return { key: 'scoring.generic.last.points', vars };
    }
    case 'ended':
      return { key: 'scoring.generic.last.ended', vars: { score: scoreText(did.score) } };
    case 'result':
      return resultSaid(did.winner, sides);
    case 'ending':
      return endingSaid(did.ending, sides);
    case 'timeCalled':
      return timeCalledSaid(did);
    case 'undone':
      return undoneSaid(did.tap, sides);
  }
}

/** "Retired · Riverside Bulls": the organiser's ending and the side at fault; with no side, the word alone. */
export function endingSaid({ kind, side }: GenericEnding, sides: Sides): Text {
  const ending: Text = { key: `scoring.generic.ending.${kind}` };
  if (side === null) return ending;
  return { key: 'scoring.generic.ending.by', vars: { ending, team: sideNames(sides[side]) } };
}

const resultSaid = (winner: GenericWinner, sides: Sides): Text =>
  winner === 'draw'
    ? { key: 'scoring.generic.last.draw' }
    : { key: 'scoring.generic.last.won', vars: { team: sideNames(sides[winner]) } };

/** A point names itself; a result is one thing to take back, however it was recorded. */
const undoneSaid = (tap: GenericUndoneTap, sides: Sides): Text =>
  tap.kind === 'points'
    ? {
        key: 'scoring.generic.last.undone.points',
        vars: { delta: signed(tap.points), team: sideNames(sides[tap.side]) },
      }
    : { key: 'scoring.generic.last.undone.result' };

/** "+3", or "−1" with the true minus (U+2212), as wide as the plus. */
const signed = (points: number) => (points < 0 ? `\u2212${-points}` : `+${points}`);
