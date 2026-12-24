import { foldCarrom } from '@/domain/scoring/carromFold';
import type { CarromDisplay, CarromTypes } from '@/domain/scoring/carromTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { SportFold } from '@/domain/scoring/scoringSport';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import { SINGLES, judgedLedgerOf, type Spec } from './carromLedger';

/**
 * Carrom matches as the pad's tests look at them (S2-9 plan Task 5), folded by the real fold, as `hockeyPadFixtures.ts` is
 * for the hockeys. Only the ledgers are built here; every expected view is written out in the test that asserts it.
 */

type Input = {
  readonly bootstrap?: Bootstrap;
  readonly ledger?: readonly LedgerEvent[];
  readonly queued?: readonly QueuedEvent[];
  readonly ownEventIds?: readonly string[];
};

export const folding = (input: Input): SportFold<CarromTypes> =>
  foldCarrom({
    bootstrap: input.bootstrap ?? SINGLES,
    ledger: input.ledger ?? [],
    queued: input.queued ?? [],
    ownEventIds: input.ownEventIds ?? [],
    toss: null,
  });

export function folded(input: Input): Extract<SportFold<CarromTypes>, { kind: 'folded' }> {
  const result = folding(input);
  if (result.kind !== 'folded') throw new Error(`unfoldable: ${result.reason}`);
  return result;
}

/** The display of a ledger the real engine took. */
export const displayOf = (specs: readonly Spec[], bootstrap: Bootstrap = SINGLES): CarromDisplay =>
  folded({ bootstrap, ledger: judgedLedgerOf(bootstrap, specs) }).display;
