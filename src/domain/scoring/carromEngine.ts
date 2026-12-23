import type { EventEnvelope } from '@seazn/engine/core';
import { carrom } from '@seazn/engine/sports/carrom';
import { setBasedRefusalOf, type EngineMatch } from '@/domain/scoring/setBasedEngine';

/**
 * The carrom engine as the phone and its fake server both reach it (S2-9 plan Task 3), chess's and tennis's twin: the
 * match's config through the engine's schema, and the server's judgement of one new event. Carrom is not set-based; it
 * shares the generic judgement and lineups (`setBasedEngine`), since its fold reads only the entrants' ids. One copy, so
 * the phone and its fake can never judge an event two ways.
 */

/** The match's config as the schema writes it: every number is the organiser's or the engine's default, never ours. */
export type CarromCfg = ReturnType<typeof carrom.configSchema.parse>;

/** What the engine needs to fold a carrom match: its id (every envelope names it), its config and its two lineups. */
export type CarromEngineMatch = EngineMatch<CarromCfg>;

/** The match's config through the engine's schema, which fills what the organiser left out; null for one it refuses. */
export function carromCfgOf(raw: unknown): CarromCfg | null {
  try {
    return carrom.configSchema.parse(raw);
  } catch {
    return null;
  }
}

/** The engine's word against the last of `events` (see `setBasedRefusalOf`), or null when the engine takes it. */
export const carromRefusalOf = (
  match: CarromEngineMatch,
  events: readonly EventEnvelope[],
): string | null => setBasedRefusalOf(carrom, match, events);
