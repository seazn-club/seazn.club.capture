import {
  EngineError,
  foldMatchWithStoppage,
  gameTimeOf,
  summaryOf,
  type EventEnvelope,
  type GameTime,
} from '@seazn/engine/core';
import {
  anchorOf,
  correctionsIn,
  periodStarted,
  type AnchorEvent,
} from '@/domain/scoring/matchClock';
import {
  anchorEventsOf,
  kickedOffOf,
  standing,
  undoableOf,
  type LedgerStream,
} from '@/domain/scoring/ledgerStream';
import type { PadSide } from '@/domain/scoring/padView';
import {
  periodDoneOf,
  playerIn,
  seatOf,
  settleDone,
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
import { matchOf, streamOf, type PeriodMatch } from '@/domain/scoring/periodStream';
import { periodLengths, timeLeft } from '@/domain/scoring/periodTime';
import type {
  PeriodCfg,
  PeriodEngineSide,
  PeriodSport,
  PeriodState,
} from '@/domain/scoring/periodTypes';
import type { SportFold, SportFoldInput } from '@/domain/scoring/scoringSport';
import { lastTapOf } from '@/domain/scoring/setBasedBoard';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import { voidedIn } from '@/domain/scoring/setBasedFold';
import { field } from '@/domain/scoring/setBasedLedgerHistory';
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

/**
 * The engine's whole fold, with each standing event's facts. The kernel keeps a withdrawal over a level result and a
 * settle beside the state, so the state alone does not say how the match ended.
 */
type Folded = {
  readonly result: FoldResult;
  readonly state: PeriodState;
  readonly facts: ReadonlyMap<string, Facts>;
  readonly stoppedAt: GameTime | null;
};
type FoldResult = ReturnType<typeof foldMatchWithStoppage<PeriodCfg, PeriodState>>;

/** What the fold read of the stream, for the display. */
type Read = {
  readonly stream: LedgerStream;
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
 * The read path's tolerant fold, with each standing event's facts and where the last timed period stands; null for a
 * stream the engine will not replay. An event is recorded in the phase before it (a period's end belongs to the period
 * it ends), but the start, and a suspension before it, are the first period's, and what comes once the match is over (a
 * withdrawal, a settle) is the last one played's.
 */
function foldOf(
  sport: PeriodSport,
  { engine, phases }: PeriodMatch,
  envelopes: readonly EventEnvelope[],
): Folded | null {
  const facts = new Map<string, Facts>();
  const lengths = periodLengths(engine.cfg, phases);
  let period = phases[1] ?? '';
  let inPlay = 'pre';
  let stoppedAt: GameTime | null = null;
  try {
    const result = foldMatchWithStoppage(sport.module, engine.cfg, engine.lineups, envelopes, {
      onFolded: (after, event) => {
        facts.set(event.id, {
          period,
          after: { first: after.goals.home, second: after.goals.away },
        });
        const length = lengths[inPlay];
        if (length !== undefined) {
          const stamped = after.asOf?.period === inPlay ? after.asOf.elapsed : 0;
          const ended = event.type === sport.clock.periodType;
          stoppedAt = { period: inPlay, elapsed: ended ? Math.max(stamped, length) : stamped };
        }
        inPlay = after.phase;
        if (after.phase !== 'pre' && phases.includes(after.phase)) period = after.phase;
      },
    });
    return { result, state: result.state, facts, stoppedAt };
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
  const voided = voidedIn(stream.envelopes);
  stream.envelopes.forEach((envelope, index) => {
    const facts =
      folded.facts.get(envelope.id) ??
      (voided.has(envelope.id)
        ? foldOf(sport, match, stream.envelopes.slice(0, index + 1))?.facts.get(envelope.id)
        : undefined);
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
  stream: LedgerStream,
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
  { stream, folded: { result, state, stoppedAt }, recorded, anchors }: Read,
): PeriodDisplay {
  const { perSide, detail } = summaryOf(sport.module, result);
  const nextAdvance = field(detail, 'nextAdvance');
  const started = periodStarted(anchors, state.phase, sport.clock);
  return {
    phase: PAD_PHASE[state.phase] ?? 'play',
    enginePhase: state.phase,
    cfg: match.engine.cfg,
    phases: match.phases,
    context: match.context,
    sides: {
      first: teamOf(sport, match, state, detail, 'first'),
      second: teamOf(sport, match, state, detail, 'second'),
    },
    score: { first: scoreIn(perSide[0]?.line), second: scoreIn(perSide[1]?.line) },
    shootout: shootoutOf(state, detail),
    clock: {
      anchor: anchorOf(anchors, state.phase, sport.clock),
      started,
      asOf: state.asOf ?? null,
      stoppedAt,
    },
    untouched: !started && untouchedIn(sport, standing(stream.envelopes), state.phase),
    nextAdvance: typeof nextAdvance === 'string' ? nextAdvance : null,
    strengthAt: strengthOf(sport, match, state),
    settled: result.settlement === null ? null : settleDone(match.people, result.settlement),
    calledOff: standing(stream.envelopes).some(({ type }) => CALLED_OFF.has(type)),
    lastTap: lastTapOf(stream.envelopes, recorded, (did) => (did.kind === 'start' ? null : did)),
    undoable: undoableOf(input, stream),
    kickedOff: kickedOffOf(stream.envelopes),
    ledgerTip: input.ledger.reduce((tip, event) => Math.max(tip, event.seq), 0),
  };
}

/** The organiser's events that end a match with no result played. The phone sends neither. */
const CALLED_OFF: ReadonlySet<string> = new Set(['core.abandon', 'core.forfeit']);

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
  sport: PeriodSport,
  match: PeriodMatch,
  state: PeriodState,
  detail: unknown,
  side: PadSide,
): PeriodTeam {
  const { entrantId, name } = match.seats[side];
  const { sheet, players: listed } = match.teams[side];
  const off = sentOffIn(sport, match.engine.cfg, state);
  const players = listed.filter(({ personId }) => !off.has(personId));
  return {
    entrantId,
    name,
    sheet,
    players,
    penalised: sport.penalisesSentOff ? listed : players,
    suspensions: runningOf(match, state, side),
    escalated: escalatedOf(match, detail, side),
  };
}

/** A team's running suspensions, in the engine's order. */
const runningOf = (
  { people }: PeriodMatch,
  { suspensions }: PeriodState,
  side: PadSide,
): PeriodTeam['suspensions'] =>
  suspensions
    .filter((running) => seatOf(running.side) === side)
    .map((running) => ({
      class: running.classKey,
      person: playerIn(people, side, running.person),
      expiresAt: running.expiresAt ?? null,
      permanent: running.permanent,
    }));

/** Who of a team the engine says has a green card already (ruling 293). */
function escalatedOf(
  { people }: PeriodMatch,
  detail: unknown,
  side: PadSide,
): PeriodTeam['escalated'] {
  const greens = field(detail, 'escalate');
  return (Array.isArray(greens) ? greens : []).filter(
    (id: unknown): id is string => playerIn(people, side, id) !== null,
  );
}

/**
 * Who was sent off, of either team, by the engine's card log, which keeps every card that stands whether its time is up or not.
 * The engine itself still takes a goal by one of them, so leaving them out is the pad's, as football's is.
 */
function sentOffIn(
  { dismissing }: PeriodSport,
  cfg: PeriodCfg,
  { cardLog }: PeriodState,
): ReadonlySet<string> {
  const classes = cfg.suspensions?.classes ?? {};
  const off = cardLog.filter(
    (card) => classes[card.classKey]?.permanent === true || dismissing.includes(card.classKey),
  );
  return new Set(off.flatMap(({ person }) => person ?? []));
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
 * Whether nothing the scorers recorded in `phase` says time has passed in it (ruling 294, plan P2 as amended): none of
 * the sport's own events there is stamped above 0 of it, and one with no stamp counts only where no clock event stands in
 * the match, since a scorer using the clock sends none unless it was a tap of the period before. An organiser's or a team
 * sheet's event (`core.*`) says nothing. The phase's events are those after the last period's end, or after the start.
 */
function untouchedIn(sport: PeriodSport, live: readonly EventEnvelope[], phase: string): boolean {
  const opened = live.findLastIndex(
    ({ type }) => type === sport.clock.periodType || type === 'core.start',
  );
  const clockUsed = live.some(({ type }) => type === sport.clock.clockType);
  return live
    .slice(opened + 1)
    .filter(({ type }) => type.startsWith(`${sport.key}.`))
    .every(({ payload }) => {
      const at = gameTimeOf(payload);
      return at === null ? clockUsed : at.period !== phase || at.elapsed === 0;
    });
}
