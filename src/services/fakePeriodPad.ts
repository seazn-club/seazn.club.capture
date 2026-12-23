import { foldEpochOf } from '@seazn/engine/sport';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { BootstrapSide, BootstrapSlot } from '@/domain/scoring/wire';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';

/**
 * A match of a sport played in periods for the fake scoring server (S2-8 plan; AGENTS §10: every state developable on a
 * laptop), as a seed for `createFakeScoringPort`. It is only the match, with made-up players, ids and a context: a
 * sport's own pad says its clubs, how many start and the key its goalkeeper has, and the fake server folds it with the
 * real engine. The rules are the engine's, never ours. It names no sport.
 */

export const HOME_ENTRANT = 'ent-home';
export const AWAY_ENTRANT = 'ent-away';

/** Every squad dresses sixteen: those who do not start sit on the bench. */
const SQUAD = 16;

/**
 * How the bootstrap sends the team sheets (S2-8 design §6.6): `full`, a row per player with its slot, order and shirt
 * number; `noSlots`, the players with no slot (a web older than the team sheet: every row starts, and the pad shows the
 * team only); `none`, no rows at all (the organiser set no team sheet).
 */
type FakeSheet = 'full' | 'noSlots' | 'none';

const SURNAMES = [
  'Adeyemi',
  'Brennan',
  'Costa',
  'Dlamini',
  'Evans',
  'Fischer',
  'Garcia',
  'Hughes',
  'Ito',
  'Jansen',
  'Kowalski',
  'Laurent',
  'Moreau',
  'Novak',
  'Okafor',
  'Price',
] as const;

/** What a sport's own pad says of its match. */
export type FakePeriodPad = {
  readonly sport: PeriodSport['key'];
  /** How many of a squad start: the first by number, the goalkeeper among them. */
  readonly starters: number;
  /** The position the sport's team sheet gives a goalkeeper: player 1. */
  readonly keeperPosition: string;
  readonly home: string;
  readonly away: string;
  readonly competition: string;
};

export type FakePeriodSeedOptions = {
  readonly sheet?: FakeSheet;
  /** The match's config as the endpoint sends it; unset is the engine's default. */
  readonly cfg?: unknown;
  /** What other scorers wrote before this phone met the match, in order. */
  readonly events?: readonly FakeSeedEvent[];
  readonly fixtureId?: string;
};

/** Row `n` (from 1) of a sheet: the starters, then the bench, the shirt its number, player 1 in goal. */
const sheetRow = (pad: FakePeriodPad, personId: string, n: number): BootstrapSlot => ({
  personId,
  pairOrder: null,
  slot: n <= pad.starters ? 'starting' : 'bench',
  orderNo: n,
  role: 'player',
  squadNumber: n,
  ...(n === 1 ? { positionKey: pad.keeperPosition } : {}),
});

function rowsOf(
  pad: FakePeriodPad,
  ids: readonly string[],
  sheet: FakeSheet,
): readonly BootstrapSlot[] {
  if (sheet === 'none') return [];
  return ids.map((personId, i) =>
    sheet === 'full' ? sheetRow(pad, personId, i + 1) : { personId, pairOrder: null },
  );
}

/** One club as the bootstrap sends it: its players, `ent-home-p1`… with the club's initial and a surname, and its rows. */
function team(
  pad: FakePeriodPad,
  entrantId: string,
  name: string,
  sheet: FakeSheet,
): BootstrapSide {
  const ids = Array.from({ length: SQUAD }, (_, i) => `${entrantId}-p${i + 1}`);
  return {
    entrantId,
    name,
    kind: 'team',
    members: ids.map((personId, i) => ({
      personId,
      fullName: `${name.charAt(0)}. ${SURNAMES[i] ?? 'Player'}`,
    })),
    lineup: rowsOf(pad, ids, sheet),
  };
}

/** A match nobody has touched: not started, both team sheets in full unless `sheet` says otherwise. */
export function periodSeed(pad: FakePeriodPad, options: FakePeriodSeedOptions = {}): FakeMatchSeed {
  const { sheet = 'full', cfg = {}, events = [], fixtureId = `fake-${pad.sport}` } = options;
  return {
    sport: pad.sport,
    fixtureId,
    linkId: `fake-link-${fixtureId}`,
    cfg,
    rulesVersion: 0,
    epochRequired: foldEpochOf(pad.sport),
    screen: 'pad',
    context: {
      competition: pad.competition,
      division: 'Open Age',
      round: 'Matchday 3',
      match: 'Match 7',
    },
    sides: {
      home: team(pad, HOME_ENTRANT, pad.home, sheet),
      away: team(pad, AWAY_ENTRANT, pad.away, sheet),
    },
    events,
  };
}
