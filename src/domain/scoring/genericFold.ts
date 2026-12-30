import {
  EngineError,
  foldMatchWithStoppage,
  forfeitOf,
  outcomeOf,
  type AwardReason,
  type EventEnvelope,
  type MatchOutcome,
} from '@seazn/engine/core';
import { generic, GenericScore, type GenericState } from '@seazn/engine/sports/generic';
import {
  genericCfgOf,
  genericRefusalOf,
  type GenericEngineMatch,
  type Tally,
} from '@/domain/scoring/genericEngine';
import { genericEventOf } from '@/domain/scoring/genericEvents';
import { genericHistory, type GenericHistoryEntry } from '@/domain/scoring/genericHistory';
import type {
  GenericDisplay,
  GenericDone,
  GenericEnding,
  GenericTap,
  GenericTypes,
  GenericUndoneTap,
} from '@/domain/scoring/genericTypes';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { SportFold, SportFoldInput } from '@/domain/scoring/scoringSport';
import { lastTapOf, ZERO } from '@/domain/scoring/setBasedBoard';
import { envelopeOf, lineupOf } from '@/domain/scoring/setBasedEngine';
import { standing } from '@/domain/scoring/setBasedEvents';
import { streamOf, voidedIn, voidsAgain, type SetBasedStream } from '@/domain/scoring/setBasedFold';
import { timeDone } from '@/domain/scoring/setBasedLedgerHistory';
import {
  namesOf,
  seatsOf,
  sideOfEntrant,
  type Seats,
  type SetBasedNames,
} from '@/domain/scoring/setBasedSides';
import { timedEndOf, type TimedEnd } from '@/domain/scoring/timeCalled';
import { undoTarget } from '@/domain/scoring/undoTarget';
import { matchContextOf, type Bootstrap } from '@/domain/scoring/wire';

/**
 * A match of the engine's `generic` sport on the pad (S2-10 plan Task 6; design §5 to §7): the server's ledger with this
 * phone's queued taps on top, folded through @seazn/engine, as the pads draw it. The engine decides every fact (the tally,
 * whether a tap stands, who won, a draw); this reads them off. Generic is not set-based, so it folds on its own and takes
 * only the shared helpers (the stream, the voids, the seats, the last tap).
 */

type Match = {
  readonly engine: GenericEngineMatch;
  /** What the scorer is told and offered: the match's config, with no draws in a knockout. */
  readonly offered: GenericEngineMatch['cfg'];
  readonly names: SetBasedNames;
  readonly context: MatchContext;
};

/** What the fold says of one event, from the engine's state just after it. */
type Facts = {
  readonly after: Tally;
  readonly outcome: MatchOutcome | null;
  /** On the `core.time_called` that stands: how it ended the match. */
  readonly timed?: TimedEnd;
};

type Folded = {
  readonly result: ReturnType<
    typeof foldMatchWithStoppage<GenericEngineMatch['cfg'], GenericState>
  >;
  /** Each event still standing, by envelope id. */
  readonly facts: ReadonlyMap<string, Facts>;
  /** How a standing Time ended the match, else null: the engine's own state still reads live. */
  readonly timed: TimedEnd | null;
};

/** One event the pad has words for: what it did, and the fold's facts of it. */
type Recorded = { readonly did: GenericDone; readonly facts: Facts };

export function foldGeneric(input: SportFoldInput): SportFold<GenericTypes> {
  const match = matchOf(input.bootstrap);
  if (typeof match === 'string') return { kind: 'unfoldable', reason: match };
  const stream = streamOf(match.engine.fixtureId, input, (before, next) =>
    mayAppend(match.engine, before, next),
  );
  const folded = foldOf(match.engine, stream.envelopes);
  if (typeof folded === 'string') return { kind: 'unfoldable', reason: 'ledger', detail: folded };
  const recorded = recordedOf(match, stream, folded);
  const display = displayOf(match, stream, folded, recorded, undoableOf(input, stream));
  return {
    kind: 'folded',
    display,
    legalQueued: stream.legal,
    history: genericHistory(rowsOf(stream, recorded), display.sides),
  };
}

function matchOf(bootstrap: Bootstrap): Match | 'sides' | 'cfg' {
  const seats = seatsOf(bootstrap);
  const context = matchContextOf(bootstrap);
  if (seats === null || context === null) return 'sides';
  const cfg = genericCfgOf(bootstrap.cfg);
  if (cfg === null) return 'cfg';
  const lineups = { home: lineupOf(seats.first), away: lineupOf(seats.second) };
  return {
    engine: { fixtureId: bootstrap.fixtureId, cfg, lineups },
    // Not `engine.cfg`: the ledger folds under the match's own config, as the server's does, since a void can
    // leave a level result standing in a knockout (web append-event.ts, D-F1).
    offered: bootstrap.needsWinner ? { ...cfg, allowDraws: false } : cfg,
    names: teamNamesOf(seats),
    context,
  };
}

/** The sides under their own names: a team here may list a whole squad, which `namesOf` would join in every sentence. */
const teamNamesOf = (seats: Seats): SetBasedNames => ({
  ...namesOf(seats),
  sides: {
    first: { players: [seats.first.name] },
    second: { players: [seats.second.name] },
  },
});

/** Whether the server would append `next` after `before`: the web's own refusal of a double undo, then the engine's. */
function mayAppend(
  engine: GenericEngineMatch,
  before: readonly EventEnvelope[],
  next: EventEnvelope,
): boolean {
  if (voidsAgain(before, next)) return false;
  try {
    return genericRefusalOf(engine, [...before, next]) === null;
  } catch {
    // The engine choked on the server's own bytes: no tap is judged legal on top of them. In a fold `foldOf` meets the same
    // bytes next, and says why the match is unfoldable.
    return false;
  }
}

function undoableOf(input: SportFoldInput, stream: SetBasedStream): boolean {
  const legalTaps = input.queued.filter((tap) => stream.legal.includes(tap.key));
  return undoTarget(input.ledger, legalTaps, input.ownEventIds, () => true).kind !== 'blocked';
}

// ---------------------------------------------------------------------------------------------------------------
// The fold, and what it says of each event
// ---------------------------------------------------------------------------------------------------------------

/**
 * The read path's tolerant fold with each standing event's facts, or the detail of why the stream cannot be replayed: the
 * engine's refusal (`engine:<code>`), or damaged data that made the engine throw something of its own (`damaged:<name>`). A
 * throw from OUR callback is a bug in this build, not the ledger's, and is rethrown.
 */
function foldOf(
  { cfg, lineups }: GenericEngineMatch,
  envelopes: readonly EventEnvelope[],
): Folded | string {
  const facts = new Map<string, Facts>();
  const ours: unknown[] = [];
  try {
    const result = foldMatchWithStoppage(generic, cfg, lineups, envelopes, {
      onFolded: (state, event) => {
        try {
          facts.set(event.id, { after: scoreOf(state), outcome: state.outcome });
        } catch (error) {
          ours.push(error);
          throw error;
        }
      },
    });
    const timed = timedEndOf(generic, result);
    const called = result.timeCall && facts.get(result.timeCall.eventId);
    if (result.timeCall && called && timed) {
      facts.set(result.timeCall.eventId, { ...called, timed });
    }
    return { result, facts, timed };
  } catch (error) {
    if (ours.length > 0) throw error;
    return EngineError.is(error) ? `engine:${error.code}` : `damaged:${nameOf(error)}`;
  }
}

/** The name of a thrown value, never its message (which can quote the server's bytes). */
const nameOf = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

/** The engine's score once a result stands, else its running tally, else 0–0 (ruling 343). */
function scoreOf({ score, running }: Readonly<GenericState>): Tally {
  const held = score ?? running;
  return held === undefined ? ZERO : { first: held.home, second: held.away };
}

/**
 * What each event the pad has words for did, by envelope id: the standing ones from the fold, and each one a void takes back
 * from a fold of the stream up to it, so it keeps its words and the score it left.
 */
function recordedOf(
  match: Match,
  { envelopes }: SetBasedStream,
  folded: Folded,
): ReadonlyMap<string, Recorded> {
  const voided = voidedIn(envelopes);
  const recorded = new Map<string, Recorded>();
  envelopes.forEach((envelope, at) => {
    const facts =
      folded.facts.get(envelope.id) ??
      (voided.has(envelope.id)
        ? prefixFacts(match.engine, envelopes.slice(0, at + 1), envelope.id)
        : undefined);
    const did = facts && doneOf(envelope, facts, match);
    if (facts && did) recorded.set(envelope.id, { did, facts });
  });
  return recorded;
}

/** The facts of the last event of `prefix`; none if that prefix will not replay. */
function prefixFacts(
  engine: GenericEngineMatch,
  prefix: readonly EventEnvelope[],
  id: string,
): Facts | undefined {
  const folded = foldOf(engine, prefix);
  return typeof folded === 'string' ? undefined : folded.facts.get(id);
}

/**
 * What an event did, or null for one the pad has no words for. The engine has folded it, so its payload is read through the
 * engine's own schema, which cannot refuse it here.
 */
function doneOf(
  { type, payload }: EventEnvelope,
  facts: Facts,
  { engine, names }: Match,
): GenericDone | null {
  switch (type) {
    case 'core.start':
      return { kind: 'start' };
    case 'generic.score': {
      const { by, points } = GenericScore.parse(payload);
      const side = sideOfEntrant(names, by);
      return side && { kind: 'points', side, points, after: facts.after };
    }
    case 'generic.result':
      return engine.cfg.resultMode === 'score'
        ? { kind: 'ended', score: facts.after }
        : { kind: 'result', winner: winnerOf(facts.outcome, names) ?? 'draw' };
    case 'core.forfeit': {
      const { by, reason } = forfeitOf(payload);
      const ending = { kind: endingKindOf(reason), side: sideOfEntrant(names, by) };
      return { kind: 'ending', ending };
    }
    case 'core.abandon':
      return { kind: 'ending', ending: ABANDONED };
    case 'core.time_called':
      return timeDone(facts);
    default:
      return null;
  }
}

/** The sport has no games, so every row is in the same one, and History is one group (plan ruling P13). */
const ONLY_GAME = 1;

/** History's rows, in the stream's order: one for each event the pad has words for, one a void takes back marked. */
function rowsOf(
  { envelopes, entries }: SetBasedStream,
  recorded: ReadonlyMap<string, Recorded>,
): readonly GenericHistoryEntry[] {
  const voided = voidedIn(envelopes);
  return entries.flatMap(({ envelope, own, sending }) => {
    const event = recorded.get(envelope.id);
    if (event === undefined) return [];
    const { did, facts } = event;
    const undone = voided.has(envelope.id);
    return [{ did, game: ONLY_GAME, after: facts.after, own, undone, sending }];
  });
}

/** The tap Undo takes back, as the last-tap line names it; null for the start and for what the organiser records. */
export function undoneTap(did: GenericDone): GenericUndoneTap | null {
  return did.kind === 'points' || did.kind === 'ended' || did.kind === 'result' ? did : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The display
// ---------------------------------------------------------------------------------------------------------------

function displayOf(
  { engine, offered, names, context }: Match,
  { envelopes, entries }: SetBasedStream,
  { result, timed }: Folded,
  recorded: ReadonlyMap<string, Recorded>,
  undoable: boolean,
): GenericDisplay {
  const { state } = result;
  const outcome = outcomeOf(generic, result);
  const ending = endingOf(envelopes, outcome, names);
  return {
    sides: names.sides,
    context,
    cfg: offered,
    phase: phaseOf(state, timed, ending),
    timed,
    winner: winnerOf(outcome, names),
    ending,
    score: scoreOf(state),
    scored: state.score !== null || state.running !== undefined,
    moves: envelopes.length,
    own: entries.filter((entry) => entry.own).length,
    takes: (tap) => takes({ ...engine, cfg: offered }, names, envelopes, tap),
    lastTap: lastTapOf(envelopes, recorded, undoneTap),
    undoable,
  };
}

/** Whether the server would take this tap now: its own event, folded at the end of the stream. Worked out when asked. */
function takes(
  engine: GenericEngineMatch,
  { entrants }: SetBasedNames,
  envelopes: readonly EventEnvelope[],
  tap: GenericTap,
): boolean {
  const event = genericEventOf(tap, { home: entrants.first, away: entrants.second });
  if (event === null) return false;
  const last = envelopes[envelopes.length - 1];
  const next = envelopeOf(engine.fixtureId, {
    id: 'asked',
    seq: (last?.seq ?? 0) + 1,
    type: event.type,
    payload: event.payload,
    recordedAt: last?.recordedAt ?? new Date(0).toISOString(),
    voids: null,
    deviceLinkId: null,
  });
  return mayAppend(engine, envelopes, next);
}

/** The side the engine's outcome gives the match to; null for a draw, and for no outcome. */
const winnerOf = (outcome: MatchOutcome | null, names: SetBasedNames) =>
  outcome !== null && 'winner' in outcome ? sideOfEntrant(names, outcome.winner) : null;

/** A Time decides a match the engine still calls live; what the organiser ended is `ended`, a draw is `decided`. */
function phaseOf(
  { phase }: Readonly<GenericState>,
  timed: TimedEnd | null,
  ending: GenericEnding | null,
): GenericDisplay['phase'] {
  if (phase === 'pre') return 'notStarted';
  if (timed !== null) return 'decided';
  if (ending !== null) return 'ended';
  return phase === 'live' ? 'live' : 'decided';
}

const ABANDONED: GenericEnding = { kind: 'abandoned', side: null };

/**
 * How the organiser ended the match. A standing abandon comes first (ruling 336): where the division shares the points, the
 * engine's outcome is a draw, and the match is still an abandoned one.
 */
function endingOf(
  envelopes: readonly EventEnvelope[],
  outcome: MatchOutcome | null,
  names: SetBasedNames,
): GenericEnding | null {
  if (standing(envelopes, 'core.abandon').length > 0) return ABANDONED;
  if (outcome?.kind === 'double_walkover') return { kind: 'walkover', side: null };
  if (outcome?.kind !== 'award') return null;
  return { kind: endingKindOf(outcome.reason), side: sideOfEntrant(names, outcome.loser) };
}

/** Typed over every reason the engine lists, so one it adds does not compile until it has a word. */
const ENDING_KINDS = {
  walkover: 'walkover',
  retired: 'retired',
  disqualified: 'disqualified',
  withdrew: 'withdrew',
  bye: 'walkover',
} as const satisfies Readonly<Record<AwardReason, GenericEnding['kind']>>;

/** An award's or a forfeit's reason in the pad's words: a walkover for one this build does not know. */
export const endingKindOf = (reason: string): GenericEnding['kind'] =>
  Object.hasOwn(ENDING_KINDS, reason) ? ENDING_KINDS[reason as AwardReason] : 'walkover';
