import type { GameTime } from '@seazn/engine/core';
import type { ClockBarAction, ClockBarView } from '@/domain/scoring/clockBarView';
import { minutesAndSeconds } from '@/domain/scoring/matchClock';
import type { PadSide, PadStateCard, PadText, PadVar } from '@/domain/scoring/padView';
import { periodEventType } from '@/domain/scoring/periodDone';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import { classText, periodText, pieceText, playerMark } from '@/domain/scoring/periodHistory';
import type {
  PeriodColumnWord,
  PeriodDisplay,
  PeriodPadKey,
  PeriodRunning,
} from '@/domain/scoring/periodPadTypes';
import { sheetText } from '@/domain/scoring/periodSheetParts';
import { endOptions } from '@/domain/scoring/periodSuspensionSheet';
import { faceSeconds, periodLengths, timeLeft } from '@/domain/scoring/periodTime';
import type { PeriodCfg, PeriodClassMark, PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * The parts of the screen the sports played in periods share (S2-8 design §6.1, §6.2, §6.4, §6.5): the two team columns
 * with their suspension marks, the strength line, the clock bar and the More sheet's items. Every button in a column
 * acts for that column's team. The match's config and the engine decide what is offered; the screen draws it and
 * decides nothing. It names no sport.
 */

type Text = PadText<PeriodPadKey>;

const SIDES: readonly PadSide[] = ['first', 'second'];

// ---------------------------------------------------------------------------------------------------------------
// The columns
// ---------------------------------------------------------------------------------------------------------------

/** One button in a column: its id names what it does and for whom (`goal.first`), which `periodOpen` reads. */
export type PeriodAction = {
  readonly id: string;
  readonly label: Text;
  /** What a screen reader hears: the word, its team and, on the primary one, the score it carries. */
  readonly said: Text;
  /** Goal, or Scored in the shoot-out: the lime square that carries the team's score. */
  readonly primary: boolean;
  readonly enabled: boolean;
};

/** A running suspension as its column draws it. */
export type PeriodMark = {
  /** Its card's colour, or `word` for a class with none, drawn as `markWord`. */
  readonly mark: PeriodClassMark;
  /** The engine's key of the class. */
  readonly class: string;
  /** Whose it is: `#7`, the name of a player with no number, empty with nobody named. */
  readonly label: string;
  /** Whether the label is a shirt number: short, and all that says whose it is, so it is never cut. A name can be. */
  readonly numbered: boolean;
  /** When it is over; null with no time, and for the rest of the match. */
  readonly expiresAt: GameTime | null;
};

export type PeriodColumn = {
  readonly side: PadSide;
  readonly actions: readonly PeriodAction[];
  readonly marks: readonly PeriodMark[];
};

/**
 * The two columns, home first, and in the shoot-out each team's attempts in order (scored or not), for the ●/○ rows; a
 * retake is in neither. In play a column is Goal, the suspension's button where the match offers a class, and the
 * corner's where the sport has one and the match records it. In the shoot-out, and once one has decided the match, it
 * is Scored and Missed, live only for the team the engine says is next, or for both before the first attempt. Nothing
 * is live under a card, before the start or once the match is decided.
 */
export function periodBoard(
  sport: PeriodSport,
  display: PeriodDisplay,
  card: PadStateCard<string> | null,
): {
  readonly columns: readonly [PeriodColumn, PeriodColumn];
  readonly kicks: readonly [readonly boolean[], readonly boolean[]] | null;
} {
  const live = card === null && (display.phase === 'play' || display.phase === 'shootout');
  return {
    columns: [columnOf(sport, display, 'first', live), columnOf(sport, display, 'second', live)],
    kicks: kicksOf(display.shootout),
  };
}

function columnOf(
  sport: PeriodSport,
  display: PeriodDisplay,
  side: PadSide,
  live: boolean,
): PeriodColumn {
  const { shootout } = display;
  const words = shootout === null ? playWords(sport, display.cfg) : SHOOTOUT_WORDS;
  const theirs =
    shootout === null || shootout.next === null || shootout.next === side ? live : false;
  const vars = { team: display.sides[side].name, value: periodValue(display, side) };
  return {
    side,
    actions: words.map((word) => ({
      id: `${word}.${side}`,
      label: { key: `scoring.${sport.copy}.column.${word}` },
      said: { key: `scoring.${sport.copy}.column.${word}Said`, vars },
      primary: word === 'goal' || word === 'scored',
      enabled: theirs,
    })),
    // A finished match has no time to count a suspension on, so one that ran out late would stand for good.
    marks:
      display.phase === 'decided'
        ? []
        : display.sides[side].suspensions.map((running) => markOf(sport, running)),
  };
}

const SHOOTOUT_WORDS: readonly PeriodColumnWord[] = ['scored', 'missed'];

const playWords = (sport: PeriodSport, cfg: PeriodCfg): readonly PeriodColumnWord[] => [
  'goal',
  ...(offersSuspension(sport, cfg) ? (['suspension'] as const) : []),
  ...(sport.corner !== null && cfg.setPieceKinds.includes(sport.corner)
    ? (['corner'] as const)
    : []),
];

/** Whether the match has any class to give; none too when it tracks no suspensions. */
export const offersSuspension = (sport: PeriodSport, cfg: PeriodCfg): boolean =>
  orderedClasses(sport, cfg).length > 0;

/** The team's score, and in the shoot-out the attempts scored after it, "2 (3)". */
export function periodValue({ score, shootout }: PeriodDisplay, side: PadSide): string {
  const goals = String(score[side]);
  return shootout === null ? goals : `${goals} (${shootout.scored[side]})`;
}

function kicksOf(
  shootout: PeriodDisplay['shootout'],
): readonly [readonly boolean[], readonly boolean[]] | null {
  if (shootout === null) return null;
  const of = (side: PadSide) =>
    shootout.kicks.filter((kick) => kick.side === side && !kick.void).map(({ scored }) => scored);
  return [of('first'), of('second')];
}

// ---------------------------------------------------------------------------------------------------------------
// The suspension marks
// ---------------------------------------------------------------------------------------------------------------

const markOf = (sport: PeriodSport, running: PeriodRunning): PeriodMark => ({
  mark: sport.markOf(running.class),
  class: running.class,
  label: running.person === null ? '' : playerMark(running.person),
  numbered: running.person !== null && running.person.number !== null,
  expiresAt: running.expiresAt,
});

/** The marks a column has room for (design §6.2). */
export const SHOWN_MARKS = 2;

/**
 * A team's marks at `now`, which is always `periodNow`'s: the soonest to end first, with the seconds each has left
 * (null where there is no time to show), then how many more there are. One at 0 is gone. One with no time comes last.
 * `order` is the match's phases as they are played (`PeriodDisplay.phases`); with no `now` nothing is known to be over.
 */
export function marksNow(
  marks: readonly PeriodMark[],
  now: GameTime | null,
  order: readonly string[],
): {
  readonly shown: readonly { readonly mark: PeriodMark; readonly left: number | null }[];
  readonly more: number;
} {
  const running = marks
    .map((mark) => ({ mark, left: now === null ? null : timeLeft(mark.expiresAt, now, order) }))
    .filter(({ left }) => left !== 0)
    .sort((one, other) => soonest(one.mark.expiresAt, other.mark.expiresAt, order));
  return {
    shown: running.slice(0, SHOWN_MARKS),
    more: Math.max(0, running.length - SHOWN_MARKS),
  };
}

function soonest(one: GameTime | null, other: GameTime | null, order: readonly string[]): number {
  const [a, b] = [placeIn(one, order), placeIn(other, order)];
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a.period - b.period || a.elapsed - b.elapsed;
}

/** Where an expiry falls in the match, or null for none and for a period the match does not have. */
function placeIn(expiresAt: GameTime | null, order: readonly string[]) {
  const period = expiresAt === null ? -1 : order.indexOf(expiresAt.period);
  return expiresAt === null || period < 0 ? null : { period, elapsed: expiresAt.elapsed };
}

/**
 * The short word a mark with no card colour is drawn as ("2 min", "Misc."), as the sport shortens it, else the class's
 * own name; an organiser's class by its key.
 */
export function markWord(
  { copy, shortWordOf }: PeriodSport,
  cfg: PeriodCfg,
  suspensionClass: string,
): PadVar<PeriodPadKey> {
  const short = shortWordOf(suspensionClass);
  const name = classText(copy, suspensionClass);
  if (short === null) return name;
  if (short !== 'minutes') return { key: `scoring.${copy}.mark.${short}` };
  const minutes = cfg.suspensions?.classes[suspensionClass]?.minutes ?? null;
  return minutes === null ? name : { key: `scoring.${copy}.mark.minutes`, vars: { minutes } };
}

/** What a screen reader hears of a mark: its class, whose it is and the time left, where there is one. */
export function markSaid({ copy }: PeriodSport, mark: PeriodMark, left: number | null): Text {
  const vars = {
    class: classText(copy, mark.class),
    who: mark.label === '' ? '' : ` ${mark.label}`,
  };
  return left === null
    ? { key: `scoring.${copy}.mark.said`, vars }
    : { key: `scoring.${copy}.mark.saidLeft`, vars: { ...vars, time: minutesAndSeconds(left) } };
}

/**
 * The line under the clock: the players each team has at `now`, which is always `periodNow`'s, home first ("11 v 10"),
 * the engine's own count, so "10 v 10" with both short. Null while neither team is, and once the match is decided.
 */
export function strengthLine(display: PeriodDisplay, now: GameTime | null): string | null {
  if (display.phase === 'decided') return null;
  return display.strengthAt(now)?.replace('v', ' v ') ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// The clock bar
// ---------------------------------------------------------------------------------------------------------------

/**
 * The clock bar: the face as the sport counts it at `readingNow`, the seconds played in the period (ruling 287). Out of
 * play the face is where the last period stopped (`stoppedAt`, ruling R18), and before the start it is the first period's
 * with nothing played. Between two periods it is the one to come, stopped at its start, with no word for the break. Start,
 * Pause or Resume only while a period is in play.
 */
export function periodClockBar(
  sport: PeriodSport,
  display: PeriodDisplay,
  readingNow: number,
): ClockBarView<PeriodPadKey> {
  const { enginePhase, phase, clock } = display;
  const { copy } = sport;
  const inPlay = phase === 'play';
  const at = inPlay
    ? { period: enginePhase, elapsed: readingNow }
    : (clock.stoppedAt ?? atFirst(display));
  const time = faceOf(sport, display, at);
  const running = clock.anchor?.running === true;
  // `started` is the current phase's, so it is false whenever no period is in play.
  const paused = !running && clock.started;
  return {
    time,
    period: phaseWord(sport, display),
    said: { key: `scoring.${copy}.clock.said`, vars: { time } },
    paused: paused ? { key: `scoring.${copy}.clock.paused` } : null,
    action: inPlay ? plateOf(sport, running ? 'pause' : paused ? 'resume' : 'start') : null,
  };
}

/**
 * The word under the time: the period or the shoot-out by name, Full time once the match has a result (ruling R29), however
 * it came. None before the start, and none for a match the organiser abandoned or forfeited.
 */
function phaseWord(
  sport: PeriodSport,
  { phase, enginePhase, calledOff }: PeriodDisplay,
): Text | null {
  if (phase === 'notStarted') return null;
  if (phase !== 'decided') return periodText(sport, enginePhase);
  return calledOff ? null : { key: `scoring.${sport.copy}.end.fullTime` };
}

/** The first period's start. The engine's order begins with `pre`. */
const atFirst = ({ phases, enginePhase }: PeriodDisplay): GameTime => ({
  period: phases[1] ?? enginePhase,
  elapsed: 0,
});

function faceOf(sport: PeriodSport, { cfg, phases }: PeriodDisplay, at: GameTime): string {
  const length = periodLengths(cfg, phases)[at.period];
  return minutesAndSeconds(faceSeconds(at.elapsed, length, sport.direction));
}

const plateOf = (
  { copy }: PeriodSport,
  kind: ClockBarAction<PeriodPadKey>['kind'],
): ClockBarAction<PeriodPadKey> => ({ kind, label: { key: `scoring.${copy}.clock.${kind}` } });

// ---------------------------------------------------------------------------------------------------------------
// More
// ---------------------------------------------------------------------------------------------------------------

/**
 * One item in the More sheet: its id names what it opens, which `periodOpen` reads; one that is off says why in `note`.
 * An End early row's id holds a person's id, so an id is never in a record or a log line.
 */
export type PeriodMoreItem = {
  readonly id: string;
  readonly label: Text;
  readonly disabled?: boolean;
  readonly note?: Text;
};

/**
 * The More sheet's items at `now`, which is always `periodNow`'s (ruling 286), each only while the engine takes its
 * event: the sport's set piece where the match records it and a shot, for each team; in the shoot-out, whose columns
 * are Scored and Missed, a suspension for each; End early for each one running; Correct once this period's clock has
 * started; Match details always.
 */
export function periodMoreItems(
  sport: PeriodSport,
  display: PeriodDisplay,
  now: GameTime | null,
): readonly PeriodMoreItem[] {
  const { copy } = sport;
  return [
    ...teamItems(sport, display),
    ...(takes(sport, display, 'suspension.end') ? endItems(sport, display, now) : []),
    ...(display.clock.started
      ? [{ id: 'correct', label: { key: `scoring.${copy}.more.correct` } } as const]
      : []),
    { id: 'details', label: { key: `scoring.${copy}.more.details` } },
  ];
}

/** Whether the engine takes this event of the sport's now. */
const takes = (
  sport: PeriodSport,
  { cfg, enginePhase }: PeriodDisplay,
  word: Parameters<typeof periodEventType>[1],
): boolean => sport.rules.eventAllowedInPhase(periodEventType(sport, word), enginePhase, cfg);

/** What is recorded for one team or the other: an item each, home first. */
function teamItems(sport: PeriodSport, display: PeriodDisplay): readonly PeriodMoreItem[] {
  const { cfg, phase, sides } = display;
  const { copy, morePiece } = sport;
  const perTeam = (word: string, label: (team: string) => Text): readonly PeriodMoreItem[] =>
    SIDES.map((side) => ({ id: `${word}.${side}`, label: label(sides[side].name) }));
  const of = (what: PadVar<PeriodPadKey>) => (team: string) =>
    sheetText(sport, 'of', { what, team });
  return [
    ...(takes(sport, display, 'set_piece') && cfg.setPieceKinds.includes(morePiece)
      ? perTeam('piece', of(pieceText(copy, morePiece)))
      : []),
    ...(takes(sport, display, 'shot')
      ? perTeam('shot', (team) => sheetText(sport, 'shot', { team }))
      : []),
    ...(phase === 'shootout' && offersSuspension(sport, cfg)
      ? perTeam('suspension', of(classText(copy, null)))
      : []),
  ];
}

const endItems = (
  sport: PeriodSport,
  display: PeriodDisplay,
  now: GameTime | null,
): readonly PeriodMoreItem[] =>
  SIDES.flatMap((side) =>
    endOptions(sport, display, side, now).map(({ id, label, disabled, note }) => ({
      id,
      label,
      ...(disabled === true ? { disabled } : {}),
      ...(note == null ? {} : { note }),
    })),
  );
