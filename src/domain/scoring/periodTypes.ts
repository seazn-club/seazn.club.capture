import type { FoldableModule, GameTime, MatchOutcome, ScoreSummary } from '@seazn/engine/core';
import type { PeriodPadRules } from '@seazn/engine/pad';
import type { MatchClockFacts } from '@/domain/scoring/matchClock';

/**
 * The types of the sports played in periods with timed suspensions (S2-8 design §7): what the phone reads of the engine's
 * period kernel, and the facts one such sport is. The kernel's own types cannot be imported (the package exports no
 * index for it), so these are readonly structural subsets of them, and each sport's module must be assignable to
 * `PeriodModuleDecl`. The compiler holds only the required fields to the engine that way: an optional one the engine
 * renamed would still be assignable, and read as absent. The contract tests (`hockeyEngine.contract.test.ts`) hold
 * those, by folding an event that sets each. No `period*` file names a sport or has a condition on one; a difference
 * between two sports is a fact on `PeriodSport`.
 */

/** One class of suspension: its minutes (null: the rest of the match) and whether the team plays short while it runs. */
export type PeriodClassView = {
  readonly minutes: number | null;
  readonly teamShort: boolean;
  readonly permanent?: boolean;
};

/** The match's config, as the engine's schema read it. */
export type PeriodCfg = {
  readonly periods: { readonly count: number; readonly minutes: number };
  /** Seconds by period, for periods of unequal length only (`periodLengths`). */
  readonly periodSeconds?: Readonly<Record<string, number>>;
  readonly overtime:
    | null
    | { readonly kind: 'sudden_death'; readonly minutes: number; readonly skaters?: number }
    | { readonly kind: 'periods'; readonly count: number; readonly minutes: number };
  readonly shootout: null | { readonly attempts: number; readonly clockSeconds?: number };
  /** Null: the competition tracks no suspensions, and the engine refuses one. */
  readonly suspensions: null | { readonly classes: Readonly<Record<string, PeriodClassView>> };
  readonly strength: { readonly base: number; readonly min: number };
  readonly goalKinds: readonly string[];
  readonly setPieceKinds: readonly string[];
  readonly assists: boolean;
};

/** The engine's sides: `home` and `away`, whichever the pad draws first. */
export type PeriodEngineSide = 'home' | 'away';

/** A suspension as the scoresheet keeps it: `expiresAt` is absent with no `startedAt`, and for the rest of the match. */
export type PeriodCard = {
  readonly side: PeriodEngineSide;
  readonly person?: string;
  readonly classKey: string;
  readonly reason?: string;
  readonly servedBy?: string;
  /** The minutes the official gave, when they are not the class's. */
  readonly minutes?: number;
  readonly startedAt?: GameTime;
  readonly expiresAt?: GameTime;
};

/** A running suspension. A permanent one cannot be ended. */
export type PeriodSuspension = PeriodCard & {
  readonly teamShort: boolean;
  readonly permanent: boolean;
};

/** One attempt of the shoot-out; a `void` one is a retake, and counts for nothing. */
export type PeriodAttempt = {
  readonly side: PeriodEngineSide;
  readonly scored: boolean;
  readonly person?: string;
  readonly void?: boolean;
};

/** The match as the engine's period kernel folds it. */
export type PeriodState = {
  readonly phase: string;
  readonly goals: Readonly<Record<PeriodEngineSide, number>>;
  readonly periods: readonly {
    readonly phase: string;
    readonly home: number;
    readonly away: number;
  }[];
  readonly suspensions: readonly PeriodSuspension[];
  readonly cardLog: readonly PeriodCard[];
  readonly shootout: { readonly kicks: readonly PeriodAttempt[] } | null;
  /** The newest stamp folded; absent until an event carries one. */
  readonly asOf?: GameTime;
  readonly outcome: MatchOutcome | null;
};

/** What the engine types a period sport's module as: `playPhases` is optional there, for sports with no clock. */
export type PeriodModuleDecl = FoldableModule<PeriodCfg, PeriodState> & {
  readonly configSchema: { parse(raw: unknown): PeriodCfg };
  summary(state: PeriodState): ScoreSummary;
  /** Each event type's payload schema, as far as the pad asks it: whether it takes a payload. */
  readonly eventSchemas?: Readonly<
    Record<string, { safeParse(payload: unknown): { readonly success: boolean } }>
  >;
};

/** The engine's module, as `periodEngine.ts` and the fold use it (`periodModule`). */
export type PeriodModule = PeriodModuleDecl & {
  /** Every phase a stamp can name, in the order they are played, `pre` and the shoot-out included. */
  playPhases(cfg: PeriodCfg): readonly string[];
};

/** A player as the sheets list one. */
export type PeriodPlayer = {
  readonly personId: string;
  readonly name: string;
  readonly number: number | null;
  readonly keeper: boolean;
};

/** How a class is drawn: a card in one of the pads' three card colours, or its short word. */
export type PeriodClassMark = 'advisory' | 'caution' | 'dismissal' | 'word';

/** What a class with no card colour is drawn as: the minutes the config gives it, or a word of the pad's own. */
export type PeriodShortWord = 'minutes' | 'misconduct' | 'game_misconduct' | 'match';

/** One sport, as facts: everything the shared files need to know of it. */
export type PeriodSport = {
  readonly key: 'hockey' | 'icehockey';
  /** The dictionary's prefix, `scoring.{copy}.*`. */
  readonly copy: 'hockey' | 'iceHockey';
  readonly module: PeriodModule;
  readonly rules: PeriodPadRules;
  readonly clock: MatchClockFacts;
  /** The position the team sheet gives a goalkeeper. */
  readonly keeperPosition: string;
  /** The classes in the order the sheet lists them, mildest first. */
  readonly ladder: readonly string[];
  /**
   * The classes whose player is off for the rest of the match though the engine's config does not say `permanent`: it gives
   * them a time, the team's to play short.
   */
  readonly dismissing: readonly string[];
  /**
   * Whether a player sent off can still be given a penalty: one hit can cost a major and a game misconduct, recorded in
   * either order (ruling R33). They are in no other list either way.
   */
  readonly penalisesSentOff: boolean;
  readonly markOf: (suspensionClass: string) => PeriodClassMark;
  /** How a class drawn as a word is shortened, or null for its own name (an organiser's class: its key). */
  readonly shortWordOf: (suspensionClass: string) => PeriodShortWord | null;
  /** Whether the clock's face shows the time played or the time left (ruling 287). A stamp is always the time played. */
  readonly direction: 'up' | 'down';
  /** The set piece kind of the column's third button, or null for none. */
  readonly corner: string | null;
  /** The set piece kind More offers. */
  readonly morePiece: string;
  /** What the goal sheet asks first (ruling 282). */
  readonly goalFirst: 'kind' | 'player';
  /**
   * Whether the sheet asks who serves the suspension (ruling 292): `person` is who was picked, null for nobody, and
   * `known` is false when the scorer answered Don't know. `(class, null, true)`, nobody picked and nobody unknown, asks
   * whether the class penalises no player at all: the player step itself is then Who serves it?. It must be true for bench
   * classes only, or the sheet never asks who the penalised player is.
   */
  readonly asksServer: (
    suspensionClass: string,
    person: PeriodPlayer | null,
    known: boolean,
  ) => boolean;
  /** Whether a goalkeeper can serve a suspension: where not, Who serves it? leaves them out (ruling R25). */
  readonly keeperServes: boolean;
};
