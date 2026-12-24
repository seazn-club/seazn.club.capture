import { genericPadRules } from '@seazn/engine/pad';
import { tallyOf, type Tally } from '@/domain/scoring/genericEngine';
import type { GenericTap, GenericTypes, GenericWinner } from '@/domain/scoring/genericTypes';
import type { PadSide } from '@/domain/scoring/padView';
import {
  withdrawal,
  type ScoringSport,
  type SportEvent,
  type SportEventContext,
} from '@/domain/scoring/scoringSport';
import { seatsOf } from '@/domain/scoring/setBasedSides';
import type { TapSides } from '@/domain/scoring/wire';

/**
 * A generic pad tap as the event the server records, and the one check at its send (S2-10 plan Task 5). The first side is
 * `home` and `p1`, the second `away` and `p2`. The engine judges whether an event is legal now; this decides only what the
 * tap is, and refuses (null) one no pad makes. The pad never writes a forfeit, a settle, an abandon, a Time or a person.
 */

/** The event a tap is for these entrants; null for one no pad makes. The fold's `takes` and the tap itself both use it. */
export function genericEventOf(tap: GenericTap, sides: TapSides): SportEvent | null {
  switch (tap.kind) {
    case 'start':
      return { type: 'core.start', payload: {} };
    case 'points':
      if (!isStep(tap.points)) return null;
      return {
        type: 'generic.score',
        payload: { by: entrantOf(tap.side, sides), points: tap.points },
      };
    case 'end':
      // It states no score: the engine settles from its own tally, so the send must know which one was agreed to.
      return { type: 'generic.result', payload: {}, base: tallyBase(tap.at) };
    case 'final': {
      const { first, second } = tap.score;
      if (!isScore(first) || !isScore(second)) return null;
      return { type: 'generic.result', payload: { p1Score: first, p2Score: second } };
    }
    case 'result':
      return { type: 'generic.result', payload: winnerPayload(tap.winner, sides) };
  }
}

/** As above on the display it was made on: null for an empty seat, and for an End held at a score that has moved (P4). */
export function genericEventFor(
  tap: GenericTap,
  { bootstrap, display }: SportEventContext<GenericTypes>,
): SportEvent | null {
  const seats = seatsOf(bootstrap);
  if (seats === null) return null;
  if (tap.kind === 'end' && !sameTally(tap.at, display.score)) return null;
  return genericEventOf(tap, { home: seats.first.entrantId, away: seats.second.entrantId });
}

/**
 * An End whose score moved under the finger says so, and may be held again (P4, PF1). Only while the match is live: once
 * another scorer has ended it there is no End to hold, and the shared words are the true ones.
 */
export const genericStaleTap: NonNullable<ScoringSport<GenericTypes>['staleTap']> = (
  tap,
  display,
) =>
  tap.kind === 'end' && display.phase === 'live' && !sameTally(tap.at, display.score)
    ? 'scoreChanged'
    : null;

/**
 * As queued, but for an End match (the one tap with a `base`, P5) whose tally is no longer the one it was held at: that is
 * withdrawn, since the engine would settle a score nobody agreed to (ruling 346). The tally is the ledger's for the
 * entrants the tap was made with, never the bootstrap's, which the background sender does not hold (P3). A copy the server
 * already has goes again whatever the ledger says since: its answer was lost, and the resend only asks for it.
 */
export const genericPayloadForSend: ScoringSport<GenericTypes>['payloadForSend'] = (
  { type, payload, base, sides },
  ledger,
  copied,
) => {
  if (copied || type !== 'generic.result' || base === undefined) return payload;
  const tally = sides === undefined ? null : tallyOf(ledger, sides);
  return tally !== null && tallyBase(tally) === base ? payload : scoreMoved();
};

const scoreMoved = () =>
  withdrawal(
    { event: 'scoring.generic.result-withdrawn', fields: { reason: 'score-moved' } },
    'scoring.generic.refusal.scoreChanged',
  );

/** A tally as the one whole number a queued tap's `base` keeps (P2): right for scores under a million. */
export const tallyBase = ({ first, second }: Tally): number => first * 1_000_000 + second;

const sameTally = (a: Tally, b: Tally): boolean => a.first === b.first && a.second === b.second;

const entrantOf = (side: PadSide, { home, away }: TapSides): string =>
  side === 'first' ? home : away;

const winnerPayload = (winner: GenericWinner, sides: TapSides) =>
  winner === 'draw' ? { isDraw: true } : { winnerId: entrantOf(winner, sides) };

/** Points one tap may add or take off: whole, not none, and no more than the engine's pads allow. */
const isStep = (points: number): boolean =>
  Number.isInteger(points) && points !== 0 && Math.abs(points) <= genericPadRules.maxTallyStep;

/** A score that can be typed. */
const isScore = (score: number): boolean =>
  Number.isInteger(score) && score >= 0 && score <= genericPadRules.maxPlausibleScore;
