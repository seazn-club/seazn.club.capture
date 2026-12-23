import type { GameTime } from '@seazn/engine/core';
import { minutesAndSeconds } from '@/domain/scoring/matchClock';
import type { PadHistoryGroup, PadSide, PadText, PadVar } from '@/domain/scoring/padView';
import type { PeriodDone } from '@/domain/scoring/periodDone';
import {
  CLASS_WORDS,
  END_WORDS,
  GOAL_KIND_WORDS,
  OUTCOME_WORDS,
  PERIOD_WORDS,
  PIECE_WORDS,
  REASON_WORDS,
  type PeriodPadKey,
} from '@/domain/scoring/periodPadTypes';
import { faceSeconds, periodLengths } from '@/domain/scoring/periodTime';
import type { PeriodCfg, PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';
import { setBasedHistory, type SetBasedHistoryEntry } from '@/domain/scoring/setBasedHistory';

/**
 * The words for what an event did in a match played in periods (S2-8 design §6), and History (S2 ruling 21; view only),
 * which says every event in the last-tap line's words: "Goal · Riverside · #10 Silva 8:02". A time is what the clock's
 * face read then, so a face counting down says the time left (ruling 287). The words are the sport's own, under its
 * prefix; a class, kind or outcome with none is said as the engine says it.
 */

type Text = PadText<PeriodPadKey>;

/** What the words need of the match: the sport, the teams' names as typed, top first, and the config. */
export type PeriodWords = {
  readonly sport: PeriodSport;
  readonly names: Readonly<Record<PadSide, string>>;
  readonly cfg: PeriodCfg;
};

/** One entry on the match's sheet, in the engine's phase it was recorded in, with the goals after it, top first. */
export type PeriodHistoryEntry = Omit<SetBasedHistoryEntry<PeriodDone>, 'game'> & {
  readonly period: string;
};

/**
 * History: the entries grouped by period, the latest first, each period's newest entry first, an entry Undo took back
 * struck in its place. The score after each goal, top first; no other row has one.
 */
export function periodHistory(
  entries: readonly PeriodHistoryEntry[],
  words: PeriodWords,
): readonly PadHistoryGroup<PeriodPadKey>[] {
  const order = words.sport.module.playPhases(words.cfg);
  const games = entries.map(({ period, ...entry }) => ({ ...entry, game: order.indexOf(period) }));
  return setBasedHistory<PeriodDone, PeriodPadKey>(games, {
    heading: (game) => periodText(words.sport, order[game] ?? ''),
    said: (did) => doneSaid(words, did),
    scored: (did) => did.kind === 'goal',
  });
}

/** An engine phase's name: "3rd quarter", or the phase itself for one this build has no word for. */
export function periodText({ copy }: PeriodSport, phase: string): Text {
  const known = PERIOD_WORDS.find((word) => word === phase);
  return known === undefined
    ? { key: `scoring.${copy}.period.unknown`, vars: { period: phase } }
    : { key: `scoring.${copy}.period.${known}` };
}

/** What the end of `phase` is called: "End Q3", "Full time" for the last period before overtime, "End overtime". */
export function periodEndText({ sport, cfg }: Omit<PeriodWords, 'names'>, phase: string): Text {
  const { copy, module } = sport;
  // The order begins with `pre`, so the last period is at the periods' count.
  if (module.playPhases(cfg)[cfg.periods.count] === phase) {
    return { key: `scoring.${copy}.end.fullTime` };
  }
  const known = END_WORDS.find((word) => word === phase);
  return known === undefined
    ? { key: `scoring.${copy}.end.unknown`, vars: { period: phase } }
    : { key: `scoring.${copy}.end.${known}` };
}

/** What an event did, in the last-tap line's words: History says every event the same way. */
export function doneSaid(words: PeriodWords, did: PeriodDone): Text {
  const { copy } = words.sport;
  switch (did.kind) {
    case 'start':
      return { key: `scoring.${copy}.last.start` };
    case 'clock':
      return {
        key: `scoring.${copy}.last.${did.running ? 'clockStart' : 'clockPause'}`,
        vars: { at: timeAt(words, did.at, ' · ') },
      };
    case 'clockCorrect':
      return {
        key: `scoring.${copy}.last.clockCorrected`,
        vars: { at: timeAt(words, did.at, ' · ') },
      };
    case 'period':
      return {
        key: `scoring.${copy}.last.period`,
        vars: { end: periodEndText(words, did.ended), at: timeAt(words, did.at) },
      };
    case 'ending':
      return endingSaid(words, did);
    case 'settled':
      return {
        key: `scoring.${copy}.settled.by`,
        vars: {
          side: words.names[did.winner],
          how: { key: `scoring.${copy}.settled.${did.method}` },
        },
      };
    case 'attempt':
      return {
        key: `scoring.${copy}.last.${attemptWord(did)}`,
        vars: { team: words.names[did.side], who: who(did.person) },
      };
    default:
      return teamSaid(words, did);
  }
}

type Done<K extends PeriodDone['kind']> = Extract<PeriodDone, { kind: K }>;

/** The team's timed events. A goal names the team it counts for, an own goal's too, who put it in and who set it up. */
function teamSaid(
  words: PeriodWords,
  did: Done<'goal' | 'suspension' | 'suspensionEnd' | 'setPiece' | 'shot'>,
): Text {
  const { copy } = words.sport;
  const vars = {
    team: words.names[did.side],
    who: did.kind === 'goal' ? scorerAndAssists(did) : who(did.person),
    at: timeAt(words, did.at),
  };
  switch (did.kind) {
    case 'goal':
      return did.goalKind === null || did.goalKind === FIELD_GOAL
        ? { key: `scoring.${copy}.last.goal`, vars }
        : {
            key: `scoring.${copy}.last.goalKind`,
            vars: { ...vars, kind: kindText(copy, did.goalKind) },
          };
    case 'suspension':
    case 'suspensionEnd':
      return {
        key: `scoring.${copy}.last.${did.kind}`,
        vars: { ...vars, class: classText(copy, did.class) },
      };
    case 'setPiece': {
      const piece = pieceText(copy, did.piece);
      return did.outcome === null
        ? { key: `scoring.${copy}.last.setPiece`, vars: { ...vars, piece } }
        : {
            key: `scoring.${copy}.last.setPieceOutcome`,
            vars: { ...vars, piece, outcome: outcomeText(copy, did.outcome) },
          };
    }
    case 'shot':
      return {
        key: `scoring.${copy}.last.shot`,
        vars: { ...vars, outcome: outcomeText(copy, did.outcome) },
      };
  }
}

/** The kernel's plain goal, in either sport: the line says Goal and no more. */
export const FIELD_GOAL = 'fg';

/** A retake is neither scored nor missed. */
const attemptWord = (did: Done<'attempt'>) =>
  did.void ? 'attemptRetake' : did.scored ? 'attemptScored' : 'attemptMissed';

/** "Retired · Harbour": the organiser's ending and the side at fault; with no side, the ending alone. */
function endingSaid({ sport: { copy }, names }: PeriodWords, did: Done<'ending'>): Text {
  const ending: Text = { key: `scoring.${copy}.ending.${did.ending}` };
  return did.side === null
    ? ending
    : { key: `scoring.${copy}.ending.by`, vars: { ending, side: names[did.side] } };
}

/** The line after an Undo took an event back: "Undone — " and the event in its own words. */
export const undoneSaid = (words: PeriodWords, did: PeriodDone): Text => ({
  key: `scoring.${words.sport.copy}.last.undone`,
  vars: { what: doneSaid(words, did) },
});

/** A player as a line and a sheet name one: "#9 Okafor", or the name alone with no shirt number. */
export const playerLabel = ({ name, number }: PeriodPlayer): string =>
  number === null ? name : `#${number} ${name}`;

/** A player where there is room for little: "#9", or the name with no shirt number. */
export const playerMark = ({ name, number }: PeriodPlayer): string =>
  number === null ? name : `#${number}`;

const who = (person: PeriodPlayer | null): string =>
  person === null ? '' : ` · ${playerLabel(person)}`;

/**
 * The scorer and the assists as a scoresheet has them: "#10 Silva (#7, #4)". By number to keep the line short; an assist
 * with no number is named, and then the line is longer. How many lines it may take is the screen's.
 */
function scorerAndAssists({ person, assists = [] }: Done<'goal'>): string {
  if (assists.length === 0) return who(person);
  return `${person === null ? ' ·' : who(person)} (${assists.map(playerMark).join(', ')})`;
}

/**
 * What the clock's face read at a stamp ("8:02"), after `before`; nothing with no stamp, or in a phase with no clock
 * (before the start, the shoot-out).
 */
function timeAt({ sport, cfg }: PeriodWords, at: GameTime | null, before = ' '): string {
  if (at === null) return '';
  const length = periodLengths(cfg, sport.module.playPhases(cfg))[at.period];
  if (length === undefined) return '';
  return `${before}${minutesAndSeconds(faceSeconds(at.elapsed, length, sport.direction))}`;
}

type Copy = PeriodSport['copy'];
type Var = PadVar<PeriodPadKey>;

/** The engine's word as the dictionary's, or the engine's word itself for one this build has no words for. */
function wordOf<W extends string>(
  known: readonly W[],
  word: string,
  keyOf: (known: W) => PeriodPadKey,
): Var {
  const found = known.find((candidate) => candidate === word);
  return found === undefined ? word : { key: keyOf(found) };
}

/** A class's name ("Yellow card"), an organiser's own by its key; for an end that names none, the sport's one word. */
export const classText = (copy: Copy, word: string | null): Var =>
  word === null
    ? { key: `scoring.${copy}.class.any` }
    : wordOf(CLASS_WORDS, word, (known) => `scoring.${copy}.class.${known}`);

/** A goal's kind, a set piece, an outcome and a reason, each by its word or the engine's own. */
export const kindText = (copy: Copy, word: string) =>
  wordOf(GOAL_KIND_WORDS, word, (known) => `scoring.${copy}.goalKind.${known}`);
export const pieceText = (copy: Copy, word: string) =>
  wordOf(PIECE_WORDS, word, (known) => `scoring.${copy}.piece.${known}`);
export const outcomeText = (copy: Copy, word: string) =>
  wordOf(OUTCOME_WORDS, word, (known) => `scoring.${copy}.outcome.${known}`);
export const reasonText = (copy: Copy, word: string) =>
  wordOf(REASON_WORDS, word, (known) => `scoring.${copy}.reason.${known}`);
