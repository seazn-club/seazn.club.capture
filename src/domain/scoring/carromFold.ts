import {
  EngineError,
  foldMatchWithStoppage,
  forfeitOf,
  outcomeOf,
  summaryOf,
  type AwardReason,
  type EventEnvelope,
  type MatchOutcome,
} from '@seazn/engine/core';
import {
  carrom,
  CarromBoardSummary,
  CarromGameAdjust,
  CarromToss,
  type CarromBoardRecord,
  type CarromState,
} from '@seazn/engine/sports/carrom';
import {
  carromCfgOf,
  carromRefusalOf,
  type CarromEngineMatch,
} from '@/domain/scoring/carromEngine';
import { carromHistory, type CarromHistoryEntry } from '@/domain/scoring/carromHistory';
import { carromQueenNotes, errorName, openGameIndex } from '@/domain/scoring/carromPreview';
import type {
  CarromClosed,
  CarromDisplay,
  CarromDone,
  CarromEnding,
  CarromTypes,
  CarromUndoneTap,
} from '@/domain/scoring/carromTypes';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { PadSide } from '@/domain/scoring/padView';
import type { SportFold, SportFoldInput } from '@/domain/scoring/scoringSport';
import { lastTapOf, ZERO } from '@/domain/scoring/setBasedBoard';
import { lineupOf } from '@/domain/scoring/setBasedEngine';
import { standing } from '@/domain/scoring/setBasedEvents';
import { streamOf, voidedIn, voidsAgain, type SetBasedStream } from '@/domain/scoring/setBasedFold';
import { field, timeDone } from '@/domain/scoring/setBasedLedgerHistory';
import {
  namesOf,
  seatsOf,
  sideOfEntrant,
  type SetBasedNames,
} from '@/domain/scoring/setBasedSides';
import { timedEndOf, type TimedEnd } from '@/domain/scoring/timeCalled';
import { undoTarget } from '@/domain/scoring/undoTarget';
import { matchContextOf, type Bootstrap } from '@/domain/scoring/wire';

/**
 * A carrom match on the pad (S2-9 plan Task 5; design §6, §7): the server's ledger with this phone's queued taps on top,
 * folded through @seazn/engine, as the pad draws it. The engine decides every fact (a board's points, the queen's, whose
 * break it is, when a game ends, who won); this reads them off. Tennis's twin in shape: carrom is not set-based, so it folds
 * on its own and takes only the generic helpers (the stream, the voids, the sides, the last tap).
 */

type Match = {
  readonly engine: CarromEngineMatch;
  readonly names: SetBasedNames;
  readonly context: MatchContext;
};

/** What the fold says of one event. Its game is the one open before it: a board that wins its game opens the next. */
type Facts = {
  readonly game: number;
  /** That game's score after the event. */
  readonly after: Readonly<Record<PadSide, number>>;
  /** That game's last board after the event: a board event's own. */
  readonly board: CarromBoardRecord | null;
  readonly closed: CarromClosed;
  /** On the `core.time_called` that stands: how it ended the match. */
  readonly timed?: TimedEnd;
};

type Folded = {
  readonly result: ReturnType<typeof foldMatchWithStoppage<CarromEngineMatch['cfg'], CarromState>>;
  /** Each event still standing, by envelope id. */
  readonly facts: ReadonlyMap<string, Facts>;
  /** How a standing Time ended the match, else null: the engine's own state still reads live. */
  readonly timed: TimedEnd | null;
};

/** One event the pad has words for: what it did, and the fold's facts of it. */
type Recorded = { readonly did: CarromDone; readonly facts: Facts };

export function foldCarrom(input: SportFoldInput): SportFold<CarromTypes> {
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
    history: carromHistory(rowsOf(stream, recorded), display.sides),
  };
}

function matchOf(bootstrap: Bootstrap): Match | 'sides' | 'cfg' {
  const seats = seatsOf(bootstrap);
  const context = matchContextOf(bootstrap);
  if (seats === null || context === null) return 'sides';
  const cfg = carromCfgOf(bootstrap.cfg);
  if (cfg === null) return 'cfg';
  const lineups = { home: lineupOf(seats.first), away: lineupOf(seats.second) };
  return {
    engine: { fixtureId: bootstrap.fixtureId, cfg, lineups },
    names: namesOf(seats),
    context,
  };
}

/** Whether the server would append `next` after `before`: the web's own refusal of a double undo, then the engine's. */
function mayAppend(
  engine: CarromEngineMatch,
  before: readonly EventEnvelope[],
  next: EventEnvelope,
): boolean {
  if (voidsAgain(before, next)) return false;
  try {
    return carromRefusalOf(engine, [...before, next]) === null;
  } catch {
    // The engine choked on the server's own bytes: no queued tap is judged legal on top of them. `foldOf` meets the same
    // bytes next and says why the match is unfoldable.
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
  { cfg, lineups }: CarromEngineMatch,
  envelopes: readonly EventEnvelope[],
): Folded | string {
  const facts = new Map<string, Facts>();
  const ours: unknown[] = [];
  let open = 0;
  try {
    const result = foldMatchWithStoppage(carrom, cfg, lineups, envelopes, {
      onFolded: (state, event) => {
        try {
          facts.set(event.id, factsOf(state, open));
          open = openGameIndex(state);
        } catch (error) {
          ours.push(error);
          throw error;
        }
      },
    });
    const timed = timedEndOf(carrom, result);
    const called = result.timeCall && facts.get(result.timeCall.eventId);
    if (result.timeCall && called && timed) {
      facts.set(result.timeCall.eventId, { ...called, timed });
    }
    return { result, facts, timed };
  } catch (error) {
    if (ours.length > 0) throw error;
    return EngineError.is(error) ? `engine:${error.code}` : `damaged:${errorName(error)}`;
  }
}

/** The facts of an event, from the state after it and the index of the game that was open before it. */
function factsOf(state: Readonly<CarromState>, index: number): Facts {
  const game = state.games[index];
  return {
    game: index + 1,
    after: game === undefined ? ZERO : pairOf(game.score),
    board: game?.boards.at(-1) ?? null,
    closed: closedOf(state, index),
  };
}

/** What an event closed (plan ruling P2): "match" only when the game it closed was won by the match's winner. */
function closedOf({ games, outcome, entrants }: Readonly<CarromState>, index: number) {
  const winner = games[index]?.winner ?? null;
  if (winner === null) return 'none';
  if (outcome === null) return winner === 'draw' ? 'gameDrawn' : 'game';
  const won = winner !== 'draw' && outcome.kind === 'win' && outcome.winner === entrants[winner];
  return won ? 'match' : 'matchOver';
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
  engine: CarromEngineMatch,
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
): CarromDone | null {
  switch (type) {
    case 'core.start':
      return { kind: 'start' };
    case 'carrom.toss': {
      const side = sideOfEntrant(names, CarromToss.parse(payload).firstBreak);
      return side && { kind: 'toss', side };
    }
    case 'carrom.board.summary': {
      const { opponentCoinsLeft: coins } = CarromBoardSummary.parse(payload);
      return facts.board && boardDone(facts.board, coins, facts.closed, engine.cfg.queenPoints);
    }
    case 'carrom.game.adjust': {
      const { entrantId, delta, reason } = CarromGameAdjust.parse(payload);
      const side = sideOfEntrant(names, entrantId);
      return side && { kind: 'adjust', side, delta, reason, closed: facts.closed };
    }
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

/** A board as the engine recorded it. She "scored" at the engine's word, unless she is worth 0 (plan ruling P3). */
function boardDone(
  { winner, points, queenTo, queenScored }: CarromBoardRecord,
  coins: number,
  closed: CarromClosed,
  worth: number,
): CarromDone {
  const added = queenScored && worth > 0 ? 'scored' : 'noPoints';
  const queen = queenTo === null ? 'none' : added;
  return { kind: 'board', side: sideOf(winner), coins, queen, points, closed };
}

/** History's rows, in the stream's order: one for each event the pad has words for, one a void takes back marked. */
function rowsOf(
  { envelopes, entries }: SetBasedStream,
  recorded: ReadonlyMap<string, Recorded>,
): readonly CarromHistoryEntry[] {
  const voided = voidedIn(envelopes);
  return entries.flatMap(({ envelope, own, sending }) => {
    const event = recorded.get(envelope.id);
    if (event === undefined) return [];
    const { game, after } = event.facts;
    return [{ did: event.did, game, after, own, undone: voided.has(envelope.id), sending }];
  });
}

/** The tap Undo takes back, as the last-tap line names it; null for the start, the toss and what the organiser records. */
export function undoneTap(did: CarromDone): CarromUndoneTap | null {
  return did.kind === 'board' || did.kind === 'adjust' ? did : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The display
// ---------------------------------------------------------------------------------------------------------------

const sideOf = (side: 'home' | 'away'): PadSide => (side === 'home' ? 'first' : 'second');

const pairOf = (score: { readonly home: number; readonly away: number }) => ({
  first: score.home,
  second: score.away,
});

function displayOf(
  { engine, names, context }: Match,
  { envelopes, entries }: SetBasedStream,
  { result, timed }: Folded,
  recorded: ReadonlyMap<string, Recorded>,
  undoable: boolean,
): CarromDisplay {
  const { state } = result;
  const { cfg } = engine;
  const outcome = outcomeOf(carrom, result);
  const ending = endingOf(envelopes, outcome, names);
  const phase = phaseOf(state, timed, ending);
  const live = phase === 'live';
  const open = state.games[openGameIndex(state)];
  return {
    sides: names.sides,
    context,
    cfg,
    phase,
    timed,
    winner: outcome !== null && 'winner' in outcome ? sideOfEntrant(names, outcome.winner) : null,
    ending,
    ...placeOf(state),
    extraBoard: live && open !== undefined && open.boards.length >= cfg.maxBoards,
    breaker: live ? sideOfEntrant(names, field(carrom.summary(state).detail, 'breaker')) : null,
    toss: state.tossTaken ? sideOf(state.firstBreak) : null,
    score: open === undefined ? ZERO : pairOf(open.score),
    gamesWon: gamesWonOf(result, outcome, names),
    games: state.games.filter((game) => game.winner !== null).map((game) => pairOf(game.score)),
    moves: envelopes.length,
    own: entries.filter((entry) => entry.own).length,
    queenNotes: (winner, coins) =>
      carromQueenNotes({ engine, entrants: names.entrants, envelopes, state, winner, coins }),
    lastTap: lastTapOf(envelopes, recorded, undoneTap),
    undoable,
  };
}

/** A Time decides a match the engine still calls live; what the organiser ended is `ended`, a held draw is `decided`. */
function phaseOf(
  { phase }: Readonly<CarromState>,
  timed: TimedEnd | null,
  ending: CarromEnding | null,
): CarromDisplay['phase'] {
  if (phase === 'pre') return 'notStarted';
  if (timed !== null) return 'decided';
  if (ending !== null) return 'ended';
  return phase === 'live' ? 'live' : 'decided';
}

const ABANDONED: CarromEnding = { kind: 'abandoned', side: null };

/**
 * How the organiser ended the match. A standing abandon comes first (ruling 310): where the division shares the points, the
 * engine's outcome is a draw, and the match is still an abandoned one.
 */
function endingOf(
  envelopes: readonly EventEnvelope[],
  outcome: MatchOutcome | null,
  names: SetBasedNames,
): CarromEnding | null {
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
} as const satisfies Readonly<Record<AwardReason, CarromEnding['kind']>>;

/** An award's or a forfeit's reason in the pad's words: a walkover for one this build does not know. */
export const endingKindOf = (reason: string): CarromEnding['kind'] =>
  Object.hasOwn(ENDING_KINDS, reason) ? ENDING_KINDS[reason as AwardReason] : 'walkover';

/** The games won: the engine's count, or after an award its lines, which carry the games it credits (plan ruling P5). */
function gamesWonOf(
  result: Folded['result'],
  outcome: MatchOutcome | null,
  { entrants }: SetBasedNames,
): CarromDisplay['gamesWon'] {
  if (outcome?.kind !== 'award') return pairOf(result.state.gamesWon);
  const lines = summaryOf(carrom, result).perSide;
  const won = (side: PadSide) =>
    Number(lines.find((line) => line.entrantId === entrants[side])?.line);
  return { first: won('first'), second: won('second') };
}

/** The game and the board, by the engine's own ordinals and never its English labels (its types let either be absent). */
function placeOf(state: CarromState): Pick<CarromDisplay, 'game' | 'board'> {
  const segments = carrom.position?.(state).segments ?? [];
  const at = (key: string) => segments.find((segment) => segment.key === key)?.ordinal ?? 1;
  return { game: at('game'), board: at('board') };
}
