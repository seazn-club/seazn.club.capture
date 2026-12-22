import type { GameTime } from '@seazn/engine/core';
import type { PadSide, PadText, PadVar } from '@/domain/scoring/padView';
import { playerLabel } from '@/domain/scoring/periodHistory';
import type {
  PeriodPadKey,
  PeriodSheetWord,
  PeriodTap,
  PeriodTeam,
} from '@/domain/scoring/periodPadTypes';
import type { PeriodPlayer, PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * What the step sheets of the sports played in periods share (S2-8 design §6.3): the flows, the moves, and the rows every
 * step is made of. `periodSheet.ts` opens and steps them all; the suspension's own steps are `periodSuspensionSheet.ts`.
 */

type Text = PadText<PeriodPadKey>;

/** One row of a step (the kit's `StepOption`, its words still keys). */
export type PeriodStepOption = {
  readonly id: string;
  readonly label: PadVar<PeriodPadKey>;
  readonly tone: 'standard' | 'destructive';
  readonly kind?: 'choice' | 'heading' | 'toggle';
  readonly checked?: boolean;
  /** Not offered now: greyed with its reason in `note`, and no press (`periodChoose` refuses it). */
  readonly disabled?: boolean;
  /** A second line under the label. */
  readonly note?: Text | null;
};

/** One step on screen: its title, what is already chosen, and its choices (the kit's step sheet). */
export type PeriodStepSheet = {
  readonly title: Text;
  readonly body: PadVar<PeriodPadKey> | null;
  readonly options: readonly PeriodStepOption[];
};

/** Which column's team a sheet is for, and the clock's reading when the button that opened it was pressed. */
type Opened = { readonly side: PadSide; readonly stamp: GameTime | null };

export type PeriodGoalFlow = Opened & {
  readonly kind: 'goal';
  readonly step: 'kind' | 'scorer' | 'ownGoal' | 'firstAssist' | 'secondAssist';
  readonly goalKind: string | null;
  readonly emptyNet: boolean;
  readonly scorer: string | null;
  readonly firstAssist: string | null;
};

/** A stroke or a penalty shot (`piece`), or a shot: how it ended, then who took it. */
export type PeriodTryFlow = Opened & {
  readonly kind: 'piece' | 'shot';
  readonly step: 'outcome' | 'taker';
  readonly outcome: string;
};

/** An attempt of the shoot-out, scored or missed as its button said; `missed` asks only whether it is retaken. */
export type PeriodAttemptFlow = {
  readonly kind: 'attempt';
  readonly side: PadSide;
  readonly step: 'taker' | 'missed';
  readonly scored: boolean;
};

export type PeriodSuspensionFlow = Opened & {
  readonly kind: 'suspension';
} & (
    | { readonly step: 'class' }
    | {
        readonly step: 'player' | 'server' | 'reason';
        readonly class: string;
        readonly person: string | null;
        readonly servedBy: string | null;
        /** The minutes the official gave; null while they are the class's own. */
        readonly minutes: number | null;
      }
  );

/** The sheet in progress: which flow, for which column's team, at which step, and what is chosen so far. */
export type PeriodFlow = PeriodGoalFlow | PeriodTryFlow | PeriodAttemptFlow | PeriodSuspensionFlow;

/** What a press or a choice does: shows a step, records the one tap, opens Correct or Match details, or nothing. */
export type PeriodMove =
  | { readonly kind: 'flow'; readonly flow: PeriodFlow }
  | { readonly kind: 'tap'; readonly tap: PeriodTap }
  | { readonly kind: 'other'; readonly id: 'correct' | 'details' }
  | { readonly kind: 'stay' };

export const STAY: PeriodMove = { kind: 'stay' };
export const flow = (next: PeriodFlow): PeriodMove => ({ kind: 'flow', flow: next });
export const tap = (made: PeriodTap): PeriodMove => ({ kind: 'tap', tap: made });

/** One of the sheets' own words, under the sport's prefix. */
export const sheetText = (
  { copy }: PeriodSport,
  word: PeriodSheetWord,
  vars?: Extract<Text, { readonly count?: undefined }>['vars'],
): Text => ({
  key: `scoring.${copy}.sheet.${word}`,
  ...(vars === undefined ? {} : { vars }),
});

export const row = <L extends PadVar<PeriodPadKey>>(
  id: string,
  label: L,
): PeriodStepOption & { readonly label: L } => ({ id, label, tone: 'standard' });

/** A row that is one of the sheets' own words, its id the word. */
export const wordRow = (sport: PeriodSport, word: PeriodSheetWord): PeriodStepOption =>
  row(word, sheetText(sport, word));

const PLAYER = 'p.';

export const playerRows = (players: readonly PeriodPlayer[]): PeriodStepOption[] =>
  players.map((player) => row(`${PLAYER}${player.personId}`, playerLabel(player)));

/** The player a choice names; null for the row that names nobody. */
export const playerChosen = ({ players }: PeriodTeam, id: string): PeriodPlayer | null =>
  players.find((player) => `${PLAYER}${player.personId}` === id) ?? null;

/** A person's label, as the sheets name a player, for the step that says who is chosen. */
export function labelOf({ players }: PeriodTeam, personId: string | null): string | null {
  const player = players.find((one) => one.personId === personId);
  return player === undefined ? null : playerLabel(player);
}

/** An engine's word a choice names: its id is the word after `prefix`, and only a row the step drew is ever chosen. */
export const wordChosen = (prefix: string, id: string): string | null =>
  id.startsWith(prefix) ? id.slice(prefix.length) : null;
