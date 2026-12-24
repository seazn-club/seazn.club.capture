import type { GenericDisplay } from '@/domain/scoring/genericTypes';

/**
 * A question to the engine, answered once for a fold of the match (S2-10 plan Task 7). Each `takes` folds the whole ledger,
 * and a pad or a sheet is drawn far more often than its match changes. The answer is kept by the display's `takes`, not by
 * the display: the runtime writes the "undone" line onto a new display every time it draws, over the same fold. So `work`
 * may read only what the fold decided, never the last tap.
 */
export function oncePerDisplay<T>(
  work: (display: GenericDisplay) => T,
): (display: GenericDisplay) => T {
  const known = new WeakMap<GenericDisplay['takes'], { readonly answer: T }>();
  return (display) => {
    const held = known.get(display.takes) ?? { answer: work(display) };
    known.set(display.takes, held);
    return held.answer;
  };
}
