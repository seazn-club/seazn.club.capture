import type { GameTime } from '@seazn/engine/core';
import type { ClockAnchor, ClockTap } from '@/domain/scoring/matchClock';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { PadSide } from '@/domain/scoring/padView';
import type {
  PeriodDone,
  PeriodEnding,
  PeriodSettleMethod,
  PeriodSettled,
} from '@/domain/scoring/periodDone';
import type { PeriodCfg, PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * The pad's types for the sports played in periods (S2-8 design §6, §7): the match as the pad shows it, the taps a scorer
 * makes, and the dictionary keys the pad names. What the phone reads of the engine is in `periodTypes.ts`. Persons are
 * named by id on the wire and by name and shirt number on the screen; neither ever reaches the record.
 */

/** A running suspension as the pad draws it. The state holds it until the next event, so `timeLeft` may already be 0. */
export type PeriodRunning = {
  readonly class: string;
  readonly person: PeriodPlayer | null;
  /** When it is over, in match time; null with no stamp, and for the rest of the match. */
  readonly expiresAt: GameTime | null;
  readonly permanent: boolean;
};

/** One team as its column draws it and its sheets list it. */
export type PeriodTeam = {
  readonly entrantId: string;
  /** The team's name as the organiser typed it. Never translated. */
  readonly name: string;
  /** Whether the bootstrap carried the team sheet (§6.6): without it the pad names no player. */
  readonly sheet: boolean;
  /**
   * Everyone on the team sheet who plays and was not sent off, starters first, then the bench: line changes are not recorded
   * (ruling 285). These are the only players a sheet lists and a tap may name, but for `penalised`.
   */
  readonly players: readonly PeriodPlayer[];
  /** Who a suspension can be given to: `players`, and where the sport says so those sent off too (ruling R33). */
  readonly penalised: readonly PeriodPlayer[];
  readonly suspensions: readonly PeriodRunning[];
  /** The persons the engine says already have a green card (ruling 293). */
  readonly escalated: readonly string[];
};

/** Before the start; the match in play (any period, overtime too); the shoot-out; over. */
export type PeriodPadPhase = 'notStarted' | 'play' | 'shootout' | 'decided';

/** What the last tap did, or the one Undo took back. */
export type PeriodLastTap = PeriodDone | { readonly kind: 'undone'; readonly tap: PeriodDone };

/** A match as the pad shows it, folded from the ledger and this phone's queued taps. */
export type PeriodDisplay = {
  readonly phase: PeriodPadPhase;
  /** The engine's own phase (`pre`, `Q1` …, `OT`, `SHOOTOUT`, `done`, `final`, `abandoned`): stamps name it. */
  readonly enginePhase: string;
  readonly cfg: PeriodCfg;
  /** Every phase a stamp can name, in the order they are played (the engine's `playPhases`). */
  readonly phases: readonly string[];
  readonly context: MatchContext;
  readonly sides: Readonly<Record<PadSide, PeriodTeam>>;
  /** The official score, the engine's: never a sum of goals (a shoot-out win may add one, §6.5). */
  readonly score: Readonly<Record<PadSide, number>>;
  readonly shootout: {
    /** Every attempt in order, the retakes too (`void`), which count for nothing. */
    readonly kicks: readonly {
      readonly side: PadSide;
      readonly scored: boolean;
      readonly void: boolean;
    }[];
    /** Whose attempt is next, the engine's word; null while either team may start, and once it is over. */
    readonly next: PadSide | null;
    readonly scored: Readonly<Record<PadSide, number>>;
  } | null;
  readonly clock: {
    /** The shared clock's anchor in the current phase, or none: it reads 0, stopped. */
    readonly anchor: ClockAnchor | null;
    /** The current phase's first Start stands: Correct is offered only then. */
    readonly started: boolean;
    /** The newest stamp folded, the floor a new stamp in its period may not go below. */
    readonly asOf: GameTime | null;
    /**
     * Where the last timed period played stands once none is in play (ruling R18): at its length, or its newest stamp
     * if later, when it was ended; at its newest stamp, 0 with none, when the match was decided inside it. No event of
     * the shoot-out moves it. Null before the start. In play it is the past: the face is the clock's reading.
     */
    readonly stoppedAt: GameTime | null;
  };
  /**
   * No time has passed in the current phase (ruling 294, plan P2 as amended): its clock has not started, none of the
   * sport's events in it is stamped above 0, and one with no stamp stands only in a match whose clock is used. A
   * suspension given now is stamped at 0 of the phase, to be served from its start.
   */
  readonly untouched: boolean;
  /** What End of period advances to now, the engine's word (`Q2` …, `FT`), or null when it takes none. */
  readonly nextAdvance: string | null;
  /**
   * The players each team has at `now`, the engine's chip ("10v11", home first; "10v10" with both short), or null while
   * neither is short. Read without the suspensions whose time is up by then, which the engine releases only at its next
   * event (§6.1).
   */
  readonly strengthAt: (now: GameTime | null) => string | null;
  /**
   * The organiser's settle that stands, or null: the engine's own word, whatever the last tap is. The engine's phase
   * stays `abandoned` after a settle, so nothing says the match was cancelled before asking this.
   */
  readonly settled: PeriodSettled | null;
  /** The organiser's abandon or forfeit stands, whatever followed it (a settle): the match was not played to a result. */
  readonly calledOff: boolean;
  readonly lastTap: PeriodLastTap | null;
  /** This phone's Undo has something to take back. */
  readonly undoable: boolean;
  /** Anything stands after the start: End of period is offered only then, never tied to the clock. */
  readonly kickedOff: boolean;
  /** The ledger's newest seq this display was folded over, 0 for none: a clock tap carries it as its `base`. */
  readonly ledgerTip: number;
};

/**
 * One tap the scorer makes. `side` is always the column the tap was made in: a goal's is the side credited, an own goal's
 * too. `stamp` is the clock's reading when the button that opened the sheet was pressed (null with no anchor). Persons
 * are ids; null is "Don't know", never sent.
 */
export type PeriodTap =
  | { readonly kind: 'start' }
  | ClockTap
  | {
      readonly kind: 'goal';
      readonly side: PadSide;
      readonly goalKind: string | null;
      readonly person: string | null;
      readonly assists: readonly string[];
      readonly emptyNet: boolean;
      readonly stamp: GameTime | null;
    }
  | {
      readonly kind: 'suspension';
      readonly side: PadSide;
      readonly class: string;
      readonly person: string | null;
      readonly servedBy: string | null;
      readonly reason: string | null;
      readonly minutes: number | null;
      readonly stamp: GameTime | null;
    }
  | {
      readonly kind: 'suspensionEnd';
      readonly side: PadSide;
      readonly class: string;
      readonly person: string | null;
      readonly stamp: GameTime | null;
    }
  | {
      readonly kind: 'setPiece';
      readonly side: PadSide;
      readonly piece: string;
      readonly outcome: string | null;
      readonly person: string | null;
      readonly stamp: GameTime | null;
    }
  | {
      readonly kind: 'shot';
      readonly side: PadSide;
      readonly outcome: string;
      readonly person: string | null;
      readonly stamp: GameTime | null;
    }
  | { readonly kind: 'period'; readonly stamp: GameTime | null }
  | {
      readonly kind: 'attempt';
      readonly side: PadSide;
      readonly person: string | null;
      readonly scored: boolean;
      readonly retake: boolean;
    };

/** The engine's phases the phone has words for; History and the clock bar show any other as the engine names it. */
export const PERIOD_WORDS = [
  'H1',
  'H2',
  'Q1',
  'Q2',
  'Q3',
  'Q4',
  'P1',
  'P2',
  'P3',
  'OT',
  'OT1',
  'OT2',
  'SHOOTOUT',
] as const;
export type PeriodWord = (typeof PERIOD_WORDS)[number];

/** The periods whose end has words of its own; the last one before overtime is `fullTime`. */
export const END_WORDS = ['H1', 'Q1', 'Q2', 'Q3', 'P1', 'P2', 'OT', 'OT1', 'OT2'] as const;
export type EndWord = (typeof END_WORDS)[number];

/** The classes the engine's presets list, for either sport: an organiser may offer any of them. */
export const CLASS_WORDS = [
  'green',
  'yellow',
  'red',
  'minor',
  'bench_minor',
  'double_minor',
  'major',
  'misconduct',
  'game_misconduct',
  'match',
] as const;
export type ClassWord = (typeof CLASS_WORDS)[number];

/** The goal kinds a line names. A field goal (`fg`) is a plain goal, and a kind outside these is said as the engine says it. */
export const GOAL_KIND_WORDS = ['pc', 'stroke', 'pp', 'sh', 'ps', 'og'] as const;
export type GoalKindWord = (typeof GOAL_KIND_WORDS)[number];

export const PIECE_WORDS = ['pc', 'stroke', 'ps'] as const;
export type PieceWord = (typeof PIECE_WORDS)[number];

export const OUTCOME_WORDS = ['scored', 'saved', 'missed', 'post', 'blocked'] as const;
export type OutcomeWord = (typeof OUTCOME_WORDS)[number];

/** The reasons the engine lists for a suspension, for either sport, in its own order. */
export const REASON_WORDS = [
  'tripping',
  'hooking',
  'holding',
  'holding_the_stick',
  'slashing',
  'high_sticking',
  'cross_checking',
  'roughing',
  'elbowing',
  'charging',
  'boarding',
  'checking_from_behind',
  'interference',
  'delay_of_game',
  'too_many_men',
  'unsportsmanlike_conduct',
  'fighting',
  'illegal_equipment',
  'obstruction',
  'dangerous_play',
  'dissent',
  'time_wasting',
  'other',
] as const;
export type PeriodReasonWord = (typeof REASON_WORDS)[number];

/** The step sheets' own words (design §6.3): their questions, and the rows that are neither a player nor an engine's word. */
export type PeriodSheetWord =
  | 'whichGoal'
  | 'fieldGoal'
  | 'ownGoal'
  | 'whoScored'
  | 'whoPutItIn'
  | 'dontKnow'
  | 'emptyNet'
  | 'firstAssist'
  | 'noAssist'
  | 'secondAssist'
  | 'noSecondAssist'
  /** What a step is about and for whom: "Yellow card · Riverside". */
  | 'of'
  | 'shot'
  | 'whoTookIt'
  | 'addsNoGoal'
  | 'retake'
  | 'whichClass'
  | 'whoServes'
  | 'escalated'
  | 'reason'
  | 'noReason'
  /** What a suspension's sheet has so far: "Yellow card · #7 Okafor", and the minutes it is for. */
  | 'chosen'
  | 'chosenMinutes'
  | 'minuteLess'
  | 'minuteMore'
  | 'endEarly'
  | 'endFirst'
  | 'endAgain';

/** The last-tap line's sentences, one per thing an event did, and the one that says it was undone. */
export type PeriodLastWord =
  | 'start'
  | 'clockStart'
  | 'clockPause'
  | 'clockCorrected'
  | 'goal'
  | 'goalKind'
  | 'suspension'
  | 'suspensionEnd'
  | 'setPiece'
  | 'setPieceOutcome'
  | 'shot'
  | 'period'
  | 'attemptScored'
  | 'attemptMissed'
  | 'attemptRetake'
  | 'undone';

/** The columns' buttons, by what their ids call them (`goal.first`). */
export type PeriodColumnWord = 'goal' | 'suspension' | 'corner' | 'scored' | 'missed';

/** The rules rows' labels and values (Match details), but the one with a count. */
export type PeriodRuleWord =
  | 'format'
  | 'periods'
  | 'minutes'
  | 'overtime'
  | 'suddenDeath'
  | 'shootout'
  | 'suspensions'
  /** A class's name as a row's label. */
  | 'class'
  | 'restOfMatch'
  | 'none';

/**
 * Every dictionary key the pad names, under the sport's own prefix (`PeriodSport.copy`). The kit translates them as
 * `MessageKey`, so each must exist under both prefixes in en.json.
 */
export type PeriodPadKey = `scoring.${PeriodSport['copy']}.${
  | `period.${PeriodWord | 'unknown'}`
  | `end.${EndWord | 'fullTime' | 'unknown'}`
  | `class.${ClassWord | 'any'}`
  | `goalKind.${GoalKindWord}`
  | `piece.${PieceWord}`
  | `outcome.${OutcomeWord}`
  | `ending.${PeriodEnding | 'by'}`
  | `settled.${PeriodSettleMethod | 'by'}`
  | `last.${PeriodLastWord}`
  | `sheet.${PeriodSheetWord}`
  | `reason.${PeriodReasonWord}`
  | `clock.${'start' | 'pause' | 'resume' | 'paused' | 'said'}`
  | `column.${PeriodColumnWord | `${PeriodColumnWord}Said`}`
  | `mark.${'minutes' | 'misconduct' | 'game_misconduct' | 'match' | 'said' | 'saidLeft' | 'more'}`
  | `more.${'correct' | 'details'}`
  | `correct.${'title' | 'set' | 'floor' | 'back60' | 'back10' | 'fwd10' | 'fwd60'}`
  | 'hold.name'
  | `rules.${PeriodRuleWord | 'shootoutAttempts.other'}`
  | 'start.ask'
  | 'tool.more'
  | 'tallySaid'
  | 'hint'}`;

/** The pad types of a sport played in periods: what the match runtime is generic over (`SportTypes`). */
export type PeriodTypes = {
  readonly tap: PeriodTap;
  readonly display: PeriodDisplay;
  readonly padKey: PeriodPadKey;
  readonly undone: PeriodDone;
};
