import { outcomeOf } from '@seazn/engine/core';
import type { PadSide, PadStateCard, PadText } from '@/domain/scoring/padView';
import { scoreText, sideNames, type SetBasedSide } from '@/domain/scoring/setBasedSides';

/**
 * Time called (engine 12, `core.time_called`): a timed americano or mexicano match ends at the score played. The
 * organiser's console sends it; the phone never does, and offers no control for it. The engine's module state never sees
 * it (the match still reads `live` there), so a sport's fold reads it off the fold's result and its pad is decided by it.
 * A generic file: it names no sport.
 */

/** How the match ended: the engine's winner (null is a draw) and the score it counted, the top side first. */
export type TimedEnd = {
  readonly winner: PadSide | null;
  readonly first: number;
  readonly second: number;
};

/** What the event did, for History and the last-tap line. */
export type TimeCalledDone = { readonly kind: 'timeCalled' } & TimedEnd;

export type TimeCalledKey = 'scoring.time.called' | 'scoring.time.won' | 'scoring.time.draw';

type Module = Parameters<typeof outcomeOf>[0];
type FoldResult = Parameters<typeof outcomeOf>[1];

/** The Time standing in a fold, or null. The winner is the engine's own reading, never a comparison of ours. */
export function timedEndOf(module: Module, folded: FoldResult): TimedEnd | null {
  const { timeCall } = folded;
  if (timeCall === null) return null;
  const outcome = outcomeOf(module, folded);
  const winner =
    outcome?.kind !== 'win' ? null : outcome.winner === timeCall.entrants.home ? 'first' : 'second';
  return { winner, first: timeCall.home, second: timeCall.away };
}

/** "Time called at 12–9", the top side's score first, as every History score is. */
export const timeCalledSaid = (end: TimedEnd): PadText<TimeCalledKey> => ({
  key: 'scoring.time.called',
  vars: { score: scoreText(end) },
});

/** The result in words: the winner with their score first, or the draw. */
export function timeResultText(
  end: TimedEnd,
  sides: Readonly<Record<PadSide, SetBasedSide>>,
): PadText<TimeCalledKey> {
  const { winner } = end;
  if (winner === null) return { key: 'scoring.time.draw', vars: { score: scoreText(end) } };
  const score =
    winner === 'first' ? scoreText(end) : scoreText({ first: end.second, second: end.first });
  return { key: 'scoring.time.won', vars: { side: sideNames(sides[winner]), score } };
}

/** The recorded result's card over the final score, headed with that result. */
export const timeCardOf = (
  end: TimedEnd,
  sides: Readonly<Record<PadSide, SetBasedSide>>,
): PadStateCard<TimeCalledKey> => ({
  kind: 'resultRecorded',
  undoLeft: null,
  title: timeResultText(end, sides),
});
