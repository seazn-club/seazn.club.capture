import { foldEpochOf } from '@seazn/engine/sport';
import type { Bootstrap, BootstrapSide, LedgerEvent } from '@/domain/scoring/wire';

/**
 * Literal ice hockey ledgers for the ice hockey tests (S2-8 plan Task 9), `hockeyLedger`'s twin: a bootstrap as the
 * endpoint sends it, team sheet and all, and events written the way the web's ledger holds them. Only the inputs are
 * built here; every expected value is written out in the test that asserts it, never computed by the fold.
 */

export const HOME_ENTRANT = 'ent-home';
export const AWAY_ENTRANT = 'ent-away';
const PHONE_LINK = 'link-phone';
const BROWSER_LINK = 'link-browser';

/** A squad of 16: 1–6 start (1 in goal), 7–16 on the bench, each wearing their number. */
const SQUAD = 16;
const STARTERS = 6;

function team(entrantId: string, prefix: 'H' | 'A', club: 'Home' | 'Away'): BootstrapSide {
  const numbers = Array.from({ length: SQUAD }, (_, i) => i + 1);
  return {
    entrantId,
    name: `${club} IHC`,
    kind: 'team',
    members: numbers.map((n) => ({ personId: `${prefix}-p${n}`, fullName: `${club} Player ${n}` })),
    lineup: numbers.map((n) => ({
      personId: `${prefix}-p${n}`,
      pairOrder: null,
      slot: n <= STARTERS ? 'starting' : 'bench',
      orderNo: n,
      role: 'player',
      squadNumber: n,
      ...(n === 1 ? { positionKey: 'G' } : {}),
    })),
  };
}

/** `H-p1`…`H-p16`, "Home Player 1"…: a team sheet as the web's bootstrap sends it. */
export const HOME: BootstrapSide = team(HOME_ENTRANT, 'H', 'Home');
/** `A-p1`…`A-p16`, "Away Player 1"…. */
export const AWAY: BootstrapSide = team(AWAY_ENTRANT, 'A', 'Away');

/** The IIHF's preliminary round, the engine's defaults: 3 × 20, 5 min of sudden death at 3 on 3, then 5 shots each. */
export const IIHF = {} as const;
/** A recreational league as the engine's variant has it: no overtime, a draw stands, two classes. */
export const RECREATIONAL = {
  overtime: null,
  shootout: null,
  suspensions: {
    classes: {
      minor: { minutes: 2, teamShort: true, releaseOnGoal: true },
      bench_minor: { minutes: 2, teamShort: true, releaseOnGoal: true },
    },
  },
} as const;

/** A group match with both team sheets, on the pad. */
export const MATCH: Bootstrap = {
  fixtureId: 'fx-ih-1',
  linkId: PHONE_LINK,
  sportKey: 'icehockey',
  moduleVersion: '1.0.0',
  cfg: IIHF,
  rulesVersion: 1,
  epochRequired: foldEpochOf('icehockey'),
  screen: 'pad',
  viewOnlyReason: null,
  context: {
    competition: 'Winter Cup 2026',
    division: 'Open Age',
    round: 'Group A',
    match: 'Match 4',
  },
  sides: { home: HOME, away: AWAY },
  lastSeq: 0,
  status: 'in_play',
};

/** The same match under another config. */
export const withCfg = (cfg: unknown): Bootstrap => ({ ...MATCH, cfg });

/** No rows at all: the organiser set no team sheet. */
export const NO_SHEET: Bootstrap = {
  ...MATCH,
  sides: { home: { ...HOME, lineup: [] }, away: { ...AWAY, lineup: [] } },
};

/** An event before it is numbered. */
export type Spec = { readonly type: string; readonly payload: unknown };
export type Seat = 'H' | 'A';
/** A match-time stamp: the period and the seconds played in it. */
export type At = { readonly period: string; readonly elapsed: number };

export const at = (period: string, elapsed: number): At => ({ period, elapsed });

/** One of ice hockey's own events. Fields left undefined are left out: the engine's schemas are strict. */
const event = (word: string, fields: Readonly<Record<string, unknown>>): Spec => ({
  type: `icehockey.${word}`,
  payload: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
});
const by = (side: Seat) => ({ by: side === 'H' ? HOME_ENTRANT : AWAY_ENTRANT });

export const start = (): Spec => ({ type: 'core.start', payload: {} });
export const clock = (running: boolean, stamp?: At): Spec => event('clock', { running, at: stamp });
/** The end of a period, naming the next one (`P2` …), or `FT` after the last. */
export const advance = (to: string, stamp?: At): Spec => event('period.advance', { to, at: stamp });

/** A goal. `side` is whoever struck it: an own goal (`kind: 'og'`) by home is away's. */
export const goal = (
  side: Seat,
  more: {
    readonly kind?: string;
    readonly person?: string;
    readonly assists?: readonly string[];
    readonly emptyNet?: boolean;
    readonly at?: At;
  } = {},
): Spec => event('goal', { ...by(side), ...more });

/** A penalty, and the suspension it starts. */
export const penalty = (
  side: Seat,
  suspensionClass: string,
  more: {
    readonly person?: string;
    readonly servedBy?: string;
    readonly reason?: string;
    readonly minutes?: number;
    readonly at?: At;
  } = {},
): Spec => event('suspension.start', { ...by(side), class: suspensionClass, ...more });

/** A shoot-out attempt. */
export const attempt = (side: Seat, scored: boolean): Spec =>
  event('shootout.attempt', { ...by(side), scored });

/** The specs numbered from seq 1, a second apart, as the server's ledger holds them, by another device. */
export const ledgerOf = (specs: readonly Spec[]): LedgerEvent[] =>
  specs.map((spec, i) => ({
    id: `ev-${i + 1}`,
    seq: i + 1,
    type: spec.type,
    payload: spec.payload,
    recordedAt: new Date(Date.parse('2026-12-26T14:00:00.000Z') + (i + 1) * 1000).toISOString(),
    voids: null,
    deviceLinkId: BROWSER_LINK,
  }));

/** The start, then the clock running from the first face-off. */
export const FACE_OFF: readonly Spec[] = [start(), clock(true, at('P1', 0))];
/** Level through three periods, the clock never started: overtime. */
export const TO_OVERTIME: readonly Spec[] = [start(), advance('P2'), advance('P3'), advance('FT')];
/** Level through overtime too: the shoot-out. */
export const TO_SHOOTOUT: readonly Spec[] = [...TO_OVERTIME, advance('FT')];
