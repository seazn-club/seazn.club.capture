import { gameTimeOf, type EventEnvelope, type GameTime } from '@seazn/engine/core';
import { isRecord } from '@/domain/credentials/wire';
import type { PadSide } from '@/domain/scoring/padView';
import type { PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * What an event did, for the sports played in periods (S2-8 design §7): the one vocabulary the last-tap line and History
 * speak. It reads the ledger's payloads as they stand, so another scorer's event says what this phone's own would.
 */

/** How the organiser ended the match: the engine's forfeit reasons, a forfeit by both sides, and an abandon. */
export type PeriodEnding =
  'walkover' | 'retired' | 'disqualified' | 'withdrew' | 'doubleWalkover' | 'abandoned';

/** How the organiser settled a level or an abandoned match: the engine's words. */
export const SETTLE_METHODS = ['lot', 'higher_seed', 'organiser'] as const;
export type PeriodSettleMethod = (typeof SETTLE_METHODS)[number];

/**
 * What a standing event did. A goal's `side` is the side CREDITED (an own goal by an away player is home's goal); its
 * `person` is whoever put it in. `at` is the event's stamp, or null. A class, a kind, a piece or an outcome is the
 * engine's own word, which the dictionary may not know.
 */
export type PeriodDone =
  | { readonly kind: 'start' }
  | { readonly kind: 'clock'; readonly running: boolean; readonly at: GameTime | null }
  /** A clock event that moved the time and nothing else (`correctionsIn`): a Correct, a resync, a second Start. */
  | { readonly kind: 'clockCorrect'; readonly at: GameTime | null }
  | {
      readonly kind: 'goal';
      readonly side: PadSide;
      readonly goalKind: string | null;
      readonly person: PeriodPlayer | null;
      /** Whoever set it up, in order: there only where one the phone can name is recorded. */
      readonly assists?: readonly PeriodPlayer[];
      readonly at: GameTime | null;
    }
  | {
      readonly kind: 'suspension';
      readonly side: PadSide;
      readonly class: string;
      readonly person: PeriodPlayer | null;
      readonly at: GameTime | null;
    }
  | {
      readonly kind: 'suspensionEnd';
      readonly side: PadSide;
      /** Null for an end that names no class: it ends the team's first running one. */
      readonly class: string | null;
      readonly person: PeriodPlayer | null;
      readonly at: GameTime | null;
    }
  | {
      readonly kind: 'setPiece';
      readonly side: PadSide;
      readonly piece: string;
      /** Null for one recorded as awarded, with no outcome (ruling 289). */
      readonly outcome: string | null;
      readonly person: PeriodPlayer | null;
      readonly at: GameTime | null;
    }
  | {
      readonly kind: 'shot';
      readonly side: PadSide;
      readonly outcome: string;
      readonly person: PeriodPlayer | null;
      readonly at: GameTime | null;
    }
  /** The end of `ended`, the engine's phase it closed. */
  | { readonly kind: 'period'; readonly ended: string; readonly at: GameTime | null }
  | {
      readonly kind: 'attempt';
      readonly side: PadSide;
      readonly person: PeriodPlayer | null;
      readonly scored: boolean;
      /** A retake: it counts for nothing and its team goes again. */
      readonly void: boolean;
    }
  /** The organiser's: `side` is the side at fault, null for a forfeit by both and an abandon. */
  | { readonly kind: 'ending'; readonly ending: PeriodEnding; readonly side: PadSide | null }
  /** The organiser's settle: who went through, and how it was decided. The score stays as played. */
  | {
      readonly kind: 'settled';
      readonly winner: PadSide;
      readonly method: PeriodSettleMethod;
    };

/** The organiser's settle. */
export type PeriodSettled = Extract<PeriodDone, { readonly kind: 'settled' }>;

/** Who an event can name: each side's entrant, and its people by id. */
export type PeriodPeople = {
  readonly entrants: Readonly<Record<PadSide, string>>;
  readonly players: Readonly<Record<PadSide, ReadonlyMap<string, PeriodPlayer>>>;
};

/** The words after the sport's key in its event types. */
type PeriodEventWord =
  | 'goal'
  | 'suspension.start'
  | 'suspension.end'
  | 'set_piece'
  | 'shot'
  | 'shootout.attempt'
  | 'period.advance'
  | 'clock';

/** The engine's type of one of the sport's events: every period sport names them alike after its own key. */
export const periodEventType = (sport: PeriodSport, word: PeriodEventWord): string =>
  `${sport.key}.${word}`;

/** The seat an engine side sits in, and the other seat. */
export const seatOf = (side: 'home' | 'away'): PadSide => (side === 'home' ? 'first' : 'second');
export const otherSide = (side: PadSide): PadSide => (side === 'first' ? 'second' : 'first');

/** A person the side lists, or null for nobody named and for an id the phone does not know. */
export const playerIn = (
  people: PeriodPeople,
  side: PadSide,
  personId: unknown,
): PeriodPlayer | null =>
  typeof personId === 'string' ? (people.players[side].get(personId) ?? null) : null;

/**
 * What an event did, or null for one the pad has no words for (a void, a note, a line change). `recordedIn` is the
 * engine's phase it was recorded in: the phase a period's end closed.
 */
export function periodDoneOf(
  sport: PeriodSport,
  people: PeriodPeople,
  envelope: EventEnvelope,
  recordedIn: string,
): PeriodDone | null {
  const { type } = envelope;
  const payload = isRecord(envelope.payload) ? envelope.payload : {};
  const at = gameTimeOf(payload);
  if (type === 'core.start') return { kind: 'start' };
  if (type === 'core.forfeit') return forfeitDone(people, payload);
  if (type === 'core.abandon') return { kind: 'ending', ending: 'abandoned', side: null };
  if (type === 'core.settle') return settleDone(people, payload);
  if (type === sport.clock.clockType)
    return { kind: 'clock', running: payload.running === true, at };
  if (type === sport.clock.periodType) return { kind: 'period', ended: recordedIn, at };
  const side = sideOfEntrant(people, payload.by);
  return side === null ? null : teamDone(sport, people, { type, side, payload, at });
}

type TeamEvent = {
  readonly type: string;
  readonly side: PadSide;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly at: GameTime | null;
};

function teamDone(
  sport: PeriodSport,
  people: PeriodPeople,
  { type, side, payload, at }: TeamEvent,
): PeriodDone | null {
  const person = playerIn(people, side, payload.person);
  switch (type) {
    case periodEventType(sport, 'goal'): {
      const goalKind = wordIn(payload.kind);
      const credited = goalKind === OWN_GOAL ? otherSide(side) : side;
      const assists = assistsIn(people, side, payload.assists);
      return {
        kind: 'goal',
        side: credited,
        goalKind,
        person,
        ...(assists.length === 0 ? {} : { assists }),
        at,
      };
    }
    case periodEventType(sport, 'suspension.start'):
      return { kind: 'suspension', side, class: String(payload.class), person, at };
    case periodEventType(sport, 'suspension.end'):
      return { kind: 'suspensionEnd', side, class: wordIn(payload.class), person, at };
    case periodEventType(sport, 'set_piece'): {
      const outcome = wordIn(payload.outcome);
      return { kind: 'setPiece', side, piece: String(payload.kind), outcome, person, at };
    }
    case periodEventType(sport, 'shot'):
      return { kind: 'shot', side, outcome: String(payload.outcome), person, at };
    case periodEventType(sport, 'shootout.attempt'):
      return {
        kind: 'attempt',
        side,
        person,
        scored: payload.scored === true,
        void: payload.void === true,
      };
    default:
      return null;
  }
}

/** A goal's assists the phone can name, in the order recorded. */
const assistsIn = (
  people: PeriodPeople,
  side: PadSide,
  assists: unknown,
): readonly PeriodPlayer[] =>
  Array.isArray(assists) ? assists.flatMap((one) => playerIn(people, side, one) ?? []) : [];

/** The engine's kind of an own goal, in every period sport: its `by` is the side that struck it. */
export const OWN_GOAL = 'og';

const wordIn = (value: unknown): string | null => (typeof value === 'string' ? value : null);

const REASONS = ['walkover', 'retired', 'disqualified', 'withdrew'] as const;

/** A forfeit names the side at fault; a reason this build does not know reads as a walkover, never as nothing. */
function forfeitDone(people: PeriodPeople, payload: Readonly<Record<string, unknown>>): PeriodDone {
  if (payload.by === 'both') return { kind: 'ending', ending: 'doubleWalkover', side: null };
  const ending = REASONS.find((known) => known === payload.reason) ?? 'walkover';
  return { kind: 'ending', ending, side: sideOfEntrant(people, payload.by) };
}

/** A settle by the seat it sends through; a method this build does not know reads as the organiser's own decision. */
export function settleDone(
  people: PeriodPeople,
  settle: { readonly winner?: unknown; readonly method?: unknown },
): PeriodSettled | null {
  const winner = sideOfEntrant(people, settle.winner);
  const method = SETTLE_METHODS.find((known) => known === settle.method) ?? 'organiser';
  return winner === null ? null : { kind: 'settled', winner, method };
}

function sideOfEntrant(people: PeriodPeople, entrantId: unknown): PadSide | null {
  if (entrantId === people.entrants.first) return 'first';
  return entrantId === people.entrants.second ? 'second' : null;
}
