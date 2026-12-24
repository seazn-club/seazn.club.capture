import { foldMatch, type EventEnvelope } from '@seazn/engine/core';
import { generic } from '@seazn/engine/sports/generic';
import { standingEvents } from '@/domain/scoring/ledgerStream';
import type { PadSide } from '@/domain/scoring/padView';
import { envelopeOf, setBasedRefusalOf, type EngineMatch } from '@/domain/scoring/setBasedEngine';
import type { LedgerEvent, TapSides } from '@/domain/scoring/wire';

/**
 * The engine's `generic` sport as the phone and its fake server both reach it (S2-10 plan Task 3), carrom's and chess's
 * twin: the match's config through the engine's schema, and the server's judgement of one new event. Generic is not
 * set-based; it shares that judgement and the lineups (`setBasedEngine`), since its fold reads only the entrants' ids.
 */

/** The match's config as the schema writes it: how a result is recorded and whether a draw stands are the organiser's. */
export type GenericCfg = ReturnType<typeof generic.configSchema.parse>;

/** What the engine needs to fold a generic match: its id (every envelope names it), its config and its two lineups. */
export type GenericEngineMatch = EngineMatch<GenericCfg>;

/** Each side's points. */
export type Tally = Readonly<Record<PadSide, number>>;

/** The match's config through the engine's schema; null for one it refuses, which an empty one is: it has no default mode. */
export function genericCfgOf(raw: unknown): GenericCfg | null {
  try {
    return generic.configSchema.parse(raw);
  } catch {
    return null;
  }
}

/** The engine's word against the last of `events` (see `setBasedRefusalOf`), or null when the engine takes it. */
export const genericRefusalOf = (
  match: GenericEngineMatch,
  events: readonly EventEnvelope[],
): string | null => setBasedRefusalOf(generic, match, events);

/** No config changes a tally, so the send, which holds none (P3), folds under any the schema reads. */
const ANY_CFG = generic.configSchema.parse({ resultMode: 'score', allowDraws: true });

/** Any id: an envelope must name a match, and the fold of the points alone never reads it. */
const NO_FIXTURE = 'tally';

/**
 * The ledger's tally for these entrants (P3): its standing `generic.score` events alone, folded, so a result, a Time or an
 * abandon changes nothing. 0–0 with none. Null when the engine throws: a point of entrants that are not these, or one it
 * cannot read, is no tally to compare with.
 */
export function tallyOf(ledger: readonly LedgerEvent[], sides: TapSides): Tally | null {
  const scores = standingEvents(ledger).filter((event) => event.type === 'generic.score');
  try {
    const { running } = foldMatch(
      generic,
      ANY_CFG,
      {
        home: { entrantId: sides.home, slots: [] },
        away: { entrantId: sides.away, slots: [] },
      },
      scores.map((event) => envelopeOf(NO_FIXTURE, event)),
    );
    return { first: running?.home ?? 0, second: running?.away ?? 0 };
  } catch {
    return null;
  }
}
