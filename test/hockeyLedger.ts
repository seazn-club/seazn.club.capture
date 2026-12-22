import { foldEpochOf } from '@seazn/engine/sport';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { Bootstrap, BootstrapSide, LedgerEvent } from '@/domain/scoring/wire';

/**
 * Literal field hockey ledgers for the hockey tests (S2-8 plan Task 2), `footballLedger`'s twin: a bootstrap as the
 * endpoint sends it, team sheet and all, and events written the way the web's ledger holds them. Only the inputs are
 * built here; every expected value is written out in the test that asserts it, never computed by the fold.
 */

export const HOME_ENTRANT = 'ent-home';
export const AWAY_ENTRANT = 'ent-away';
export const PHONE_LINK = 'link-phone';
export const BROWSER_LINK = 'link-browser';

/** A squad of 16: 1–11 start (1 in goal), 12–16 on the bench, each wearing their number. */
const SQUAD = 16;
const STARTERS = 11;

function team(entrantId: string, prefix: 'H' | 'A', club: 'Home' | 'Away'): BootstrapSide {
  const numbers = Array.from({ length: SQUAD }, (_, i) => i + 1);
  return {
    entrantId,
    name: `${club} HC`,
    kind: 'team',
    members: numbers.map((n) => ({ personId: `${prefix}-p${n}`, fullName: `${club} Player ${n}` })),
    lineup: numbers.map((n) => ({
      personId: `${prefix}-p${n}`,
      pairOrder: null,
      slot: n <= STARTERS ? 'starting' : 'bench',
      orderNo: n,
      role: 'player',
      squadNumber: n,
      ...(n === 1 ? { positionKey: 'GK' } : {}),
    })),
  };
}

/** `H-p1`…`H-p16`, "Home Player 1"…: a team sheet as the web's bootstrap sends it. */
export const HOME: BootstrapSide = team(HOME_ENTRANT, 'H', 'Home');
/** `A-p1`…`A-p16`, "Away Player 1"…. */
export const AWAY: BootstrapSide = team(AWAY_ENTRANT, 'A', 'Away');

/** FIH outdoor: four quarters of 15, a draw stands. The engine's defaults, as the endpoint may send them. */
export const LEAGUE = {} as const;
/** The FIH shoot-out after a draw: five one-on-ones of 8 seconds (GTR Appendix 12). */
export const HOCKEY_SO = { shootout: { attempts: 5, clockSeconds: 8 } } as const;

/** A knockout tie with both team sheets, on the pad. */
export const MATCH: Bootstrap = {
  fixtureId: 'fx-hk-1',
  linkId: PHONE_LINK,
  sportKey: 'hockey',
  moduleVersion: '1.0.0',
  cfg: HOCKEY_SO,
  rulesVersion: 1,
  epochRequired: foldEpochOf('hockey'),
  screen: 'pad',
  viewOnlyReason: null,
  context: {
    competition: 'County Cup 2026',
    division: 'Open Age',
    round: 'Quarter-final',
    match: 'QF 2',
  },
  sides: { home: HOME, away: AWAY },
  lastSeq: 0,
  status: 'in_play',
};

/** The same match under another config. */
export const withCfg = (bootstrap: Bootstrap, cfg: unknown): Bootstrap => ({ ...bootstrap, cfg });

/** A side's rows as an older web sends them: the people, no slot, number, position or role. */
const withoutSlots = (side: BootstrapSide): BootstrapSide => ({
  ...side,
  lineup: side.lineup.map(({ personId }) => ({ personId, pairOrder: null })),
});

/** Rows but no team sheet on them (a web older than the team sheet): the fold takes every row as starting. */
export const NO_SLOTS: Bootstrap = {
  ...MATCH,
  sides: { home: withoutSlots(HOME), away: withoutSlots(AWAY) },
};

/** No rows at all: the organiser set no team sheet. */
export const NO_SHEET: Bootstrap = {
  ...MATCH,
  sides: { home: { ...HOME, lineup: [] }, away: { ...AWAY, lineup: [] } },
};

/** An event before it is numbered: what was recorded, and by which link (the ledger's unless said). */
export type Spec = {
  readonly type: string;
  readonly payload: unknown;
  /** The id of the event a `core.void` voids. */
  readonly voids?: string;
  readonly link?: string | null;
};

export type Seat = 'H' | 'A';
/** A match-time stamp: the period and the seconds into it. */
export type At = { readonly period: string; readonly elapsed: number };

export const at = (period: string, elapsed: number): At => ({ period, elapsed });
const entrant = (side: Seat) => (side === 'H' ? HOME_ENTRANT : AWAY_ENTRANT);

/** The payload's fields that were given: the engine's schemas are strict, and absent is not `undefined`. */
const given = (fields: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

export const start = (): Spec => ({ type: 'core.start', payload: {} });

/** Start (running) or Pause, stamped with the match time it was tapped at, or unstamped. */
export const clock = (running: boolean, stamp?: At): Spec => ({
  type: 'hockey.clock',
  payload: given({ running, at: stamp }),
});

/** A goal. `by` is whoever struck it: an own goal (`kind: 'og'`) by home is away's. */
export const goal = (more: {
  readonly by: Seat;
  readonly kind?: string;
  readonly person?: string;
  readonly emptyNet?: boolean;
  readonly at?: At;
}): Spec => ({ type: 'hockey.goal', payload: given({ ...more, by: entrant(more.by) }) });

/** A card, and the suspension it starts. */
export const suspension = (more: {
  readonly by: Seat;
  readonly class: string;
  readonly person?: string;
  readonly reason?: string;
  readonly minutes?: number;
  readonly at?: At;
}): Spec => ({
  type: 'hockey.suspension.start',
  payload: given({ ...more, by: entrant(more.by) }),
});

export const suspensionEnd = (more: {
  readonly by: Seat;
  readonly class?: string;
  readonly person?: string;
  readonly at?: At;
}): Spec => ({ type: 'hockey.suspension.end', payload: given({ ...more, by: entrant(more.by) }) });

/** The end of a period, naming the next one (`Q2` …), or `FT` after the last. */
export const advance = (to: string, stamp?: At): Spec => ({
  type: 'hockey.period.advance',
  payload: given({ to, at: stamp }),
});

export const setPiece = (more: {
  readonly by: Seat;
  readonly kind: string;
  readonly outcome?: 'scored' | 'saved' | 'missed' | 'post';
  readonly person?: string;
  readonly at?: At;
}): Spec => ({ type: 'hockey.set_piece', payload: given({ ...more, by: entrant(more.by) }) });

export const shot = (more: {
  readonly by: Seat;
  readonly outcome: 'scored' | 'saved' | 'missed' | 'blocked';
  readonly person?: string;
  readonly at?: At;
}): Spec => ({ type: 'hockey.shot', payload: given({ ...more, by: entrant(more.by) }) });

/** A shoot-out attempt; `void` is a retake. */
export const attempt = (more: {
  readonly by: Seat;
  readonly scored: boolean;
  readonly void?: boolean;
  readonly person?: string;
}): Spec => ({
  type: 'hockey.shootout.attempt',
  payload: given({ ...more, by: entrant(more.by) }),
});

/** The organiser's forfeit: `by` is the side at fault, or both. The phone never sends one. */
export const forfeit = (by: Seat | 'both', reason: string): Spec => ({
  type: 'core.forfeit',
  payload: { by: by === 'both' ? 'both' : entrant(by), reason },
});

/** The organiser's abandon. The phone never sends one. */
export const abandon = (reason: string): Spec => ({ type: 'core.abandon', payload: { reason } });

/** The organiser's settle of a level or an abandoned match, sending `winner` through. The phone never sends one. */
export const settle = (winner: Seat, method: 'lot' | 'higher_seed' | 'organiser'): Spec => ({
  type: 'core.settle',
  payload: { winner: entrant(winner), method },
});

/** A void of the event `id`, as the web keeps it: the target in the payload and in `voids_event_id`. */
export const voiding = (id: string): Spec => ({
  type: 'core.void',
  payload: { event_id: id },
  voids: id,
});

/** The id `ledgerOf` gives the event at `seq`. */
export const eventId = (seq: number) => `ev-${seq}`;

/** Where a ledger's clock starts unless the test says: the first event is a second after it. */
export const LEDGER_FROM = '2026-12-26T14:00:00.000Z';
/** When a queued tap was made unless the test says. */
export const QUEUED_AT = '2026-12-26T14:30:00.000Z';

/**
 * The specs numbered from seq 1, as the server's ledger holds them, a second apart from `recordedFrom` on, every one by
 * `deviceLinkId` (another device's unless said; null is the phone's own stand-in) unless a spec names its own link.
 */
export function ledgerOf(
  specs: readonly Spec[],
  options: { readonly recordedFrom?: string; readonly deviceLinkId?: string | null } = {},
): LedgerEvent[] {
  const from = Date.parse(options.recordedFrom ?? LEDGER_FROM);
  const link = options.deviceLinkId === undefined ? BROWSER_LINK : options.deviceLinkId;
  return specs.map((spec, i) => ({
    id: eventId(i + 1),
    seq: i + 1,
    type: spec.type,
    payload: spec.payload,
    recordedAt: new Date(from + (i + 1) * 1000).toISOString(),
    voids: spec.voids ?? null,
    deviceLinkId: spec.link === undefined ? link : spec.link,
  }));
}

/** A tap this phone queued, as the queue file holds it. */
export function queuedOf(key: string, spec: Spec, createdAt: string = QUEUED_AT): QueuedEvent {
  return { key, type: spec.type, payload: spec.payload, rulesVersion: 1, createdAt, attempts: 0 };
}
