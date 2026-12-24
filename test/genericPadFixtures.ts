import { foldGeneric } from '@/domain/scoring/genericFold';
import type { GenericDisplay, GenericTypes } from '@/domain/scoring/genericTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { SportFold } from '@/domain/scoring/scoringSport';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import { TEAMS, judgedLedgerOf, type Spec } from './genericLedger';

/**
 * Generic matches as the pads' tests look at them (S2-10 plan Task 6), folded by the real fold, as `carromPadFixtures.ts`
 * is for carrom. Only the ledgers are built here; every expected view is written out in the test that asserts it.
 */

type Input = {
  readonly bootstrap?: Bootstrap;
  readonly ledger?: readonly LedgerEvent[];
  readonly queued?: readonly QueuedEvent[];
  readonly ownEventIds?: readonly string[];
};

export const folding = (input: Input): SportFold<GenericTypes> =>
  foldGeneric({
    bootstrap: input.bootstrap ?? TEAMS,
    ledger: input.ledger ?? [],
    queued: input.queued ?? [],
    ownEventIds: input.ownEventIds ?? [],
    toss: null,
  });

export function folded(input: Input): Extract<SportFold<GenericTypes>, { kind: 'folded' }> {
  const result = folding(input);
  if (result.kind !== 'folded') throw new Error(`unfoldable: ${result.reason}`);
  return result;
}

/** The display of a ledger the real engine took. */
export const displayOf = (specs: readonly Spec[], bootstrap: Bootstrap = TEAMS): GenericDisplay =>
  folded({ bootstrap, ledger: judgedLedgerOf(bootstrap, specs) }).display;
