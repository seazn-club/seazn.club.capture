import { gameTimeOf, type GameTime } from '@seazn/engine/core';
import { standingEvents } from '@/domain/scoring/ledgerStream';
import { newestStamp, overtaken, stampFor, type ClockTap } from '@/domain/scoring/matchClock';
import { OWN_GOAL, otherSide, periodEventType } from '@/domain/scoring/periodDone';
import { periodLedgerPhase } from '@/domain/scoring/periodFold';
import type {
  PeriodDisplay,
  PeriodTap,
  PeriodTeam,
  PeriodTypes,
} from '@/domain/scoring/periodPadTypes';
import { periodRestamp } from '@/domain/scoring/periodRestamp';
import { matchOf } from '@/domain/scoring/periodStream';
import type { PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';
import type { QueuedEvent } from '@/domain/scoring/queue';
import {
  withdrawal,
  type ScoringSport,
  type SendWithdrawal,
  type SportEvent,
} from '@/domain/scoring/scoringSport';

/**
 * The taps of the sports played in periods as the events the server records, and what a waiting one is sent with (S2-8
 * design §6.3 to §6.5). A tap names what the scorer chose in the column it was made in; the event is made against the
 * display the scorer saw. One that names what the match does not have (another team's player, a class or a kind the
 * competition does not list, a phase the event is not taken in) makes no event at all.
 *
 * What was not given is left out, never sent as null: the engine's schemas are strict. Nothing only an organiser may
 * record is ever made here. It names no sport.
 */
export function periodEventFor(sport: PeriodSport): ScoringSport<PeriodTypes>['eventFor'] {
  return (tap, { display }) => {
    const event = eventOf(sport, tap, display);
    return event !== null && takenNow(sport, event, display) ? event : null;
  };
}

/**
 * Whether the engine takes an event of the sport's own now: the phase gate its fold applies, and its own schema for the
 * payload, so an outcome it does not list is never made. The start is the fold's to judge.
 */
function takenNow(sport: PeriodSport, { type, payload }: SportEvent, display: PeriodDisplay) {
  if (!type.startsWith(`${sport.key}.`)) return true;
  return (
    sport.rules.eventAllowedInPhase(type, display.enginePhase, display.cfg) &&
    sport.module.eventSchemas?.[type]?.safeParse(payload).success === true
  );
}

type Tap<K extends PeriodTap['kind']> = Extract<PeriodTap, { kind: K }>;

function eventOf(sport: PeriodSport, tap: PeriodTap, display: PeriodDisplay): SportEvent | null {
  switch (tap.kind) {
    case 'start':
      return { type: 'core.start', payload: {} };
    case 'clock':
      return clockEvent(sport, tap, display);
    case 'goal':
      return goalEvent(sport, tap, display);
    case 'suspension':
      return suspensionEvent(sport, tap, display);
    case 'suspensionEnd':
      return suspensionEndEvent(sport, tap, display);
    case 'setPiece':
      return setPieceEvent(sport, tap, display);
    case 'shot':
      return shotEvent(sport, tap, display);
    case 'period':
      return periodEndEvent(sport, tap, display);
    case 'attempt':
      return attemptEvent(sport, tap, display);
  }
}

/** The fields that were given. */
const given = (fields: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));

/** Whether `personId` is "nobody named" or one of `players`. */
const among = (players: readonly PeriodPlayer[], personId: string | null): boolean =>
  personId === null || players.some((player) => player.personId === personId);

/** A tap's `at`: its captured reading, in the present period, raised to the newest stamp there. */
const atOf = (stamp: GameTime | null, { enginePhase, clock }: PeriodDisplay): GameTime | null =>
  stampFor(stamp, enginePhase, clock.asOf);

/** The first moment of the present phase, or the newest stamp there: a stamp may never go below it. */
const phaseFloor = (display: PeriodDisplay): GameTime | null =>
  atOf({ period: display.enginePhase, elapsed: 0 }, display);

/**
 * Start, Pause or Correct, stamped in the present period. It carries the ledger's tip it was made over as its `base`, so
 * its send can tell another screen's later clock event from one the scorer saw (`overtaken`).
 */
function clockEvent(sport: PeriodSport, tap: ClockTap, display: PeriodDisplay): SportEvent {
  const at = atOf({ period: display.enginePhase, elapsed: tap.elapsed }, display);
  return {
    type: sport.clock.clockType,
    payload: { running: tap.running, at },
    base: display.ledgerTip,
  };
}

/**
 * A goal for the column's team. An own goal is by the OTHER team, one of whose players struck it, and the engine credits
 * the column's (design §6.3); it has no assists.
 */
function goalEvent(
  sport: PeriodSport,
  tap: Tap<'goal'>,
  display: PeriodDisplay,
): SportEvent | null {
  const own = tap.goalKind === OWN_GOAL;
  const team = display.sides[own ? otherSide(tap.side) : tap.side];
  const assists = own ? [] : tap.assists;
  if (!goalKindTaken(sport, tap.goalKind, display) || !among(team.players, tap.person)) return null;
  if (assists.length > 0 && !assistsTaken(team, tap.person, assists, display)) return null;
  const payload = given({
    by: team.entrantId,
    kind: tap.goalKind,
    person: tap.person,
    assists: assists.length > 0 ? assists : null,
    emptyNet: tap.emptyNet ? true : null,
    at: atOf(tap.stamp, display),
  });
  return { type: periodEventType(sport, 'goal'), payload };
}

const goalKindTaken = (
  { rules }: PeriodSport,
  kind: string | null,
  { cfg }: PeriodDisplay,
): boolean => (kind === null ? !rules.goalKindRequired : rules.goalKinds(cfg).includes(kind));

/** Assists the competition records, by players of the scorer's team, nobody named twice. */
const assistsTaken = (
  team: PeriodTeam,
  scorer: string | null,
  assists: readonly string[],
  { cfg }: PeriodDisplay,
): boolean =>
  cfg.assists &&
  assists.every((person) => among(team.players, person)) &&
  new Set([scorer, ...assists]).size === assists.length + 1;

/** A suspension: a class and a reason the match lists, players of the team, and minutes within the engine's bounds. */
function suspensionEvent(
  sport: PeriodSport,
  tap: Tap<'suspension'>,
  display: PeriodDisplay,
): SportEvent | null {
  const { rules } = sport;
  const team = display.sides[tap.side];
  if (!rules.suspensionClasses(display.cfg).includes(tap.class)) return null;
  if (tap.reason !== null && !rules.suspensionReasons.includes(tap.reason)) return null;
  if (!among(team.penalised, tap.person) || !among(team.players, tap.servedBy)) return null;
  if (tap.minutes !== null && !minutesTaken(sport, tap.class, tap.minutes, display)) return null;
  const payload = given({
    by: team.entrantId,
    class: tap.class,
    person: tap.person,
    servedBy: tap.servedBy,
    reason: tap.reason,
    minutes: tap.minutes,
    at: suspensionAt(tap.stamp, display),
  });
  return { type: periodEventType(sport, 'suspension.start'), payload };
}

/** Minutes within the engine's bounds, for a class that has any: one for the rest of the match is given none. */
function minutesTaken(
  { rules }: PeriodSport,
  suspensionClass: string,
  minutes: number,
  { cfg }: PeriodDisplay,
): boolean {
  if ((cfg.suspensions?.classes[suspensionClass]?.minutes ?? null) === null) return false;
  const { min, max } = rules.suspensionMinutes(cfg);
  return minutes >= min && minutes <= max;
}

/**
 * When a suspension starts (ruling 294). One with no time never ends by itself, so it has none only when the scorer is
 * not using the clock. In the shoot-out, and in a period no time has passed in, it is served from the start; so is one
 * read in a period since left, from the newest stamp of the present one, as its send would have it (plan ruling P1).
 */
function suspensionAt(stamp: GameTime | null, display: PeriodDisplay): GameTime | null {
  if (display.phase === 'shootout') return phaseFloor(display);
  const read = atOf(stamp, display);
  if (read !== null) return read;
  return stamp !== null || display.untouched ? phaseFloor(display) : null;
}

/** The end of a suspension the team has running, one that can be ended. */
function suspensionEndEvent(
  sport: PeriodSport,
  tap: Tap<'suspensionEnd'>,
  display: PeriodDisplay,
): SportEvent | null {
  const team = display.sides[tap.side];
  const running = team.suspensions.some(
    (one) =>
      !one.permanent &&
      one.class === tap.class &&
      (tap.person === null || one.person?.personId === tap.person),
  );
  if (display.cfg.suspensions === null || !running) return null;
  const payload = given({
    by: team.entrantId,
    class: tap.class,
    person: tap.person,
    at: atOf(tap.stamp, display),
  });
  return { type: periodEventType(sport, 'suspension.end'), payload };
}

/** A set piece awarded, of a kind the match lists; with no outcome it is said as awarded only (ruling 289). */
function setPieceEvent(
  sport: PeriodSport,
  tap: Tap<'setPiece'>,
  display: PeriodDisplay,
): SportEvent | null {
  const team = display.sides[tap.side];
  if (!display.cfg.setPieceKinds.includes(tap.piece) || !among(team.players, tap.person))
    return null;
  const payload = given({
    by: team.entrantId,
    kind: tap.piece,
    outcome: tap.outcome,
    person: tap.person,
    at: atOf(tap.stamp, display),
  });
  return { type: periodEventType(sport, 'set_piece'), payload };
}

/** A shot by the column's team. */
function shotEvent(
  sport: PeriodSport,
  tap: Tap<'shot'>,
  display: PeriodDisplay,
): SportEvent | null {
  const team = display.sides[tap.side];
  if (!among(team.players, tap.person)) return null;
  const payload = given({
    by: team.entrantId,
    outcome: tap.outcome,
    person: tap.person,
    at: atOf(tap.stamp, display),
  });
  return { type: periodEventType(sport, 'shot'), payload };
}

/**
 * End of period: to the one the engine names next, and no event while it names none, since its schema takes no null. It
 * always has a time, 0 with a clock never started (design §6.4). One read in a period since left makes none (ruling R13):
 * two scorers ending one period must not end the next.
 */
function periodEndEvent(
  sport: PeriodSport,
  tap: Tap<'period'>,
  display: PeriodDisplay,
): SportEvent | null {
  if (tap.stamp !== null && tap.stamp.period !== display.enginePhase) return null;
  const at = atOf(tap.stamp, display) ?? phaseFloor(display);
  return { type: sport.clock.periodType, payload: { to: display.nextAdvance, at } };
}

/** One attempt of the shoot-out, with no time. A retake counts for nothing, and its team goes again (design §6.5). */
function attemptEvent(
  sport: PeriodSport,
  tap: Tap<'attempt'>,
  display: PeriodDisplay,
): SportEvent | null {
  const team = display.sides[tap.side];
  if (!among(team.players, tap.person)) return null;
  const payload = given({
    by: team.entrantId,
    person: tap.person,
    scored: tap.scored && !tap.retake,
    void: tap.retake ? true : null,
  });
  return { type: periodEventType(sport, 'shootout.attempt'), payload };
}

// ---------------------------------------------------------------------------------------------------------------
// At send
// ---------------------------------------------------------------------------------------------------------------

/**
 * The payload a waiting tap is sent with now. One the ledger holds a copy of goes as it first went: the server matches a
 * resend by its key. Otherwise its stamp is judged against the ledger as it stands, with the same `periodRestamp` the fold
 * draws it with. It is a function of the tap and the ledger alone, so two sends over one ledger send the same payload and
 * the runtime still knows the server's copy of a tap whose answer was lost. A clock tap another screen overtook is not
 * sent at all (`overtaken`).
 *
 * With no bootstrap held there is no link to tell another screen by, and no config to order the periods: the ledger's own
 * stamps then say the period (the newest) and the order (as they were played).
 */
export function periodPayloadForSend(
  sport: PeriodSport,
): ScoringSport<PeriodTypes>['payloadForSend'] {
  return (queued, ledger, copied, { bootstrap, ownEventIds }) => {
    if (copied) return queued.payload;
    if (
      bootstrap !== null &&
      overtaken(queued, ledger, bootstrap.linkId, ownEventIds, sport.clock)
    ) {
      return withdrawnOf(sport, queued);
    }
    const standing = standingEvents(ledger);
    const floor = newestStamp(standing);
    const folded = bootstrap === null ? null : periodLedgerPhase(sport, bootstrap, ledger);
    const phase = folded ?? floor?.period ?? 'pre';
    const match = bootstrap === null ? null : matchOf(sport, bootstrap);
    const order =
      match === null || typeof match === 'string'
        ? standing.flatMap(({ payload }) => gameTimeOf(payload)?.period ?? [])
        : match.phases;
    return periodRestamp(sport, queued.type, queued.payload, floor, phase, order);
  };
}

/** An overtaken clock tap's withdrawal: the record says the period it was tapped in (`overtaken` found one). */
const withdrawnOf = (sport: PeriodSport, queued: QueuedEvent): SendWithdrawal =>
  withdrawal({
    event: `scoring.${sport.copy}.clockTapWithdrawn`,
    fields: { phase: gameTimeOf(queued.payload)?.period ?? '' },
  });
