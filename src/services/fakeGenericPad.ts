import { foldEpochOf } from '@seazn/engine/sport';
import type { BootstrapSide } from '@/domain/scoring/wire';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';

/**
 * A match of a sport the engine has no rules for, for the fake scoring server (S2-10 plan Task 3; AGENTS §10: every state
 * developable on a laptop), as a seed for `createFakeScoringPort`. The fake server folds it with the real engine, so this
 * is only the match, with made-up teams, players, ids and a context. Each side has several players and a team's name of its
 * own, so a pad that joined the players' names would read wrong here.
 */

export const HOME_ENTRANT = 'ent-home';
export const AWAY_ENTRANT = 'ent-away';

/** The four matches a generic stage can set: scored or won and lost, a draw standing or not. */
export const SCORE_CFG = { resultMode: 'score', allowDraws: true };
export const SCORE_NO_DRAWS_CFG = { resultMode: 'score', allowDraws: false };
export const WIN_LOSS_CFG = { resultMode: 'win_loss', allowDraws: true };
export const WIN_LOSS_NO_DRAWS_CFG = { resultMode: 'win_loss', allowDraws: false };

/** A team as the bootstrap sends it: its players and their rows, all starting, in the order listed. */
function teamOf(entrantId: string, name: string, people: readonly string[]): BootstrapSide {
  const personId = (at: number) => `${entrantId}-p${at + 1}`;
  return {
    entrantId,
    name,
    kind: 'team',
    members: people.map((fullName, at) => ({ personId: personId(at), fullName })),
    lineup: people.map((_, at) => ({
      personId: personId(at),
      pairOrder: null,
      slot: 'starting' as const,
      orderNo: at + 1,
      role: 'player',
    })),
  };
}

type SeedOptions = {
  readonly fixtureId?: string;
  /** What other scorers wrote before this phone met the match, in order. */
  readonly events?: readonly FakeSeedEvent[];
  readonly cfg?: unknown;
};

/** Two teams of three and a match nobody has touched, scored and with draws unless `cfg` says otherwise. */
export function teamsSeed(options: SeedOptions = {}): FakeMatchSeed {
  const { fixtureId = 'fake-gn-teams', events = [], cfg = SCORE_CFG } = options;
  return {
    sport: 'generic',
    fixtureId,
    linkId: `fake-link-${fixtureId}`,
    cfg,
    rulesVersion: 0,
    epochRequired: foldEpochOf('generic'),
    screen: 'pad',
    context: {
      competition: 'Spring League 2026',
      division: 'Open',
      round: 'Round 1',
      match: 'Match 2',
    },
    sides: {
      home: teamOf(HOME_ENTRANT, 'Northgate Raiders', ['Asha Rao', 'Ben Cole', 'Chloe Hart']),
      away: teamOf(AWAY_ENTRANT, 'Riverside Bulls', ['Dan Webb', 'Esha Nair', 'Finn Lowe']),
    },
    events,
  };
}
