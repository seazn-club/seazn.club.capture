import { foldEpochOf } from '@seazn/engine/sport';
import type { BootstrapSide } from '@/domain/scoring/wire';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';

/**
 * Carrom matches for the fake scoring server (S2-9 plan Task 3; AGENTS §10: every state developable on a laptop), as
 * seeds for `createFakeScoringPort`. `fakeTennisPad`'s twin: the fake server folds them with the real engine, so these are
 * only the matches, with made-up players, ids and a context. The scoring rules are the engine's, never ours.
 */

export const HOME_ENTRANT = 'ent-home';
export const AWAY_ENTRANT = 'ent-away';

/** The ICF's shipped config is the engine's defaults (the schema fills the rest). */
export const ICF_CFG = {};

/** Club 29's numbers, as the server stores the preset; the schema fills the rest. */
export const CLUB29_CFG = { gameTo: 29, queenPoints: 5, queenCapAt: 24 };

/** A side of one player or two; a pair's sheet carries the pair order 1 and 2, as listed. */
function sideOf(entrantId: string, name: string, people: readonly string[]): BootstrapSide {
  const pair = people.length > 1;
  const personId = (at: number) => `${entrantId}-p${at + 1}`;
  return {
    entrantId,
    name,
    kind: pair ? 'pair' : 'individual',
    members: people.map((fullName, at) => ({ personId: personId(at), fullName })),
    lineup: people.map((_, at) => ({
      personId: personId(at),
      pairOrder: pair ? at + 1 : null,
      slot: 'starting' as const,
      orderNo: at + 1,
      role: 'player',
    })),
  };
}

const CONTEXT = {
  competition: 'Spring League 2026',
  division: 'Open',
  round: 'Round 1',
  match: 'Match 2',
};

type SeedOptions = {
  readonly fixtureId?: string;
  /** What other scorers wrote before this phone met the match, in order. */
  readonly events?: readonly FakeSeedEvent[];
  readonly cfg?: unknown;
};

function seedOf(
  sides: FakeMatchSeed['sides'],
  fallbackId: string,
  options: SeedOptions,
): FakeMatchSeed {
  const { fixtureId = fallbackId, events = [], cfg = CLUB29_CFG } = options;
  return {
    sport: 'carrom',
    fixtureId,
    linkId: `fake-link-${fixtureId}`,
    cfg,
    rulesVersion: 0,
    epochRequired: foldEpochOf('carrom'),
    screen: 'pad',
    context: CONTEXT,
    sides,
    events,
  };
}

/** A singles match nobody has touched: one player a side. */
export const singlesSeed = (options: SeedOptions = {}): FakeMatchSeed =>
  seedOf(
    {
      home: sideOf(HOME_ENTRANT, 'Meena Arora', ['Meena Arora']),
      away: sideOf(AWAY_ENTRANT, 'Ravi Anand', ['Ravi Anand']),
    },
    'fake-cr-singles',
    options,
  );

/** A doubles match nobody has touched: two pairs, one entrant a side with two members. */
export const doublesSeed = (options: SeedOptions = {}): FakeMatchSeed =>
  seedOf(
    {
      home: sideOf(HOME_ENTRANT, 'Arora / Iyer', ['Meena Arora', 'Kavya Iyer']),
      away: sideOf(AWAY_ENTRANT, 'Anand / Bose', ['Ravi Anand', 'Dev Bose']),
    },
    'fake-cr-doubles',
    options,
  );
