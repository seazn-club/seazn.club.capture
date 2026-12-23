import type { GameTime } from '@seazn/engine/core';
import type { PadSide, PadVar } from '@/domain/scoring/padView';
import { OWN_GOAL, otherSide } from '@/domain/scoring/periodDone';
import { outcomesOf } from '@/domain/scoring/periodEngine';
import { FIELD_GOAL, kindText, outcomeText, pieceText } from '@/domain/scoring/periodHistory';
import type { PeriodDisplay, PeriodPadKey, PeriodTeam } from '@/domain/scoring/periodPadTypes';
import {
  STAY,
  flow,
  labelOf,
  playerChosen,
  playerRows,
  row,
  sheetText,
  tap,
  wordChosen,
  wordRow,
  type PeriodAttemptFlow,
  type PeriodFlow,
  type PeriodGoalFlow,
  type PeriodMove,
  type PeriodStepOption,
  type PeriodStepSheet,
  type PeriodTryFlow,
} from '@/domain/scoring/periodSheetParts';
import {
  chooseSuspension,
  endChosen,
  openSuspension,
  suspensionStep,
} from '@/domain/scoring/periodSuspensionSheet';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * The step sheets of the sports played in periods, pure (S2-8 design §6.3 to §6.6): what a button opens, what each step
 * asks and offers, and what a choice does, the next step or the one tap the sheet records. Every button is a team's, so no
 * step asks for a team. The stamp is the clock's reading when the button was pressed, carried to the tap. A team with no
 * team sheet is asked for no player. The hook holds the step on screen; the screen draws it. It names no sport.
 */

type Stamp = GameTime | null;

const KIND = 'kind.';
const OUTCOME = 'outcome.';

/** The step a flow is at, as a name: the bounce window of a step appearing is per name. */
export const periodStepName = ({ kind, step }: PeriodFlow): string => `${kind}.${step}`;

// ---------------------------------------------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------------------------------------------

const SIDED = /^(goal|suspension|corner|scored|missed|piece|shot)\.(first|second)$/;

const seat = (word: string | undefined): PadSide => (word === 'second' ? 'second' : 'first');

/**
 * A column's button or a More item pressed (`goal.first`, `end.second.yellow.{person}`, `correct`): its first step, or
 * its tap at once where there is nothing to ask. Whether it is live now is the board's to say; one the match does not
 * have does nothing.
 */
export function periodOpen(
  sport: PeriodSport,
  id: string,
  display: PeriodDisplay,
  stamp: Stamp,
): PeriodMove {
  if (id === 'correct' || id === 'details') return { kind: 'other', id };
  if (id.startsWith('end.')) return endChosen(id, display, stamp);
  const sided = SIDED.exec(id);
  const side = seat(sided?.[2]);
  switch (sided?.[1]) {
    case 'goal':
      return openGoal(sport, side, display, stamp);
    case 'suspension':
      return openSuspension(sport, side, display, stamp);
    case 'corner':
      return takesPiece(sport.corner, display)
        ? tap({ kind: 'setPiece', side, piece: sport.corner, outcome: null, person: null, stamp })
        : STAY;
    case 'piece':
      return takesPiece(sport.morePiece, display) ? openTry('piece', side, stamp) : STAY;
    case 'shot':
      return openTry('shot', side, stamp);
    case 'scored':
    case 'missed':
      return openAttempt(side, sided[1] === 'scored', display);
    default:
      return STAY;
  }
}

const takesPiece = (piece: string | null, { cfg }: PeriodDisplay): piece is string =>
  piece !== null && cfg.setPieceKinds.includes(piece);

const openTry = (kind: PeriodTryFlow['kind'], side: PadSide, stamp: Stamp): PeriodMove =>
  flow({ kind, side, stamp, step: 'outcome', outcome: '' });

/** Goal: the kind, or the scorer, as the sport asks first (ruling 282); with no team sheet there is no scorer to ask. */
function openGoal(
  sport: PeriodSport,
  side: PadSide,
  display: PeriodDisplay,
  stamp: Stamp,
): PeriodMove {
  const step = sport.goalFirst === 'kind' ? 'kind' : 'scorer';
  const opened: PeriodGoalFlow = {
    kind: 'goal',
    side,
    stamp,
    step,
    goalKind: null,
    emptyNet: false,
    scorer: null,
    firstAssist: null,
  };
  return step === 'kind' || display.sides[side].sheet ? flow(opened) : goalTap(opened, null, []);
}

/** Scored or Missed: who took it; with no team sheet a goal records, and a miss may still be a retake (ruling R14). */
function openAttempt(side: PadSide, scored: boolean, display: PeriodDisplay): PeriodMove {
  if (display.sides[side].sheet) return flow({ kind: 'attempt', side, step: 'taker', scored });
  return scored
    ? tap({ kind: 'attempt', side, person: null, scored, retake: false })
    : flow({ kind: 'attempt', side, step: 'missed', scored });
}

// ---------------------------------------------------------------------------------------------------------------
// The step on screen
// ---------------------------------------------------------------------------------------------------------------

export function periodStep(
  sport: PeriodSport,
  current: PeriodFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  switch (current.kind) {
    case 'goal':
      return goalStep(sport, current, display);
    case 'suspension':
      return suspensionStep(sport, current, display);
    case 'piece':
    case 'shot':
      return tryStep(sport, current, display);
    case 'attempt':
      return current.step === 'missed'
        ? missedStep(sport, current, display)
        : takerStep(sport, current, display, null, [wordRow(sport, 'retake')]);
  }
}

function goalStep(
  sport: PeriodSport,
  current: PeriodGoalFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  const team = display.sides[current.side];
  const other = display.sides[otherSide(current.side)];
  switch (current.step) {
    case 'kind':
      return {
        title: sheetText(sport, 'whichGoal', { team: team.name }),
        body: null,
        options: [
          ...offeredKinds(sport, display).map((kind) =>
            row(`${KIND}${kind}`, kindLabel(sport, kind)),
          ),
          row(`${KIND}${OWN_GOAL}`, sheetText(sport, 'ownGoal', { team: other.name })),
        ],
      };
    case 'scorer':
      return scorerStep(sport, current, display);
    case 'ownGoal':
      return {
        title: sheetText(sport, 'whoPutItIn'),
        body: null,
        options: [
          emptyNetRow(sport, current),
          ...playerRows(other.players),
          wordRow(sport, 'dontKnow'),
        ],
      };
    case 'firstAssist':
    case 'secondAssist':
      return assistStep(sport, current, display);
  }
}

/** The first assist, or the second: the team without the scorer and any assist already named. */
function assistStep(
  sport: PeriodSport,
  current: PeriodGoalFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  const team = display.sides[current.side];
  const first = current.step === 'firstAssist';
  const named = [current.scorer, current.firstAssist];
  return {
    title: sheetText(sport, first ? 'firstAssist' : 'secondAssist'),
    body: labelOf(team.players, first ? current.scorer : current.firstAssist),
    options: [
      ...playerRows(team.players.filter(({ personId }) => !named.includes(personId))),
      wordRow(sport, first ? 'noAssist' : 'noSecondAssist'),
    ],
  };
}

/** The kinds the match lists, in its own order; Own goal is a row of its own, after them. */
const offeredKinds = ({ rules }: PeriodSport, { cfg }: PeriodDisplay): readonly string[] =>
  rules.goalKinds(cfg).filter((kind) => kind !== OWN_GOAL);

const kindLabel = (sport: PeriodSport, kind: string): PadVar<PeriodPadKey> =>
  kind === FIELD_GOAL ? sheetText(sport, 'fieldGoal') : kindText(sport.copy, kind);

const emptyNetRow = (sport: PeriodSport, { emptyNet }: PeriodGoalFlow): PeriodStepOption => ({
  ...wordRow(sport, 'emptyNet'),
  kind: 'toggle',
  checked: emptyNet,
});

/**
 * Who scored. Where the player comes first the kinds are switches here, one at most and none a plain goal, and Own goal is
 * a row; where the kind came first it is said above the players.
 */
function scorerStep(
  sport: PeriodSport,
  current: PeriodGoalFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  const { goalKind, side } = current;
  const team = display.sides[side];
  const kindFirst = sport.goalFirst === 'kind';
  const switches = offeredKinds(sport, display)
    .filter((kind) => kind !== FIELD_GOAL)
    .map((kind) => ({
      ...row(`${KIND}${kind}`, kindLabel(sport, kind)),
      kind: 'toggle' as const,
      checked: goalKind === kind,
    }));
  const ownGoal = row(
    'ownGoal',
    sheetText(sport, 'ownGoal', { team: display.sides[otherSide(side)].name }),
  );
  return {
    title: sheetText(sport, 'whoScored', { team: team.name }),
    body: kindFirst && goalKind !== null ? kindLabel(sport, goalKind) : null,
    options: [
      ...(kindFirst ? [] : switches),
      emptyNetRow(sport, current),
      ...playerRows(team.players),
      ...(kindFirst ? [] : [ownGoal]),
      wordRow(sport, 'dontKnow'),
    ],
  };
}

/** A stroke, a penalty shot or a shot: how it ended, Scored with the line that it adds no goal (ruling 290); then who. */
function tryStep(
  sport: PeriodSport,
  current: PeriodTryFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  if (current.step === 'taker') {
    return takerStep(sport, current, display, outcomeText(sport.copy, current.outcome), []);
  }
  const team = display.sides[current.side].name;
  const piece = current.kind === 'piece';
  const note = sheetText(sport, 'addsNoGoal');
  return {
    title: piece
      ? sheetText(sport, 'of', { what: pieceText(sport.copy, sport.morePiece), team })
      : sheetText(sport, 'shot', { team }),
    body: null,
    options: outcomesOf(sport, piece ? 'set_piece' : 'shot').map((outcome) => ({
      ...row(`${OUTCOME}${outcome}`, outcomeText(sport.copy, outcome)),
      ...(outcome === 'scored' ? { note } : {}),
    })),
  };
}

/** Who took it: the team's players, Don't know, and the rows only this flow has. */
function takerStep(
  sport: PeriodSport,
  { side }: PeriodTryFlow | PeriodAttemptFlow,
  display: PeriodDisplay,
  body: PeriodStepSheet['body'],
  after: readonly PeriodStepOption[],
): PeriodStepSheet {
  const team = display.sides[side];
  return {
    title: sheetText(sport, 'whoTookIt', { team: team.name }),
    body,
    options: [...playerRows(team.players), wordRow(sport, 'dontKnow'), ...after],
  };
}

/** A miss with nobody to name: one, or one taken again (ruling R14). */
function missedStep(
  sport: PeriodSport,
  { side }: PeriodAttemptFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  const missed = outcomeText(sport.copy, 'missed');
  return {
    title: sheetText(sport, 'of', { what: missed, team: display.sides[side].name }),
    body: null,
    options: [row('missed', missed), wordRow(sport, 'retake')],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A choice
// ---------------------------------------------------------------------------------------------------------------

/**
 * A choice on the step on screen: the next step, or the one tap the sheet records. One the step does not offer, or offers
 * greyed, does nothing (`stay`). The tap carries the reading its button was pressed at, never the reading now.
 */
export function periodChoose(
  sport: PeriodSport,
  current: PeriodFlow,
  id: string,
  display: PeriodDisplay,
): PeriodMove {
  const offered = periodStep(sport, current, display).options;
  if (!offered.some((option) => option.id === id && option.disabled !== true)) return STAY;
  switch (current.kind) {
    case 'goal':
      return chooseGoal(sport, current, id, display);
    case 'suspension':
      return chooseSuspension(sport, current, id, display);
    case 'piece':
    case 'shot':
      return chooseTry(sport, current, id, display);
    case 'attempt': {
      const { side, scored } = current;
      const retake = id === 'retake';
      const person = playerChosen(display.sides[side].players, id)?.personId ?? null;
      return tap({ kind: 'attempt', side, person, scored: scored && !retake, retake });
    }
  }
}

/** The goal so far as its one tap. */
const goalTap = (
  { side, goalKind, emptyNet, stamp }: PeriodGoalFlow,
  person: string | null,
  assists: readonly string[],
): PeriodMove => tap({ kind: 'goal', side, goalKind, person, assists, emptyNet, stamp });

function chooseGoal(
  sport: PeriodSport,
  current: PeriodGoalFlow,
  id: string,
  display: PeriodDisplay,
): PeriodMove {
  const team = display.sides[current.side];
  if (id === 'emptyNet') return flow({ ...current, emptyNet: !current.emptyNet });
  if (id === 'ownGoal') return ownGoalNext(current, display);
  const kind = wordChosen(KIND, id);
  if (kind !== null) return kindChosen(current, kind, display);
  switch (current.step) {
    case 'ownGoal': {
      const striker = playerChosen(display.sides[otherSide(current.side)].players, id);
      return goalTap(current, striker?.personId ?? null, []);
    }
    case 'firstAssist':
    case 'secondAssist':
      return assistChosen(current, id, team);
    default: {
      const scorer = playerChosen(team.players, id)?.personId ?? null;
      // Assists are asked where the player comes first and the competition records them (ruling 282, plan ruling P3).
      return sport.goalFirst === 'player' && display.cfg.assists
        ? flow({ ...current, scorer, step: 'firstAssist' })
        : goalTap(current, scorer, []);
    }
  }
}

/** An assist, or none: the first leads to the second; the second, or none, records the goal. */
function assistChosen(current: PeriodGoalFlow, id: string, team: PeriodTeam): PeriodMove {
  const { scorer, firstAssist } = current;
  const person = playerChosen(team.players, id)?.personId ?? null;
  if (current.step === 'firstAssist' && person !== null) {
    return flow({ ...current, firstAssist: person, step: 'secondAssist' });
  }
  const assists = [firstAssist, person].filter((one) => one !== null);
  return goalTap(current, scorer, assists);
}

/** A kind on its own step leads to who scored; as a switch it is turned, taking over from another. */
function kindChosen(current: PeriodGoalFlow, kind: string, display: PeriodDisplay): PeriodMove {
  if (current.step !== 'kind') {
    return flow({ ...current, goalKind: current.goalKind === kind ? null : kind });
  }
  if (kind === OWN_GOAL) return ownGoalNext(current, display);
  const next: PeriodGoalFlow = { ...current, goalKind: kind, step: 'scorer' };
  return display.sides[current.side].sheet ? flow(next) : goalTap(next, null, []);
}

/** An own goal: who struck it is one of the OTHER team, so it is that team's sheet that decides whether to ask. */
function ownGoalNext(current: PeriodGoalFlow, display: PeriodDisplay): PeriodMove {
  const next: PeriodGoalFlow = { ...current, goalKind: OWN_GOAL, step: 'ownGoal' };
  return display.sides[otherSide(current.side)].sheet ? flow(next) : goalTap(next, null, []);
}

function chooseTry(
  sport: PeriodSport,
  current: PeriodTryFlow,
  id: string,
  display: PeriodDisplay,
): PeriodMove {
  const team = display.sides[current.side];
  if (current.step === 'outcome') {
    const outcome = id.slice(OUTCOME.length);
    return team.sheet
      ? flow({ ...current, outcome, step: 'taker' })
      : tryTap(sport, { ...current, outcome }, null);
  }
  return tryTap(sport, current, playerChosen(team.players, id)?.personId ?? null);
}

const tryTap = (
  sport: PeriodSport,
  { kind, side, outcome, stamp }: PeriodTryFlow,
  person: string | null,
): PeriodMove =>
  tap(
    kind === 'piece'
      ? { kind: 'setPiece', side, piece: sport.morePiece, outcome, person, stamp }
      : { kind: 'shot', side, outcome, person, stamp },
  );
