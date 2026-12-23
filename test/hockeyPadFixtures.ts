import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PadHistoryGroup } from '@/domain/scoring/padView';
import { periodEventFor } from '@/domain/scoring/periodEvents';
import { foldPeriod } from '@/domain/scoring/periodFold';
import type {
  PeriodDisplay,
  PeriodPadKey,
  PeriodTap,
  PeriodTypes,
} from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { SportFold } from '@/domain/scoring/scoringSport';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';
import { MATCH, advance, at, clock, goal, ledgerOf, start, type Spec } from './hockeyLedger';

/**
 * Field hockey matches at the moments the pad's tests look at (S2-8 plan Task 3), folded by the real fold. Only the
 * ledgers are written here; every expected view is written out in the test that asserts it.
 */

export const H = (n: number) => `H-p${n}`;
export const A = (n: number) => `A-p${n}`;

type Input = {
  readonly bootstrap?: Bootstrap;
  readonly ledger?: readonly LedgerEvent[];
  readonly queued?: readonly QueuedEvent[];
  readonly ownEventIds?: readonly string[];
};

const fold = foldPeriod(HOCKEY);

export const folding = (input: Input): SportFold<PeriodTypes> =>
  fold({
    bootstrap: input.bootstrap ?? MATCH,
    ledger: input.ledger ?? [],
    queued: input.queued ?? [],
    ownEventIds: input.ownEventIds ?? [],
    toss: null,
  });

export function folded(input: Input): Extract<SportFold<PeriodTypes>, { kind: 'folded' }> {
  const result = folding(input);
  if (result.kind !== 'folded') throw new Error(`unfoldable: ${result.reason}`);
  return result;
}

/** The display a ledger folds to. */
export const displayOf = (specs: readonly Spec[], bootstrap: Bootstrap = MATCH): PeriodDisplay =>
  folded({ bootstrap, ledger: ledgerOf(specs) }).display;

/** The event a tap makes, over a display, or over the ledger it was made on. */
export const made = (tap: PeriodTap, display: PeriodDisplay, sport: PeriodSport = HOCKEY) =>
  periodEventFor(sport)(tap, { bootstrap: MATCH, display });
export const eventOf = (tap: PeriodTap, specs: readonly Spec[], bootstrap: Bootstrap = MATCH) =>
  made(tap, displayOf(specs, bootstrap));

/** History as the fold builds it. */
export const historyOf = (
  specs: readonly Spec[],
  bootstrap: Bootstrap = MATCH,
): readonly PadHistoryGroup<PeriodPadKey>[] =>
  folded({ bootstrap, ledger: ledgerOf(specs) }).history;

/** The start, then the clock running from 0. */
export const PUSH_BACK: readonly Spec[] = [start(), clock(true, at('Q1', 0))];
/** Q1 played with the clock, then the break before Q2. */
export const BREAK: readonly Spec[] = [...PUSH_BACK, advance('Q2', at('Q1', 900))];
/** Goalless through four quarters, the clock never started: the shoot-out. */
export const TO_SHOOTOUT: readonly Spec[] = [
  start(),
  advance('Q2'),
  advance('Q3'),
  advance('Q4'),
  advance('FT'),
];
/** 1–1 at full time: a held draw where the config has no shoot-out. */
export const DRAWN: readonly Spec[] = [
  start(),
  goal({ by: 'H', kind: 'fg' }),
  goal({ by: 'A', kind: 'fg' }),
  advance('Q2'),
  advance('Q3'),
  advance('Q4'),
  advance('FT'),
];
