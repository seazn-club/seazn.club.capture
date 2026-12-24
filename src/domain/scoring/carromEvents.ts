import { carromPadRules } from '@seazn/engine/pad';
import type { CarromTap, CarromTypes } from '@/domain/scoring/carromTypes';
import type { ScoringSport, SportEvent, SportEventContext } from '@/domain/scoring/scoringSport';
import { seatsOf, type Seats } from '@/domain/scoring/setBasedSides';

/**
 * A pad tap as the event the server records (S2-9 plan Task 6; design §7.1), tennis's twin (`tennisEvents`). The first side
 * is `home`, the second `away`. The engine judges whether the event is legal now (`foldCarrom`'s `legalQueued`); this decides
 * only what the tap is, and refuses (null) a tap that names what the match does not have: an empty seat, coins or a reason
 * the engine does not list, no points at all, a toss too late. The pad never writes `breaker`, `queenBy`, `person`,
 * `offendingEntrantId`, a forfeit, a settle or an abandon (AGENTS §1; ruling 299).
 */
export function carromEventFor(
  tap: CarromTap,
  { bootstrap, display }: SportEventContext<CarromTypes>,
): SportEvent | null {
  const seats = seatsOf(bootstrap);
  if (seats === null) return null;
  switch (tap.kind) {
    case 'start':
      return { type: 'core.start', payload: {} };
    case 'toss':
      // Only before the start and while no toss stands: the engine refuses a late one and a second.
      if (display.phase !== 'notStarted' || display.toss !== null) return null;
      return { type: 'carrom.toss', payload: { firstBreak: seats[tap.side].entrantId } };
    case 'board':
      return boardEvent(seats, tap);
    case 'adjust':
      return adjustEvent(seats, tap);
  }
}

/** A board: a queen nobody covered is left out, never sent as null. */
function boardEvent(
  seats: Seats,
  { winner, coins, queen }: Extract<CarromTap, { readonly kind: 'board' }>,
): SportEvent | null {
  if (!Number.isInteger(coins) || coins < 0 || coins > carromPadRules.opponentCoinsMax) return null;
  return {
    type: 'carrom.board.summary',
    payload: {
      winner: seats[winner].entrantId,
      opponentCoinsLeft: coins,
      ...(queen === null ? {} : { queenTo: seats[queen].entrantId }),
    },
  };
}

/** An adjustment of the open game: whole points, below zero to deduct, for a reason the engine lists. */
function adjustEvent(
  seats: Seats,
  { side, delta, reason }: Extract<CarromTap, { readonly kind: 'adjust' }>,
): SportEvent | null {
  if (!Number.isInteger(delta) || delta === 0) return null;
  if (!carromPadRules.adjustReasons.includes(reason)) return null;
  return {
    type: 'carrom.game.adjust',
    payload: { entrantId: seats[side].entrantId, delta, reason },
  };
}

/** The payload to send for a queued tap: as queued. No carrom payload depends on what the ledger did since. */
export const carromPayloadForSend: ScoringSport<CarromTypes>['payloadForSend'] = (queued) =>
  queued.payload;
