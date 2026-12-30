import {
  foldMatchWithStoppage,
  outcomeOf,
  type MatchOutcome,
  type EventEnvelope,
  type FoldableModule,
  type LineupPair,
} from '@seazn/engine/core';
import { boardgame } from '@seazn/engine/sports/boardgame';
import { carrom } from '@seazn/engine/sports/carrom';
import { cricket } from '@seazn/engine/sports/cricket';
import { football } from '@seazn/engine/sports/football';
import { generic } from '@seazn/engine/sports/generic';
import { badminton, tabletennis, volleyball } from '@seazn/engine/sports/setbased';
import { tennis } from '@seazn/engine/sports/tennis';
import { badmintonCfg, refusalOf } from '@/domain/scoring/badmintonEngine';
import type { BadmintonTap } from '@/domain/scoring/badmintonPad';
import { carromRefusalOf, type CarromEngineMatch } from '@/domain/scoring/carromEngine';
import { chessCfg, chessRefusalOf } from '@/domain/scoring/chessEngine';
import { cricketRefusalOf, type CricketEngineMatch } from '@/domain/scoring/cricketEngine';
import { footballRefusalOf, type FootballEngineMatch } from '@/domain/scoring/footballEngine';
import { genericRefusalOf, type GenericEngineMatch } from '@/domain/scoring/genericEngine';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import type { PadSide } from '@/domain/scoring/padView';
import { periodRefusalOf, type PeriodEngineMatch } from '@/domain/scoring/periodEngine';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import { tableTennisCfg, tableTennisRefusalOf } from '@/domain/scoring/tableTennisEngine';
import {
  tennisLineupOf,
  tennisRefusalOf,
  type TennisEngineMatch,
} from '@/domain/scoring/tennisEngine';
import { volleyballCfg, volleyballRefusalOf } from '@/domain/scoring/volleyballEngine';
import { volleyballLineupOf } from '@/domain/scoring/volleyballLineup';
import { teamSheetOf } from '@/domain/scoring/teamSheet';
import {
  voidTargetOf,
  type AppendAnswer,
  type AppendBody,
  type Bootstrap,
  type BootstrapContext,
  type BootstrapScreen,
  type BootstrapSide,
  type Failure,
  type LedgerEvent,
} from '@/domain/scoring/wire';
import { DOUBLES_SAMPLE, SINGLES_SAMPLE, type FakePadSample } from '@/services/fakeBadmintonPad';
import type { ScoringPort } from '@/services/scoringPort';

/**
 * A FAKE scoring server for a laptop (AGENTS §10: build the fake first): the five calls of `ScoringPort`, answered as
 * the web answers them for one match, folded with the REAL engine, so a tap the engine refuses is refused here with
 * the engine's own word. The match is badminton unless the seed names another sport (`FakeMatchSeed.sport`; table tennis's
 * seeds are `fakeTableTennisPad`'s, chess's `fakeChessPad`'s, cricket's `fakeCricketPad`'s, football's `fakeFootballPad`'s, field hockey's
 * `fakeHockeyPad`'s, ice hockey's `fakeIceHockeyPad`'s, carrom's `fakeCarromPad`'s, generic's `fakeGenericPad`'s). It judges an append as the web does, with the engine and nothing
 * else: never the phone's own checks (`legalQueued`), or it would refuse what staging accepts. It keeps the server's order of questions (design §6.3, §7.3): the network, the
 * link, the fixture, a replayed key (answered from the ledger, even after the seq or the epoch has moved), the engine
 * epoch (the key is not consumed), the rules version (before the seq), the seq, the engine's fold, and last the bracket's
 * rule on what that fold leaves (`bracket`).
 *
 * Not copied from the web: its undo target rules (`UNDO_*`), which the pad's own Undo never offends (design §6.2).
 */
export type FakeSeedEvent = { readonly type: string; readonly payload: unknown };

/** The sports the fake can serve: the set-based ones the phone scores, chess (the engine's `boardgame`), cricket, football, the two hockeys, volleyball, tennis, carrom and generic. */
export type FakeSportKey =
  | 'badminton'
  | 'tabletennis'
  | 'boardgame'
  | 'cricket'
  | 'football'
  | 'hockey'
  | 'icehockey'
  | 'volleyball'
  | 'tennis'
  | 'carrom'
  | 'generic';

/** What the fake hands a sport's judge: the match's id, its config as the sport's schema read it and its two lineups. */
type FakeEngineMatch = {
  readonly fixtureId: string;
  readonly cfg: unknown;
  readonly lineups: LineupPair;
};

/**
 * What the fake needs of a sport: its engine module, its config, the engine's word on one new event, and the two lineups
 * the engine folds with, built from the seed's sides as the sport builds them on the phone (the set-based sports and chess
 * with `lineupOf`, cricket, football and the hockeys from their team sheets). The members are methods, not function-valued properties, on purpose: a
 * method's parameters are compared both ways, so a sport whose judge takes its own config type (`SetBasedCfg`,
 * `BoardgameCfg`, `CricketCfg`, `FootballCfg`) is also a `FakeSport`.
 */
type FakeSport = {
  readonly module: FoldableModule<unknown, unknown>;
  cfg(raw: unknown): unknown;
  refusalOf(match: FakeEngineMatch, events: readonly EventEnvelope[]): string | null;
  lineupsOf(sides: FakeMatchSeed['sides']): LineupPair;
};

/** Every row starting: the lineups of the set-based sports, of chess, of carrom and of generic (`lineupOf`). */
const startingLineups = (sides: FakeMatchSeed['sides']): LineupPair => ({
  home: lineupOf(sides.home),
  away: lineupOf(sides.away),
});

/** A sport played in periods, whichever its facts are: its own module, and the lineups its team sheets give. */
const periodSport = (sport: PeriodSport): FakeSport => ({
  module: sport.module,
  // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
  cfg: (raw) => sport.module.configSchema.parse(raw),
  // The web answers a refusal with its code; the reason the engine names is the console's, not the answer's.
  refusalOf: (match: PeriodEngineMatch, events) =>
    periodRefusalOf(sport, match, events)?.code ?? null,
  lineupsOf: (sides) => ({
    home: teamSheetOf(sides.home).lineup,
    away: teamSheetOf(sides.away).lineup,
  }),
});

const SPORTS: Readonly<Record<FakeSportKey, FakeSport>> = {
  badminton: { module: badminton, cfg: badmintonCfg, refusalOf, lineupsOf: startingLineups },
  tabletennis: {
    module: tabletennis,
    cfg: tableTennisCfg,
    refusalOf: tableTennisRefusalOf,
    lineupsOf: startingLineups,
  },
  boardgame: {
    module: boardgame,
    cfg: chessCfg,
    refusalOf: chessRefusalOf,
    lineupsOf: startingLineups,
  },
  volleyball: {
    module: volleyball,
    cfg: volleyballCfg,
    refusalOf: volleyballRefusalOf,
    // The team sheet and the pair order (ruling 186), as the web builds them.
    lineupsOf: (sides) => ({
      home: volleyballLineupOf(sides.home),
      away: volleyballLineupOf(sides.away),
    }),
  },
  tennis: {
    module: tennis,
    // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
    cfg: (raw) => tennis.configSchema.parse(raw),
    refusalOf: (match: TennisEngineMatch, events) => tennisRefusalOf(match, events),
    // The team sheet and the pair order, as the web builds them.
    lineupsOf: (sides) => ({
      home: tennisLineupOf(sides.home),
      away: tennisLineupOf(sides.away),
    }),
  },
  carrom: {
    module: carrom,
    // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
    cfg: (raw) => carrom.configSchema.parse(raw),
    refusalOf: (match: CarromEngineMatch, events) => carromRefusalOf(match, events),
    lineupsOf: startingLineups,
  },
  generic: {
    module: generic,
    // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
    cfg: (raw) => generic.configSchema.parse(raw),
    refusalOf: (match: GenericEngineMatch, events) => genericRefusalOf(match, events),
    lineupsOf: startingLineups,
  },
  cricket: {
    module: cricket,
    // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
    cfg: (raw) => cricket.configSchema.parse(raw),
    // The web answers a refusal with its code; the reason the engine names is the console's, not the answer's.
    refusalOf: (match: CricketEngineMatch, events) => cricketRefusalOf(match, events)?.code ?? null,
    lineupsOf: (sides) => ({
      home: teamSheetOf(sides.home).lineup,
      away: teamSheetOf(sides.away).lineup,
    }),
  },
  football: {
    module: football,
    // A seed's config is the fake's own: one the schema refuses is a bad seed, and throws.
    cfg: (raw) => football.configSchema.parse(raw),
    // The web answers a refusal with its code; the reason the engine names is the console's, not the answer's.
    refusalOf: (match: FootballEngineMatch, events) =>
      footballRefusalOf(match, events)?.code ?? null,
    lineupsOf: (sides) => ({
      home: teamSheetOf(sides.home).lineup,
      away: teamSheetOf(sides.away).lineup,
    }),
  },
  hockey: periodSport(HOCKEY),
  icehockey: periodSport(ICE_HOCKEY),
};

export type FakeMatchSeed = {
  readonly fixtureId: string;
  readonly linkId: string;
  /** The match's sport, folded with its own engine module and answered as its `sportKey`; unset is badminton. */
  readonly sport?: FakeSportKey;
  /** The match's config, as the endpoint sends it; the sport's schema fills what it leaves out. */
  readonly cfg: unknown;
  readonly rulesVersion: number;
  readonly epochRequired: number;
  readonly screen: BootstrapScreen;
  readonly viewOnlyReason?: string | null;
  readonly context: BootstrapContext;
  readonly sides: { readonly home: BootstrapSide; readonly away: BootstrapSide };
  /** What other scorers wrote before this phone met the match, in order. Folded strictly: a bad seed throws. */
  readonly events: readonly FakeSeedEvent[];
};

/** What a test does to the server. */
export type FakeServerControls = {
  /** Another scorer's event (the organiser's, a browser's): written now, judged by the engine; an illegal one throws. */
  addOtherScorerEvent(type: string, payload: unknown): LedgerEvent;
  /**
   * The organiser's web console writes an event: the web records it with `device_link_id` null (a device-link write always
   * carries its link), so it is no phone's. Judged by the engine; an illegal one throws.
   */
  addConsoleEvent(type: string, payload: unknown): LedgerEvent;
  /** The link is revoked: every call answers `LINK_REVOKED`. */
  revoke(): void;
  /** The organiser corrected the format: older `rules_version`s are refused; `cfg` is the corrected one, if it changed. */
  setRulesVersion(rulesVersion: number, cfg?: unknown): void;
  /** The server's floor for the engine epoch: a tap below it is `outdated`. */
  setEpochRequired(epoch: number): void;
  /** The next append is written, and its answer is lost: `offline`. */
  dropNextAnswer(): void;
  /** No network: every call is `offline` and nothing is written. */
  goOffline(on: boolean): void;
  /**
   * The organiser locks the result: a `core.finalize` from another scorer, then every new tap is 422 `ALREADY_DECIDED`
   * (`LOCKED_FIXTURE_STATUSES`, before the seq is looked at). A replayed key is still answered. The engine must take
   * the finalize, so a match nothing has decided throws.
   */
  finalize(): void;
  /**
   * Every new tap is refused 403 with this word, as the web does for `FORBIDDEN` (an organiser-only event, a finalized
   * fixture's undo); null lifts it. A replayed key is still answered. A carried-forward result is `carryForward`'s.
   */
  forbid(code: string | null): void;
  /**
   * The settled result has moved the competition on (a feed filled, the stage complete: `carried-forward.ts`); false
   * puts it back, as the web judges it live. While on, a decided, forfeited or abandoned match refuses every new tap 403
   * `RESULT_CARRIED_FORWARD` (a replayed key is still answered) and its bootstrap is the View-only screen with the
   * reason `carried_forward`, the status unchanged. A match still in play, and a finalized one (the lock, 422), are
   * not touched.
   */
  carryForward(on: boolean): void;
  /**
   * The match is in a knockout stage; false puts it back. While on, an event that leaves a generic match drawn is refused
   * 409 `LEVEL_RESULT_IN_BRACKET` (web append-event.ts), and nothing is written. A void is taken whatever it uncovers, or a
   * wrong point under a stored result could never be removed. Generic's alone here: another sport's level result is taken and
   * held for the organiser, whose status word (`needs_decision`) is not modelled. The web also refuses a `core.finalize`
   * with this code, for any sport whose level match still needs a decision; the fake refuses generic's only.
   * `told`: the bootstrap says so too (`needs_winner`), as the web does; without it, a web from before that field.
   */
  bracket(on: boolean, told?: boolean): void;
  /**
   * The organiser saved a side's team sheet on the web after the pad opened: the next bootstrap answers `side`, and the
   * engine judges later taps with its lineup. The ledger is not touched, so an event naming a person the new side
   * dropped is still judged.
   */
  setSide(which: 'home' | 'away', side: BootstrapSide): void;
  /**
   * A mexicano redraw deletes this match and moves its link to `fixtureId`: every call on the old match answers 409
   * `FIXTURE_PLAYERS_CHANGED`, and the bootstrap names the new one. The new match itself is not modelled.
   */
  moveLink(fixtureId: string): void;
  /** The next call, of any kind, is the door's 429 and waits this long; the call after it is answered as before. */
  rateLimit(retryAfterMs: number): void;
};

export type FakeScoringPort = ScoringPort & FakeServerControls;

/** The link the other scorers' events carry; never the phone's own. */
export const OTHER_SCORER_LINK_ID = 'fake-other-scorer';

const OFFLINE: Failure = { kind: 'offline' };
const REVOKED: Failure = { kind: 'linkDead', code: 'LINK_REVOKED' };
const NOT_FOUND: Failure = { kind: 'refused', status: 404, code: 'NOT_FOUND' };
const CARRIED_FORWARD: Failure = { kind: 'refused', status: 403, code: 'RESULT_CARRIED_FORWARD' };
const PLAYERS_MOVED: Failure = { kind: 'refused', status: 409, code: 'FIXTURE_PLAYERS_CHANGED' };
/** `SETTLED_FIXTURE_STATUSES` (web fixture-status.ts): ended, not locked. */
const SETTLED_OPEN: ReadonlySet<string> = new Set(['decided', 'forfeited', 'abandoned']);
/** Events are stamped from here, a second apart, so a ledger is the same on every run. */
const FIRST_EVENT_MS = Date.parse('2026-11-01T10:00:00.000Z');

type Server = {
  readonly seed: FakeMatchSeed;
  readonly sportKey: FakeSportKey;
  readonly sport: FakeSport;
  /** The sides as the bootstrap answers them now: the seed's until `setSide` changes one. */
  sides: FakeMatchSeed['sides'];
  /** The lineups the engine judges with, always built from `sides`. */
  lineups: LineupPair;
  readonly ledger: LedgerEvent[];
  /** Idempotency key → the event it wrote. */
  readonly keys: Map<string, { readonly seq: number; readonly eventId: string }>;
  rawCfg: unknown;
  /** The config as the sport's schema read it. */
  cfg: unknown;
  rulesVersion: number;
  epochRequired: number;
  revoked: boolean;
  offline: boolean;
  dropNext: boolean;
  finalized: boolean;
  /**
   * Whether the match is decided, as the status column holds it: set when an event is written, by the lineups then, and
   * never recomputed by a read (the web reads the column; `setSide` after the fact does not move it).
   */
  decidedStatus: boolean;
  forbidden: string | null;
  carried: boolean;
  bracket: boolean;
  bracketTold: boolean;
  limitMs: number | null;
  /** The match the link was moved to (`moveLink`), else null. */
  movedTo: string | null;
  /** Where an event's `recordedAt` comes from, in epoch ms; null: a second apart from `FIRST_EVENT_MS`. */
  readonly stamp: (() => number) | null;
};

/** Options of the fake server. */
export type FakeScoringOptions = {
  /**
   * Stamps each event the server writes (epoch ms), for a test on a clock of its own: the reconnect question counts only
   * what was recorded since the phone's taps (`CLOCK_SKEW_MS`), so such a test's server events and taps share one clock.
   * Unset, events are a second apart from a fixed start and a ledger is the same on every run.
   */
  readonly stamp?: () => number;
};

export function createFakeScoringPort(
  seed: FakeMatchSeed,
  options: FakeScoringOptions = {},
): FakeScoringPort {
  const sportKey = seed.sport ?? 'badminton';
  const sport = SPORTS[sportKey];
  const server: Server = {
    seed,
    sportKey,
    sport,
    sides: seed.sides,
    lineups: sport.lineupsOf(seed.sides),
    ledger: [],
    keys: new Map(),
    rawCfg: seed.cfg,
    cfg: sport.cfg(seed.cfg),
    rulesVersion: seed.rulesVersion,
    epochRequired: seed.epochRequired,
    revoked: false,
    offline: false,
    dropNext: false,
    finalized: false,
    decidedStatus: false,
    forbidden: null,
    carried: false,
    bracket: false,
    bracketTold: false,
    limitMs: null,
    movedTo: null,
    stamp: options.stamp ?? null,
  };
  for (const event of seed.events) writeOther(server, event.type, event.payload);
  return {
    ...reads(server),
    ...controls(server),
    append: async (_link, fixtureId, body) => append(server, fixtureId, body),
  };
}

function reads(server: Server): Omit<ScoringPort, 'append'> {
  const { seed } = server;
  return {
    bootstrap: async () => blocked(server, null) ?? { kind: 'ok', bootstrap: bootstrapOf(server) },
    events: async (_link, fixtureId, sinceSeq) =>
      blocked(server, fixtureId) ?? server.ledger.filter((event) => event.seq > sinceSeq),
    rules: async (_link, fixtureId) =>
      blocked(server, fixtureId) ?? {
        cfg: server.rawCfg,
        rulesVersion: server.rulesVersion,
        formatLine: null,
      },
    realtimeToken: async (_link, fixtureId) =>
      blocked(server, fixtureId) !== null
        ? null
        : {
            token: 'fake-realtime-token',
            channel: `fixture:${seed.fixtureId}`,
            url: 'https://fake.supabase.test',
            apikey: 'fake-anon-key',
          },
  };
}

function controls(server: Server): FakeServerControls {
  return {
    addOtherScorerEvent: (type, payload) => writeOther(server, type, payload),
    addConsoleEvent: (type, payload) => writeOther(server, type, payload, null),
    revoke: () => {
      server.revoked = true;
    },
    setRulesVersion: (rulesVersion, cfg) => {
      server.rulesVersion = rulesVersion;
      if (cfg !== undefined) {
        server.rawCfg = cfg;
        server.cfg = server.sport.cfg(cfg);
      }
    },
    setEpochRequired: (epoch) => {
      server.epochRequired = epoch;
    },
    dropNextAnswer: () => {
      server.dropNext = true;
    },
    goOffline: (on) => {
      server.offline = on;
    },
    finalize: () => {
      writeOther(server, 'core.finalize', {});
      server.finalized = true;
    },
    forbid: (code) => {
      server.forbidden = code;
    },
    carryForward: (on) => {
      server.carried = on;
    },
    bracket: (on, told = false) => {
      server.bracket = on;
      server.bracketTold = on && told;
    },
    setSide: (which, side) => {
      server.sides = { ...server.sides, [which]: side };
      server.lineups = server.sport.lineupsOf(server.sides);
    },
    moveLink: (fixtureId) => {
      server.movedTo = fixtureId;
    },
    rateLimit: (retryAfterMs) => {
      server.limitMs = retryAfterMs;
    },
  };
}

/** What stops a call before it reaches the match: no network, a throttle, a dead link, another fixture. */
function blocked(server: Server, fixtureId: string | null): Failure | null {
  if (server.offline) return OFFLINE;
  if (server.limitMs !== null) {
    const retryAfterMs = server.limitMs;
    server.limitMs = null;
    return { kind: 'rateLimited', retryAfterMs };
  }
  if (server.revoked) return REVOKED;
  if (server.movedTo !== null && fixtureId === server.seed.fixtureId) return PLAYERS_MOVED;
  return fixtureId !== null && fixtureId !== server.seed.fixtureId ? NOT_FOUND : null;
}

function append(server: Server, fixtureId: string, body: AppendBody): AppendAnswer {
  const answer = judged(server, fixtureId, body);
  if (!server.dropNext) return answer;
  server.dropNext = false;
  return OFFLINE;
}

/** The server's order of questions, ending in the engine. */
function judged(server: Server, fixtureId: string, body: AppendBody): AppendAnswer {
  const stopped = blocked(server, fixtureId);
  if (stopped !== null) return stopped;
  const replay = server.keys.get(body.idempotency_key);
  if (replay !== undefined) return accepted(server, replay.seq, replay.eventId);
  const refusal = locked(server) ?? preflight(server, body);
  if (refusal !== null) return refusal;
  const written = write(server, body.type, body.payload, server.seed.linkId, body.idempotency_key);
  if ('refused' in written) return refusedWrite(written.refused);
  return accepted(server, written.seq, written.id);
}

/** The one word a write is refused with that is a conflict on the web (`http.ts`); the engine's own are all 422. */
const LEVEL_IN_BRACKET = 'LEVEL_RESULT_IN_BRACKET';

const refusedWrite = (code: string): Failure => ({
  kind: 'refused',
  status: code === LEVEL_IN_BRACKET ? 409 : 422,
  code,
});

/**
 * What the web refuses before the epoch, the rules and the seq: a forbidden writer (403), a locked fixture (422
 * `ALREADY_DECIDED`, as `appendEvent` does for `finalized` and `cancelled`).
 */
function locked(server: Server): Failure | null {
  if (server.forbidden !== null) return { kind: 'refused', status: 403, code: server.forbidden };
  if (carriedForward(server)) return CARRIED_FORWARD;
  return server.finalized ? { kind: 'refused', status: 422, code: 'ALREADY_DECIDED' } : null;
}

/** `resultCarriedForward`: only a settled, open fixture can have been (a live tap never pays for the query). */
const carriedForward = (server: Server): boolean =>
  server.carried && SETTLED_OPEN.has(statusOf(server));

/** Whether `body` names two entrants that are not the match's, home then away; a body that names none is not checked. */
function sidesMoved(server: Server, { sides }: AppendBody): boolean {
  if (sides === undefined) return false;
  const { home, away } = server.sides;
  return sides.home !== home.entrantId || sides.away !== away.entrantId;
}

/** The epoch (the key is not consumed), the sides, the rules version (before the seq), then the seq. */
function preflight(server: Server, body: AppendBody): Failure | null {
  if (body.engine_epoch < server.epochRequired) {
    return { kind: 'outdated', required: server.epochRequired };
  }
  if (sidesMoved(server, body)) return PLAYERS_MOVED;
  if (body.rules_version !== server.rulesVersion) {
    return { kind: 'rulesChanged', rulesVersion: server.rulesVersion };
  }
  const tip = server.ledger.length;
  return body.expected_seq === tip ? null : { kind: 'seqConflict', currentSeq: tip };
}

const accepted = (server: Server, seq: number, eventId: string): AppendAnswer => ({
  kind: 'accepted',
  seq,
  eventId,
  rulesVersion: server.rulesVersion,
});

/** Writes an event at the tip if the engine takes it, and then the bracket: the event, or the code that refused it. */
function write(
  server: Server,
  type: string,
  payload: unknown,
  deviceLinkId: string | null,
  key?: string,
): LedgerEvent | { readonly refused: string } {
  const seq = server.ledger.length + 1;
  const voids = voidTargetOf(type, payload);
  const event: LedgerEvent = {
    id: `fake-event-${seq}`,
    seq,
    type,
    payload,
    recordedAt: new Date(server.stamp?.() ?? FIRST_EVENT_MS + seq * 1000).toISOString(),
    voids,
    deviceLinkId,
  };
  const ledger = [...server.ledger, event];
  const code = engineRefusal(server, ledger);
  if (code !== null) return { refused: code };
  const outcome = foldOutcome(server, ledger);
  if (levelInBracket(server, type, outcome)) return { refused: LEVEL_IN_BRACKET };
  server.ledger.push(event);
  server.decidedStatus = outcome !== null;
  if (key !== undefined) server.keys.set(key, { seq, eventId: event.id });
  return event;
}

/** The web's bracket rule, asked of the outcome the event leaves, after the engine has taken it (`bracket`). */
const levelInBracket = (server: Server, type: string, outcome: MatchOutcome | null): boolean =>
  server.bracket &&
  server.sportKey === 'generic' &&
  type !== 'core.void' &&
  outcome?.kind === 'draw';

/** An event from another scorer, which the engine must take: a refusal is the test's or the seed's mistake. */
function writeOther(
  server: Server,
  type: string,
  payload: unknown,
  link: string | null = OTHER_SCORER_LINK_ID,
): LedgerEvent {
  const event = write(server, type, payload, link);
  if ('refused' in event)
    throw new Error(`the fake refused another scorer's ${type}: ${event.refused}`);
  return event;
}

/** Folds the ledger with its last event under validation, as the server does; null when the engine takes it. */
function engineRefusal(server: Server, ledger: readonly LedgerEvent[]): string | null {
  const envelopes = ledger.map((event) => envelopeOf(server.seed.fixtureId, event));
  return server.sport.refusalOf(engineMatch(server), envelopes);
}

const engineMatch = (server: Server): FakeEngineMatch => ({
  fixtureId: server.seed.fixtureId,
  cfg: server.cfg,
  lineups: server.lineups,
});

function bootstrapOf(server: Server): Bootstrap {
  const { seed } = server;
  const tip = server.ledger.length;
  return {
    fixtureId: server.movedTo ?? seed.fixtureId,
    linkId: seed.linkId,
    sportKey: server.sportKey,
    moduleVersion: '1.0.0',
    cfg: server.rawCfg,
    rulesVersion: server.rulesVersion,
    epochRequired: server.epochRequired,
    ...(server.bracketTold ? { needsWinner: true } : {}),
    ...screenOf(server),
    context: seed.context,
    sides: server.sides,
    lastSeq: tip,
    status: statusOf(server),
  };
}

/** The View-only screen a carried-forward result gets (`scanScreen`), else the seed's own screen and reason. */
function screenOf(server: Server): Pick<Bootstrap, 'screen' | 'viewOnlyReason'> {
  if (carriedForward(server)) return { screen: 'viewOnly', viewOnlyReason: 'carried_forward' };
  return { screen: server.seed.screen, viewOnlyReason: server.seed.viewOnlyReason ?? null };
}

/** `fixtures.status` as the web derives it from the ledger (`fixtureStatusFromFold`): the first rule that matches. */
function statusOf(server: Server): string {
  if (server.finalized) return 'finalized';
  const voided = new Set(
    server.ledger.flatMap((event) => (event.voids === null ? [] : [event.voids])),
  );
  const has = (type: string) =>
    server.ledger.some((event) => event.type === type && !voided.has(event.id));
  if (has('core.forfeit')) return 'forfeited';
  if (server.decidedStatus) return 'decided';
  return has('core.start') ? 'in_play' : 'scheduled';
}

/**
 * How a ledger leaves the match, null while nothing decides it: the engine's effective outcome (`outcomeOf`, the one reader
 * of a fold's outcome), so an organiser's settle over a level game, which the module's own state never sees, counts as the
 * web counts it.
 */
function foldOutcome(server: Server, ledger: readonly LedgerEvent[]): MatchOutcome | null {
  const { module } = server.sport;
  const folded = foldMatchWithStoppage(
    module,
    server.cfg,
    server.lineups,
    ledger.map((event) => envelopeOf(server.seed.fixtureId, event)),
  );
  return outcomeOf(module, folded);
}

// ---------------------------------------------------------------------------------------------------------------
// The preview's two matches, as seeds
// ---------------------------------------------------------------------------------------------------------------

const ENTRANT: Readonly<Record<PadSide, string>> = { first: 'ent-home', second: 'ent-away' };

function sideOf(sample: FakePadSample, side: PadSide): BootstrapSide {
  const entrantId = ENTRANT[side];
  const players = sample.sides[side].players;
  const pair = players.length > 1;
  return {
    entrantId,
    name: players.join(' / '),
    kind: pair ? 'pair' : 'individual',
    members: players.map((fullName, i) => ({ personId: `${entrantId}-p${i + 1}`, fullName })),
    lineup: players.map((_, i) => ({
      personId: `${entrantId}-p${i + 1}`,
      pairOrder: pair ? i + 1 : null,
    })),
  };
}

/**
 * The taps already on a sample's sheet, as the events a server would hold. The first rally after the start carries the
 * server picked at the start (`serving`, design §7.3); a tap with no event shape here is refused, never guessed.
 */
function eventsOfTaps(taps: readonly BadmintonTap[]): FakeSeedEvent[] {
  let serving: string | null = null;
  return taps.map((tap): FakeSeedEvent => {
    if (tap.kind === 'start') {
      serving = ENTRANT[tap.server];
      return { type: 'core.start', payload: {} };
    }
    if (tap.kind !== 'rally')
      throw new Error(`the fake cannot write a ${tap.kind} tap as an event`);
    const payload = { wonBy: ENTRANT[tap.side], ...(serving === null ? {} : { serving }) };
    serving = null;
    return { type: 'badminton.rally', payload };
  });
}

/** A preview sample as a seed: the same names and context, the other scorers' taps as the ledger. */
export function seedFromPadSample(
  sample: FakePadSample,
  ids: { readonly fixtureId?: string; readonly linkId?: string } = {},
): FakeMatchSeed {
  return {
    fixtureId: ids.fixtureId ?? 'fake-fixture',
    linkId: ids.linkId ?? 'fake-link',
    cfg: badmintonCfg({}),
    rulesVersion: 0,
    epochRequired: 3,
    screen: 'pad',
    context: sample.context,
    sides: { home: sideOf(sample, 'first'), away: sideOf(sample, 'second') },
    events: eventsOfTaps(sample.others ?? []),
  };
}

export const SINGLES_SEED: FakeMatchSeed = seedFromPadSample(SINGLES_SAMPLE, {
  fixtureId: 'fake-singles',
  linkId: 'fake-link-singles',
});
export const DOUBLES_SEED: FakeMatchSeed = seedFromPadSample(DOUBLES_SAMPLE, {
  fixtureId: 'fake-doubles',
  linkId: 'fake-link-doubles',
});
