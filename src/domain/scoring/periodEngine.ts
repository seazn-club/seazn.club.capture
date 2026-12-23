import type { EventEnvelope, LineupPair } from '@seazn/engine/core';
import { isRecord } from '@/domain/credentials/wire';
import { engineRefusalOf, type EngineRefusal } from '@/domain/scoring/engineRefusal';
import type {
  PeriodCfg,
  PeriodModule,
  PeriodModuleDecl,
  PeriodSport,
} from '@/domain/scoring/periodTypes';

/**
 * The engine's input for the sports played in periods (S2-8 design §7): the config, the engine's word on one event, and
 * the classes a match offers. The two lineups are the shared `teamSheetOf`'s, the envelopes the generic ones
 * (`envelopeOf`, `queuedEnvelopeOf` in `setBasedEngine.ts`).
 */

/** What the engine needs to fold a match: its id (every envelope names it), its config and its two lineups. */
export type PeriodEngineMatch = {
  readonly fixtureId: string;
  readonly cfg: PeriodCfg;
  readonly lineups: LineupPair;
};

const ordersPhases = (module: PeriodModuleDecl): module is PeriodModule =>
  typeof module.playPhases === 'function';

/**
 * The sport's own module, unchanged, held to declaring the order of its phases. Without it a stale stamp could not be
 * told from a present one, so a module that stops declaring it fails at once, never as an empty order.
 */
export function periodModule(module: PeriodModuleDecl): PeriodModule {
  if (!ordersPhases(module)) throw new Error('the engine’s period module orders no phases');
  return module;
}

/** The match's config through the sport's schema, or null for one it refuses (the schema's refusal is all a throw can be). */
export function periodCfg(sport: PeriodSport, raw: unknown): PeriodCfg | null {
  try {
    return sport.module.configSchema.parse(raw);
  } catch {
    return null;
  }
}

/** The engine's word against the last of `events`, judged as the server judges an append, or null when it takes it. */
export function periodRefusalOf(
  sport: PeriodSport,
  match: PeriodEngineMatch,
  events: readonly EventEnvelope[],
): EngineRefusal | null {
  return engineRefusalOf(sport.module, match, events);
}

/**
 * The classes this match offers, in the sport's own order: the ladder's first, then any the organiser added, as the
 * config lists them. The config's order is never the sheet's: the database sorts a config's keys by length (design §6.3).
 */
export function orderedClasses(sport: PeriodSport, cfg: PeriodCfg): readonly string[] {
  const offered = sport.rules.suspensionClasses(cfg);
  return [
    ...sport.ladder.filter((key) => offered.includes(key)),
    ...offered.filter((key) => !sport.ladder.includes(key)),
  ];
}

/**
 * The outcomes the engine's schema takes for a set piece or a shot, in its order, so a word it adds reaches the sheets
 * with no copy to update. Each step is checked, never assumed: a schema of another shape answers none.
 */
export function outcomesOf(sport: PeriodSport, event: 'set_piece' | 'shot'): readonly string[] {
  const schema: unknown = sport.module.eventSchemas?.[`${sport.key}.${event}`];
  const shape = isRecord(schema) ? schema.shape : undefined;
  const field = isRecord(shape) ? shape.outcome : undefined;
  // A set piece's outcome is optional, and an optional field keeps its list one step in.
  const def = isRecord(field) ? field.def : undefined;
  const inner = isRecord(def) && isRecord(def.innerType) ? def.innerType : field;
  const options = isRecord(inner) ? inner.options : undefined;
  return Array.isArray(options)
    ? options.filter((option): option is string => typeof option === 'string')
    : [];
}
