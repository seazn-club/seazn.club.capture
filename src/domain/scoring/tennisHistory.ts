import type { PadHistoryGroup, PadSide, PadText, PadVar } from '@/domain/scoring/padView';
import { sideNames } from '@/domain/scoring/setBasedSides';
import { levelWord } from '@/domain/scoring/tennisLevels';
import type {
  TennisDisplay,
  TennisDone,
  TennisEnding,
  TennisPadKey,
  TennisPerson,
} from '@/domain/scoring/tennisTypes';
import { timeCalledSaid } from '@/domain/scoring/timeCalled';

type Text = PadText<TennisPadKey>;

/**
 * One entry on the match's sheet as whoever keeps the score recorded it (S2-7 Task 8; rulings 225, 226): what it did then,
 * the set it was recorded in, what a point left on the board (`TennisFacts.after`), whether this phone recorded it, whether
 * Undo took it back, and whether it is this phone's tap still on its way to the server (design §6.4).
 */
export type TennisHistoryEntry = {
  readonly did: TennisDone;
  readonly set: number;
  readonly after: string;
  /** The game it was recorded in (`TennisFacts.game`), whether that was a breaker, who served it, and who won it if it closed it. */
  readonly game: number;
  readonly breaker: 'tiebreak' | 'matchTiebreak' | null;
  readonly server: PadSide | null;
  readonly closed: PadSide | null;
  readonly own: boolean;
  readonly undone: boolean;
  readonly sending: boolean;
};

/**
 * History (owner ruling 21; view only), the set-based sports' shape over tennis's own entries, grouped by the game they were
 * recorded in (ruling 238), the latest game first, each game's newest entry first, an entry Undo took back in its place. A
 * point that closes a game is in that game; a tap that is not a point (a violation, a break, the start, the toss) is in the game
 * under way; an award closes its game; a set entered by Set score is a group of its own, with no game. A point gives what it
 * left on the board, the call after it or the games when it closed a game; every other row gives none (its sentence says what
 * it did). The organiser's forfeit and abandon are rows like any other.
 */
export function tennisHistory(
  entries: readonly TennisHistoryEntry[],
  sides: TennisDisplay['sides'],
): readonly PadHistoryGroup<TennisPadKey>[] {
  const order = [...new Set(entries.map(groupOf))].reverse();
  return order.map((group) => {
    const members = entries.filter((entry) => groupOf(entry) === group);
    return {
      heading: headingOf(members, sides),
      rows: [...members].reverse().map((entry) => ({
        said: doneSaid(sides, entry.did),
        score: entry.did.kind === 'point' ? entry.after : null,
        by: entry.own ? ('thisPhone' as const) : ('otherScorer' as const),
        undone: entry.undone,
        sending: entry.sending,
      })),
    };
  });
}

/** The group an entry belongs to: its game (a tie-break is the set's game after its twelve, the match tie-break the set's first) or its Set score's own. */
function groupOf(entry: TennisHistoryEntry): string {
  if (entry.did.kind === 'setScore') return `score-${entry.set}-${entry.game}`;
  return `game-${entry.set}-${entry.game}`;
}

/**
 * The group's heading: "Set 2 · Game 3 · Ana Ruiz serving", with "· Bea Lund won" once a standing entry closed the game. The
 * server is the game's (the same for every entry in it), none when the engine cannot name the order; a tie-break names no server; a Set score's
 * group is "Set N".
 */
function headingOf(members: readonly TennisHistoryEntry[], sides: TennisDisplay['sides']): Text {
  const first = members[0];
  if (first === undefined) return { key: 'scoring.tennis.setHeading', vars: { set: 0 } };
  const set = first.set;
  if (first.did.kind === 'setScore') return { key: 'scoring.tennis.setHeading', vars: { set } };
  const closer =
    members.findLast((entry) => !entry.undone && entry.closed !== null)?.closed ?? null;
  const winner = closer === null ? null : sideNames(sides[closer]);
  if (first.breaker === 'matchTiebreak')
    return winner === null
      ? { key: 'scoring.tennis.history.matchTiebreak' }
      : { key: 'scoring.tennis.history.matchTiebreakWon', vars: { winner } };
  if (first.breaker === 'tiebreak')
    return winner === null
      ? { key: 'scoring.tennis.history.tiebreak', vars: { set } }
      : { key: 'scoring.tennis.history.tiebreakWon', vars: { set, winner } };
  const named = first.server;
  const vars = { set, game: first.game };
  if (named === null)
    return winner === null
      ? { key: 'scoring.tennis.history.gameNoServer', vars }
      : { key: 'scoring.tennis.history.gameWonNoServer', vars: { ...vars, winner } };
  const server = sideNames(sides[named]);
  return winner === null
    ? { key: 'scoring.tennis.history.game', vars: { ...vars, server } }
    : { key: 'scoring.tennis.history.gameWon', vars: { ...vars, server, winner } };
}

/** A person as typed, or "Player" for one the sheet no longer lists: never blank. */
export const personWord = (person: TennisPerson): PadVar<TennisPadKey> =>
  person.name ?? { key: 'scoring.tennis.player' };

/** Who a violation was for: the person named, else the side. */
export function whoWord(
  sides: TennisDisplay['sides'],
  side: PadSide,
  person: TennisPerson | null,
): PadVar<TennisPadKey> {
  return person === null ? sideNames(sides[side]) : personWord(person);
}

/**
 * What a tap did, in the last-tap line's words ("Point recorded — Ana Ruiz"): the line says it of the last tap, and History
 * of every tap, in the one vocabulary. A point that closed a game, a set or the match says so; the organiser's forfeit reads
 * "Retired · Bea Lund" and an abandon "Abandoned", as the pad's own result card does.
 */
export function doneSaid(sides: TennisDisplay['sides'], tap: TennisDone): Text {
  const side = (of: PadSide) => sideNames(sides[of]);
  switch (tap.kind) {
    case 'start':
      return { key: 'scoring.tennis.last.start' };
    case 'toss':
      return { key: 'scoring.tennis.last.toss', vars: { side: side(tap.side) } };
    case 'point':
      return pointSaid(side(tap.side), tap);
    case 'setScore':
      return { key: 'scoring.tennis.last.setScore', vars: { score: setScoreText(tap) } };
    case 'violation':
      return {
        key: 'scoring.tennis.last.violation',
        vars: { level: levelWord(tap.level), person: whoWord(sides, tap.side, tap.person) },
      };
    case 'award':
      return { key: 'scoring.tennis.last.award', vars: { side: side(tap.side) } };
    case 'break':
      return breakSaid(tap, tap.side === null ? null : side(tap.side));
    case 'ending':
      return endingSaid(tap.ending, sides, tap.side);
    case 'timeCalled':
      return timeCalledSaid(tap);
  }
}

/** A set score as it is written: the games, a tie-break set with the loser's points ("7–6(5)"). */
export function setScoreText(tap: {
  readonly first: number;
  readonly second: number;
  readonly tb: { readonly first: number; readonly second: number } | null;
}): string {
  const games = `${tap.first}–${tap.second}`;
  return tap.tb === null ? games : `${games}(${Math.min(tap.tb.first, tap.tb.second)})`;
}

function pointSaid(side: string, tap: Extract<TennisDone, { readonly kind: 'point' }>): Text {
  switch (tap.won) {
    case 'game':
      return { key: 'scoring.tennis.last.game', vars: { side } };
    case 'set':
      return { key: 'scoring.tennis.last.set', vars: { set: tap.set, side } };
    case 'match':
      return { key: 'scoring.tennis.last.match', vars: { side } };
    case 'none':
      return { key: 'scoring.tennis.last.point', vars: { side } };
  }
}

/** The break's kind in its sheet's word, with the side it was for when it had one. */
function breakSaid(
  tap: Extract<TennisDone, { readonly kind: 'break' }>,
  side: string | null,
): Text {
  const kind: Text = { key: `scoring.tennis.break.kind.${tap.breakKind}` };
  return side === null
    ? { key: 'scoring.tennis.last.break', vars: { kind } }
    : { key: 'scoring.tennis.last.breakFor', vars: { kind, side } };
}

/** "Retired · Bea Lund": the organiser's ending and the side at fault; with no side (an abandon), the word alone. */
export function endingSaid(
  ending: TennisEnding['kind'],
  sides: TennisDisplay['sides'],
  side: PadSide | null,
): Text {
  const word: Text = { key: `scoring.tennis.ending.${ending}` };
  if (side === null) return word;
  return { key: 'scoring.tennis.ending.by', vars: { ending: word, side: sideNames(sides[side]) } };
}
