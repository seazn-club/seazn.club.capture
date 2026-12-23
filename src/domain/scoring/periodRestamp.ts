import { gameTimeOf, type GameTime } from '@seazn/engine/core';
import { restampAt, withStamp } from '@/domain/scoring/matchClock';
import { periodEventType } from '@/domain/scoring/periodDone';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * A waiting tap's payload with its stamp judged against the match it will meet: `floor` is the newest stamp standing
 * before it, `phase` the engine's phase there, `order` the engine's `playPhases`. Every event follows the shared clock's
 * rule (`restampAt`), but a suspension whose period the match has left is never sent with no time (S2-8 plan ruling P1):
 * the engine would then never end it (ruling 294's reason). It is stamped at the newest stamp of the present period, or
 * at 0:00 of it with none, so it is served from there. One the scorer gave no time keeps none.
 *
 * The fold draws a queued tap with this and the send sends it with this, so the pad never shows a time the server will not
 * hold.
 */
export function periodRestamp(
  sport: PeriodSport,
  type: string,
  payload: unknown,
  floor: GameTime | null,
  phase: string,
  order: readonly string[],
): unknown {
  const restamped = restampAt(payload, floor, phase, order);
  const dropped = gameTimeOf(payload) !== null && gameTimeOf(restamped) === null;
  if (!dropped || type !== periodEventType(sport, 'suspension.start')) return restamped;
  const present = floor !== null && floor.period === phase ? floor : { period: phase, elapsed: 0 };
  return withStamp(payload, present);
}
