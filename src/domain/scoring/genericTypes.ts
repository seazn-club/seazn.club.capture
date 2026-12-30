import type { GenericCfg, Tally } from '@/domain/scoring/genericEngine';
import type { MatchContext } from '@/domain/scoring/matchContext';
import type { PadSide } from '@/domain/scoring/padView';
import type { SetBasedSide } from '@/domain/scoring/setBasedSides';
import type { TimeCalledDone, TimeCalledKey, TimedEnd } from '@/domain/scoring/timeCalled';

/**
 * The types of the engine's `generic` sport (S2-10 plan Task 4; design §5 to §7), in a file of their own so the fold, the
 * events and the pads can name them. The engine decides every field of the display: the pads only draw them. The first side
 * is `home`, the second `away`.
 */

/** Who won, as a win/loss match records it. */
export type GenericWinner = PadSide | 'draw';

/**
 * One tap the scorer can make. A point's `points` is negative to take one off. `end` settles from the engine's own tally,
 * and `at` is the tally under the finger as the hold began (plan ruling P4); `final` is a typed score.
 */
export type GenericTap =
  | { readonly kind: 'start' }
  | { readonly kind: 'points'; readonly side: PadSide; readonly points: number }
  | { readonly kind: 'end'; readonly at: Tally }
  | { readonly kind: 'final'; readonly score: Tally }
  | { readonly kind: 'result'; readonly winner: GenericWinner };

/** How the organiser ended the match; `side` is the side at fault, null when neither is. */
export type GenericEnding = {
  readonly kind: 'walkover' | 'retired' | 'disqualified' | 'withdrew' | 'abandoned';
  readonly side: PadSide | null;
};

/** What a tap did when it was recorded: never an Undo. The ending and the called time are the organiser's. */
export type GenericDone =
  | { readonly kind: 'start' }
  | {
      readonly kind: 'points';
      readonly side: PadSide;
      readonly points: number;
      readonly after: Tally;
    }
  /** Ended on a score: by End match, or by a typed one. */
  | { readonly kind: 'ended'; readonly score: Tally }
  | { readonly kind: 'result'; readonly winner: GenericWinner }
  | { readonly kind: 'ending'; readonly ending: GenericEnding }
  | TimeCalledDone;

/** A tap Undo took back, as the last-tap line names it: never the start, whose Undo returns to the Start screen. */
export type GenericUndoneTap = Extract<
  GenericDone,
  { readonly kind: 'points' | 'ended' | 'result' }
>;

export type GenericLastTap =
  GenericDone | { readonly kind: 'undone'; readonly tap: GenericUndoneTap };

export type GenericDisplay = {
  readonly sides: Readonly<Record<PadSide, SetBasedSide>>;
  readonly context: MatchContext;
  /** The match's config, with no draws where it is in a knockout: what the scorer is told and offered. */
  readonly cfg: GenericCfg;
  /** `ended` is the organiser's ending; `decided` with no `winner` is a draw. */
  readonly phase: 'notStarted' | 'live' | 'decided' | 'ended';
  /** The Time that ended the match, if one did (`timeCalled`). */
  readonly timed: TimedEnd | null;
  readonly winner: PadSide | null;
  readonly ending: GenericEnding | null;
  /** The engine's score once a result stands, else its running tally, else 0–0 (ruling 343). */
  readonly score: Tally;
  /** The engine holds a tally or a score: false in a win/loss match, whose 0–0 is no score to show. */
  readonly scored: boolean;
  /** The events in the stream the pad is drawn from, voids and this phone's queued taps included. */
  readonly moves: number;
  /** How many of `moves` are this phone's, sent or queued; what is not is others'. */
  readonly own: number;
  /** The engine's word on a tap, now. */
  readonly takes: (tap: GenericTap) => boolean;
  readonly lastTap: GenericLastTap | null;
  readonly undoable: boolean;
};

/** The dictionary keys the pads' words name. `refusal.*` is the shared line's (`PadLineKey`). */
export type GenericPadKey =
  | TimeCalledKey
  | 'scoring.generic.start.ask'
  | 'scoring.generic.hold.name'
  | 'scoring.generic.hold.note'
  | 'scoring.generic.bar.inPlay'
  | 'scoring.generic.bar.whoWon'
  | 'scoring.generic.bar.rules'
  | 'scoring.generic.mode.score'
  | 'scoring.generic.mode.winLoss'
  | 'scoring.generic.draws.allowed'
  | 'scoring.generic.draws.none'
  | 'scoring.generic.column.plusOne'
  | 'scoring.generic.column.key'
  | 'scoring.generic.column.said'
  | 'scoring.generic.choice.won'
  | 'scoring.generic.choice.draw'
  | 'scoring.generic.choice.tally'
  | 'scoring.generic.tallySaid'
  | 'scoring.generic.tallyNone'
  | 'scoring.generic.tool.end'
  | 'scoring.generic.tool.more'
  | 'scoring.generic.end.noPoints'
  | 'scoring.generic.end.level'
  | 'scoring.generic.sheet.more'
  | 'scoring.generic.sheet.takeOff'
  | 'scoring.generic.sheet.nothingOff'
  | 'scoring.generic.sheet.final'
  | 'scoring.generic.final.title'
  | 'scoring.generic.final.save'
  | 'scoring.generic.final.level'
  | 'scoring.generic.confirm.won'
  | 'scoring.generic.confirm.draw'
  | 'scoring.generic.confirm.record'
  | 'scoring.generic.last.start'
  | 'scoring.generic.last.points'
  | 'scoring.generic.last.ended'
  | 'scoring.generic.last.won'
  | 'scoring.generic.last.draw'
  | 'scoring.generic.last.undone.points'
  | 'scoring.generic.last.undone.result'
  | 'scoring.generic.result.won'
  | 'scoring.generic.result.draw'
  | 'scoring.generic.ending.walkover'
  | 'scoring.generic.ending.retired'
  | 'scoring.generic.ending.disqualified'
  | 'scoring.generic.ending.withdrew'
  | 'scoring.generic.ending.abandoned'
  | 'scoring.generic.ending.by'
  | 'scoring.generic.rules.result'
  | 'scoring.generic.rules.byScore'
  | 'scoring.generic.rules.winLoss'
  | 'scoring.generic.rules.draw'
  | 'scoring.generic.rules.allowed'
  | 'scoring.generic.rules.notAllowed'
  | 'scoring.generic.history.heading';

/** The sport's row of types, for the shared screen and hooks. */
export type GenericTypes = {
  readonly tap: GenericTap;
  readonly display: GenericDisplay;
  readonly padKey: GenericPadKey;
  readonly undone: GenericUndoneTap;
};
