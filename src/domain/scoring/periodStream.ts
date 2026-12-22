import { EngineError, foldMatch, type EventEnvelope } from '@seazn/engine/core';
import {
  anchorBase,
  newestStamp,
  overtaken,
  stampBase,
  type AnchorEvent,
  type ClockBase,
} from '@/domain/scoring/matchClock';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { PadSide } from '@/domain/scoring/padView';
import type { PeriodPeople } from '@/domain/scoring/periodDone';
import { periodCfg, periodRefusalOf, type PeriodEngineMatch } from '@/domain/scoring/periodEngine';
import { periodRestamp } from '@/domain/scoring/periodRestamp';
import type { PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { SportFoldInput, Unfoldable } from '@/domain/scoring/scoringSport';
import { envelopeOf, queuedEnvelopeOf } from '@/domain/scoring/setBasedEngine';
import { voidedIn, voidsAgain } from '@/domain/scoring/setBasedFold';
import type { LedgerEntry } from '@/domain/scoring/setBasedLedgerHistory';
import { seatsOf, type Seats } from '@/domain/scoring/setBasedSides';
import { teamSheetOf } from '@/domain/scoring/teamSheet';
import { matchContextOf, type Bootstrap, type BootstrapSide } from '@/domain/scoring/wire';

/**
 * What the fold of a match played in periods folds (S2-8 design §7): the match the bootstrap names, and the stream the
 * server would hold, its ledger with this phone's queued taps on top. `periodFold.ts` folds it.
 *
 * Each queued tap is RESTAMPED against the stream before it (`periodRestamp`), as its send will be, and judged as the
 * server would judge its append: an illegal tap is skipped, never shown, and the ones behind it are judged without it
 * (`legal`, which sync's `revalidate` takes). Without the restamp an offline goal overtaken by a console's later stamp
 * would be refused here (`NON_MONOTONIC_TIME`) and dropped before it was ever sent.
 */

/** The match, from the bootstrap: what the engine folds it with, and who and what the pad names. */
export type PeriodMatch = {
  readonly engine: PeriodEngineMatch;
  /** Every phase a stamp can name, in the order they are played. */
  readonly phases: readonly string[];
  readonly seats: Seats;
  readonly teams: Readonly<
    Record<PadSide, { readonly sheet: boolean; readonly players: readonly PeriodPlayer[] }>
  >;
  readonly people: PeriodPeople;
  readonly context: MatchContext;
};

/** A queued tap's payload as tapped, and the clock its stamp is on: what the clock's anchor reads. */
type Tapped = { readonly payload: unknown; readonly base: ClockBase };

export type PeriodStream = {
  readonly envelopes: EventEnvelope[];
  readonly entries: LedgerEntry[];
  /** The queued taps the match still takes, by key, in order. */
  readonly legal: string[];
  /** By the queued tap's envelope id. */
  readonly tapped: Map<string, Tapped>;
};

/** The match a bootstrap names, or why it is none: a seat with no entrant, a config the engine refuses. */
export function matchOf(sport: PeriodSport, bootstrap: Bootstrap): PeriodMatch | Unfoldable {
  const seats = seatsOf(bootstrap);
  const context = matchContextOf(bootstrap);
  if (seats === null || context === null) return 'sides';
  const cfg = periodCfg(sport, bootstrap.cfg);
  if (cfg === null) return 'cfg';
  const home = teamSheetOf(seats.first);
  const away = teamSheetOf(seats.second);
  const people: PeriodPeople = {
    entrants: { first: seats.first.entrantId, second: seats.second.entrantId },
    players: { first: peopleOf(sport, seats.first), second: peopleOf(sport, seats.second) },
  };
  return {
    engine: {
      fixtureId: bootstrap.fixtureId,
      cfg,
      lineups: { home: home.lineup, away: away.lineup },
    },
    phases: sport.module.playPhases(cfg),
    seats,
    teams: {
      first: { sheet: home.sheet, players: playersOf(home.lineup.slots, people.players.first) },
      second: { sheet: away.sheet, players: playersOf(away.lineup.slots, people.players.second) },
    },
    people,
    context,
  };
}

/** A side's people by id: the name as typed, and what the team sheet's row says of them, if there is one. */
function peopleOf(sport: PeriodSport, seat: BootstrapSide): ReadonlyMap<string, PeriodPlayer> {
  const rows = new Map(seat.lineup.map((row) => [row.personId, row]));
  return new Map(
    seat.members.map(({ personId, fullName }) => [
      personId,
      {
        personId,
        name: fullName,
        number: rows.get(personId)?.squadNumber ?? null,
        keeper: rows.get(personId)?.positionKey === sport.keeperPosition,
      },
    ]),
  );
}

type Slots = PeriodEngineMatch['lineups']['home']['slots'];

/**
 * The players a sheet lists: the whole team sheet, starters first, then the bench, since anyone may be on (ruling 285).
 * A coach or another official is on the sheet and never on the field, so is not among them (a row with no role plays).
 */
function playersOf(
  slots: Slots,
  people: ReadonlyMap<string, PeriodPlayer>,
): readonly PeriodPlayer[] {
  const playing = slots.filter((slot) => slot.role === undefined);
  return [
    ...playing.filter((slot) => slot.slot === 'starting'),
    ...playing.filter((slot) => slot.slot !== 'starting'),
  ].flatMap((slot) => people.get(slot.personId) ?? []);
}

/** The ledger, then this phone's queued taps on top, as the server would hold them. */
export function streamOf(
  sport: PeriodSport,
  match: PeriodMatch,
  input: SportFoldInput,
): PeriodStream {
  const own = new Set(input.ownEventIds);
  const envelopes = input.ledger.map((event) => envelopeOf(match.engine.fixtureId, event));
  const entries: LedgerEntry[] = envelopes.map((envelope) => ({
    envelope,
    own: own.has(envelope.id),
    sending: false,
  }));
  const stream: PeriodStream = { envelopes, entries, legal: [], tapped: new Map() };
  for (const tap of input.queued) queuedOnto(sport, match, input, stream, tap);
  return stream;
}

/**
 * One queued tap onto the stream, if the server would take it. A clock tap another screen overtook stays the queue's,
 * since its send withdraws it (`overtaken`), but the match is drawn without it. The clock's anchor reads a tap's stamp as
 * tapped, never the one the restamp raised it to, so the phone's clock does not jump while it waits.
 */
function queuedOnto(
  sport: PeriodSport,
  match: PeriodMatch,
  input: SportFoldInput,
  stream: PeriodStream,
  tap: QueuedEvent,
): void {
  const { envelopes } = stream;
  if (overtaken(tap, input.ledger, input.bootstrap.linkId, input.ownEventIds, sport.clock)) {
    stream.legal.push(tap.key);
    return;
  }
  const floor = newestStamp(standingOf(envelopes));
  const phase = phaseAfter(sport, match, envelopes);
  const payload = periodRestamp(sport, tap.type, tap.payload, floor, phase, match.phases);
  const seq = (envelopes[envelopes.length - 1]?.seq ?? 0) + 1;
  const envelope = queuedEnvelopeOf(match.engine.fixtureId, { ...tap, payload }, seq);
  if (voidsAgain(envelopes, envelope)) return;
  if (periodRefusalOf(sport, match.engine, [...envelopes, envelope]) !== null) return;
  stream.legal.push(tap.key);
  envelopes.push(envelope);
  stream.entries.push({ envelope, own: true, sending: true });
  stream.tapped.set(envelope.id, { payload: tap.payload, base: stampBase(tap) });
}

/** The events still in the match: no void, and nothing a void takes back. */
export function standingOf(envelopes: readonly EventEnvelope[]): readonly EventEnvelope[] {
  const voided = voidedIn(envelopes);
  return envelopes.filter((envelope) => envelope.voids === undefined && !voided.has(envelope.id));
}

/** The engine's phase after `envelopes`; before the start for a stream it will not replay (the fold then says so). */
function phaseAfter(
  sport: PeriodSport,
  { engine }: PeriodMatch,
  envelopes: readonly EventEnvelope[],
): string {
  try {
    return foldMatch(sport.module, engine.cfg, engine.lineups, envelopes).phase;
  } catch (error) {
    if (EngineError.is(error)) return 'pre';
    throw error;
  }
}

/**
 * The stream's events as the clock reads them, in order: the ledger's at its `recorded_at`, on the clock `anchorBase`
 * names; a queued tap's on its own stamp's clock, with its payload as tapped.
 */
export function anchorEventsOf(
  input: SportFoldInput,
  stream: PeriodStream,
): readonly AnchorEvent[] {
  const voided = voidedIn(stream.envelopes);
  return stream.entries.map(({ envelope }, index) => {
    const event = input.ledger[index];
    const tapped = stream.tapped.get(envelope.id);
    return {
      type: envelope.type,
      payload: tapped?.payload ?? envelope.payload,
      atMs: Date.parse(envelope.recordedAt),
      base: event === undefined ? (tapped?.base ?? 'device') : anchorBase(event, input.ownEventIds),
      standing: !voided.has(envelope.id),
    };
  });
}
