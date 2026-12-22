import {
  EngineError,
  foldMatchWithStoppage,
  gameTimeOf,
  type EventEnvelope,
  type GameTime,
} from '@seazn/engine/core';
import {
  anchorOf,
  correctionsIn,
  periodStarted,
  type AnchorEvent,
} from '@/domain/scoring/matchClock';
import type { PadSide } from '@/domain/scoring/padView';
import {
  periodDoneOf,
  periodEventType,
  playerIn,
  seatOf,
  type PeriodDone,
} from '@/domain/scoring/periodDone';
import {
  periodHistory,
  type PeriodHistoryEntry,
  type PeriodWords,
} from '@/domain/scoring/periodHistory';
import type {
  PeriodDisplay,
  PeriodPadPhase,
  PeriodTeam,
  PeriodTypes,
} from '@/domain/scoring/periodPadTypes';
import {
  anchorEventsOf,
  matchOf,
  standingOf,
  streamOf,
  type PeriodMatch,
  type PeriodStream,
} from '@/domain/scoring/periodStream';
import { timeLeft } from '@/domain/scoring/periodTime';
import type { PeriodEngineSide, PeriodSport, PeriodState } from '@/domain/scoring/periodTypes';
import type { SportFold, SportFoldInput } from '@/domain/scoring/scoringSport';
import { lastTapOf } from '@/domain/scoring/setBasedBoard';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import { voidedIn } from '@/domain/scoring/setBasedFold';
import { field } from '@/domain/scoring/setBasedLedgerHistory';
import { undoTarget } from '@/domain/scoring/undoTarget';
import type { Bootstrap, LedgerEvent } from '@/domain/scoring/wire';

/**
 * A match played in periods, on the pad (S2-8 design §4, §6, §7): the server's ledger with this phone's queued taps on
 * top (`periodStream.ts`), folded through the sport's engine module, as the pad draws it. The engine decides every fact
 * (the phase, the score, the suspensions, whose attempt is next); this only reads them off. It names no sport.
 */

/** What the fold says of one event: the engine's phase it was recorded in, and the goals after it, top side first. */
type Facts = {
  readonly period: string;
  readonly after: Readonly<Record<PadSide, number>>;
};

/** An event the pad has words for: what it did, and its facts. */
type Recorded = { readonly did: PeriodDone; readonly facts: Facts };

type Folded = { readonly state: PeriodState; readonly facts: ReadonlyMap<string, Facts> };

/** What the fold read of the stream, for the display. */
type Read = {
  readonly stream: PeriodStream;
  readonly folded: Folded;
  readonly recorded: ReadonlyMap<string, Recorded>;
  readonly anchors: readonly AnchorEvent[];
};

export function foldPeriod(sport: PeriodSport): (input: SportFoldInput) => SportFold<PeriodTypes> {
  return (input) => {
    const match = matchOf(sport, input.bootstrap);
    if (typeof match === 'string') return { kind: 'unfoldable', reason: match };
    const stream = streamOf(sport, match, input);
    const folded = foldOf(sport, match, stream.envelopes);
    if (folded === null) return { kind: 'unfoldable', reason: 'ledger' };
    const anchors = anchorEventsOf(input, stream);
    const recorded = recordedOf(sport, match, { stream, folded, anchors });
    const words: PeriodWords = {
      sport,
      names: { first: match.seats.first.name, second: match.seats.second.name },
      cfg: match.engine.cfg,
    };
    return {
      kind: 'folded',
      display: displayOf(sport, match, input, { stream, folded, recorded, anchors }),
      legalQueued: stream.legal,
      history: periodHistory(entriesOf(stream, recorded), words),
    };
  };
}

/**
 * The engine's phase after the server's ledger alone (no queued taps): what a send judges its stamp against. Null when
 * the bootstrap or the ledger does not fold.
 */
export function periodLedgerPhase(
  sport: PeriodSport,
  bootstrap: Bootstrap,
  ledger: readonly LedgerEvent[],
): string | null {
  const match = matchOf(sport, bootstrap);
  if (typeof match === 'string') return null;
  const envelopes = ledger.map((event) => envelopeOf(match.engine.fixtureId, event));
  return foldOf(sport, match, envelopes)?.state.phase ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// The fold, and what it says of each event
// ---------------------------------------------------------------------------------------------------------------

/**
 * The read path's tolerant fold, with each standing event's facts; null for a stream the engine will not replay. An event
 * is recorded in the phase before it (a period's end belongs to the period it ends), but the start, and a suspension
 * before it, are the first period's.
 */
function foldOf(
  sport: PeriodSport,
  { engine, phases }: PeriodMatch,
  envelopes: readonly EventEnvelope[],
): Folded | null {
  const facts = new Map<string, Facts>();
  const firstPeriod = phases[1] ?? '';
  let before = 'pre';
  try {
    const { state } = foldMatchWithStoppage(sport.module, engine.cfg, engine.lineups, envelopes, {
      onFolded: (after, event) => {
        facts.set(event.id, {
          period: before === 'pre' ? firstPeriod : before,
          after: { first: after.goals.home, second: after.goals.away },
        });
        before = after.phase;
      },
    });
    return { state, facts };
  } catch (error) {
    if (EngineError.is(error)) return null;
    throw error;
  }
}

/**
 * What each event the pad has words for did, by envelope id: the standing ones from the fold, and each one a void takes
 * back from a fold of the stream up to it, so its row keeps the score it left. A clock event that moved the time and
 * nothing else is said as a correction, whoever sent it.
 */
function recordedOf(
  sport: PeriodSport,
  match: PeriodMatch,
  { stream, folded, anchors }: Omit<Read, 'recorded'>,
): ReadonlyMap<string, Recorded> {
  const corrections = correctionsIn(anchors, sport.clock);
  const recorded = new Map<string, Recorded>();
  stream.envelopes.forEach((envelope, index) => {
    const facts =
      folded.facts.get(envelope.id) ??
      foldOf(sport, match, stream.envelopes.slice(0, index + 1))?.facts.get(envelope.id);
    if (facts === undefined) return;
    const did = periodDoneOf(sport, match.people, envelope, facts.period);
    if (did === null) return;
    const corrected = did.kind === 'clock' && corrections.has(index);
    recorded.set(envelope.id, {
      did: corrected ? { kind: 'clockCorrect', at: did.at } : did,
      facts,
    });
  });
  return recorded;
}

/**
 * History's entries: one for each event the pad has words for, in the match's order, undone where a void takes it back,
 * sending where it is this phone's queued tap.
 */
function entriesOf(
  stream: PeriodStream,
  recorded: ReadonlyMap<string, Recorded>,
): readonly PeriodHistoryEntry[] {
  const voided = voidedIn(stream.envelopes);
  return stream.entries.flatMap(({ envelope, own, sending }) => {
    const event = recorded.get(envelope.id);
    if (event === undefined) return [];
    const { did, facts } = event;
    return [{ did, ...facts, own, undone: voided.has(envelope.id), sending }];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The display
// ---------------------------------------------------------------------------------------------------------------

function displayOf(
  sport: PeriodSport,
  match: PeriodMatch,
  input: SportFoldInput,
  { stream, folded: { state }, recorded, anchors }: Read,
): PeriodDisplay {
  const { perSide, detail } = sport.module.summary(state);
  const nextAdvance = field(detail, 'nextAdvance');
  const standing = standingOf(stream.envelopes);
  const started = standing.findIndex((envelope) => envelope.type === 'core.start');
  return {
    phase: PAD_PHASE[state.phase] ?? 'play',
    enginePhase: state.phase,
    cfg: match.engine.cfg,
    phases: match.phases,
    context: match.context,
    sides: {
      first: teamOf(match, state, detail, 'first'),
      second: teamOf(match, state, detail, 'second'),
    },
    score: { first: scoreIn(perSide[0]?.line), second: scoreIn(perSide[1]?.line) },
    shootout: shootoutOf(state, detail),
    clock: {
      anchor: anchorOf(anchors, state.phase, sport.clock),
      started: periodStarted(anchors, state.phase, sport.clock),
      asOf: state.asOf ?? null,
    },
    untouched: untouchedIn(sport, standing, state.phase),
    nextAdvance: typeof nextAdvance === 'string' ? nextAdvance : null,
    strengthAt: strengthOf(sport, match, state),
    lastTap: lastTapOf(stream.envelopes, recorded, (did) => (did.kind === 'start' ? null : did)),
    undoable: undoableOf(input, stream),
    kickedOff: started >= 0 && started < standing.length - 1,
    ledgerTip: input.ledger.reduce((tip, event) => Math.max(tip, event.seq), 0),
  };
}

/** Before the start, the shoot-out, over; every other phase is a period in play. */
const PAD_PHASE: Readonly<Record<string, PeriodPadPhase>> = {
  pre: 'notStarted',
  SHOOTOUT: 'shootout',
  done: 'decided',
  final: 'decided',
  abandoned: 'decided',
};

/**
 * The official score, off the engine's own line for a side: "3", or "3 (2)" with a shoot-out's tally after it. The engine
 * gives the number nowhere else, and the goals are not it: a shoot-out win may add one (design §6.5).
 */
const scoreIn = (line: string | undefined): number => Number.parseInt(line ?? '', 10) || 0;

/** One team, as its column draws it and its sheets list it. */
function teamOf(
  match: PeriodMatch,
  state: PeriodState,
  detail: unknown,
  side: PadSide,
): PeriodTeam {
  const { entrantId, name } = match.seats[side];
  const greens = field(detail, 'escalate');
  return {
    entrantId,
    name,
    ...match.teams[side],
    suspensions: state.suspensions
      .filter((running) => seatOf(running.side) === side)
      .map((running) => ({
        class: running.classKey,
        person: playerIn(match.people, side, running.person),
        expiresAt: running.expiresAt ?? null,
        permanent: running.permanent,
      })),
    escalated: (Array.isArray(greens) ? greens : []).filter(
      (id: unknown): id is string => playerIn(match.people, side, id) !== null,
    ),
  };
}

/** The shoot-out, by seat: the attempts in order, whose is next and how many went in, both the engine's word. */
function shootoutOf(state: PeriodState, detail: unknown): PeriodDisplay['shootout'] {
  if (state.shootout === null) return null;
  const next = engineSide(field(detail, 'shootoutNext'));
  const tally = (side: PeriodEngineSide) => Number(field(field(detail, 'shootout'), side)) || 0;
  return {
    kicks: state.shootout.kicks.map((kick) => ({
      side: seatOf(kick.side),
      scored: kick.scored,
      void: kick.void === true,
    })),
    next: next === null ? null : seatOf(next),
    scored: { first: tally('home'), second: tally('away') },
  };
}

const engineSide = (word: unknown): PeriodEngineSide | null =>
  word === 'home' || word === 'away' ? word : null;

/**
 * The engine's strength chip at a time: its summary of the state without the suspensions whose time is up by then, since
 * the engine releases one only at the next stamped event (design §6.1). With no time, as the state stands.
 */
function strengthOf(
  sport: PeriodSport,
  { phases }: PeriodMatch,
  state: PeriodState,
): PeriodDisplay['strengthAt'] {
  const over = (expiresAt: GameTime | undefined, now: GameTime | null) =>
    now !== null && timeLeft(expiresAt ?? null, now, phases) === 0;
  return (now) => {
    const suspensions = state.suspensions.filter((running) => !over(running.expiresAt, now));
    const chip = field(sport.module.summary({ ...state, suspensions }).detail, 'strength');
    return typeof chip === 'string' ? chip : null;
  };
}

/**
 * Whether nothing stands in `phase` but suspensions, started or ended, stamped at 0 of it (ruling 294, plan P2). The
 * phase's events are those after the last period's end, or after the start. A clock event is one that stands, so a clock
 * started in the phase says no by itself.
 */
function untouchedIn(
  sport: PeriodSport,
  standing: readonly EventEnvelope[],
  phase: string,
): boolean {
  const opened = standing.findLastIndex(
    ({ type }) => type === sport.clock.periodType || type === 'core.start',
  );
  const suspensions = [
    periodEventType(sport, 'suspension.start'),
    periodEventType(sport, 'suspension.end'),
  ];
  return standing.slice(opened + 1).every(({ type, payload }) => {
    const at = gameTimeOf(payload);
    return suspensions.includes(type) && at?.period === phase && at.elapsed === 0;
  });
}

/** Whether this phone's Undo has something to take back: its latest standing event, the legal queued taps included. */
function undoableOf(input: SportFoldInput, stream: PeriodStream): boolean {
  const legalTaps = input.queued.filter((tap) => stream.legal.includes(tap.key));
  return undoTarget(input.ledger, legalTaps, input.ownEventIds, () => true).kind !== 'blocked';
}
