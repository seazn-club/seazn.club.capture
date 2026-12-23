import type { GameTime } from '@seazn/engine/core';
import type { PadSide, PadText } from '@/domain/scoring/padView';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import { classText, playerLabel, playerMark, reasonText } from '@/domain/scoring/periodHistory';
import type {
  PeriodDisplay,
  PeriodPadKey,
  PeriodRunning,
  PeriodTeam,
} from '@/domain/scoring/periodPadTypes';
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
  type PeriodMove,
  type PeriodStepOption,
  type PeriodStepSheet,
  type PeriodSuspensionFlow,
} from '@/domain/scoring/periodSheetParts';
import { periodNow, timeLeft } from '@/domain/scoring/periodTime';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * A suspension's sheet, and the rows that end one early, pure (S2-8 design §6.3, rulings 291 to 293). The steps: the class,
 * the player (or, for a bench penalty, who serves it), who serves it where the sport asks, then the reason, with the
 * minutes the class gives said above it and a row each way to change them.
 */

/** A flow with its class chosen. */
type Classed = Extract<PeriodSuspensionFlow, { readonly class: string }>;

const CLASS = 'class.';
const REASON = 'reason.';

/** Card or Penalty pressed: its classes, or nothing where the match offers none. */
export function openSuspension(
  sport: PeriodSport,
  side: PadSide,
  { cfg }: PeriodDisplay,
  stamp: GameTime | null,
): PeriodMove {
  if (orderedClasses(sport, cfg).length === 0) return STAY;
  return flow({ kind: 'suspension', side, stamp, step: 'class' });
}

// ---------------------------------------------------------------------------------------------------------------
// The step on screen
// ---------------------------------------------------------------------------------------------------------------

export function suspensionStep(
  sport: PeriodSport,
  current: PeriodSuspensionFlow,
  display: PeriodDisplay,
): PeriodStepSheet {
  const team = display.sides[current.side];
  if (current.step === 'class') {
    return {
      title: sheetText(sport, 'whichClass', { team: team.name }),
      body: null,
      options: orderedClasses(sport, display.cfg).map((key) =>
        row(`${CLASS}${key}`, classText(sport.copy, key)),
      ),
    };
  }
  switch (current.step) {
    case 'player':
      return playerStep(sport, current, team);
    case 'server':
      return {
        title: sheetText(sport, 'whoServes', { team: team.name }),
        body: chosenText(sport, current, team, null),
        options: [...playerRows(serversOf(sport, current, team)), wordRow(sport, 'dontKnow')],
      };
    case 'reason':
      return reasonStep(sport, current, display);
  }
}

/** Who can serve it: anyone else on the team sheet, and a goalkeeper only where the sport has them serve. */
const serversOf = ({ keeperServes }: PeriodSport, { person }: Classed, { players }: PeriodTeam) =>
  players.filter(({ personId, keeper }) => personId !== person && (keeperServes || !keeper));

/** Everyone who can be given one; whoever the engine says has a green card already is noted, and can be picked (ruling 293). */
function playerStep(sport: PeriodSport, current: Classed, team: PeriodTeam): PeriodStepSheet {
  const what = classText(sport.copy, current.class);
  const note = sheetText(sport, 'escalated');
  const noted = playerRows(team.penalised).map((option, index) =>
    team.escalated.includes(team.penalised[index]!.personId) ? { ...option, note } : option,
  );
  return {
    title: sheetText(sport, 'of', { what, team: team.name }),
    body: null,
    options: [...noted, wordRow(sport, 'dontKnow')],
  };
}

/** No reason first, then the minutes' two rows for a class that has any, then the engine's reasons. */
function reasonStep(sport: PeriodSport, current: Classed, display: PeriodDisplay): PeriodStepSheet {
  const minutes = minutesOf(current, display);
  return {
    title: sheetText(sport, 'reason'),
    body: chosenText(sport, current, display.sides[current.side], minutes),
    options: [
      wordRow(sport, 'noReason'),
      ...(minutes === null ? [] : minuteRows(sport, minutes, display)),
      ...sport.rules.suspensionReasons.map((reason) =>
        row(`${REASON}${reason}`, reasonText(sport.copy, reason)),
      ),
    ],
  };
}

/** One minute less and one more: each off at the engine's bound. */
function minuteRows(
  sport: PeriodSport,
  minutes: number,
  { cfg }: PeriodDisplay,
): PeriodStepOption[] {
  const { min, max } = sport.rules.suspensionMinutes(cfg);
  const offered = (word: 'minuteLess' | 'minuteMore', open: boolean) =>
    open ? wordRow(sport, word) : { ...wordRow(sport, word), disabled: true };
  return [offered('minuteLess', minutes > min), offered('minuteMore', minutes < max)];
}

/** The minutes a class gives by itself, or null for one that lasts the rest of the match. */
const ownMinutes = (current: Classed, { cfg }: PeriodDisplay): number | null =>
  cfg.suspensions?.classes[current.class]?.minutes ?? null;

const minutesOf = (current: Classed, display: PeriodDisplay): number | null =>
  current.minutes ?? ownMinutes(current, display);

/** What is chosen so far: the class, whoever it is for and whoever serves it, and the minutes where there are any. */
function chosenText(
  sport: PeriodSport,
  current: Classed,
  team: PeriodTeam,
  minutes: number | null,
): PeriodStepSheet['body'] {
  const who = [current.person, current.servedBy]
    .map((personId) => labelOf(team.penalised, personId))
    .filter((label) => label !== null)
    .map((label) => ` · ${label}`)
    .join('');
  const vars = { class: classText(sport.copy, current.class), who };
  return minutes === null
    ? sheetText(sport, 'chosen', vars)
    : sheetText(sport, 'chosenMinutes', { ...vars, minutes });
}

// ---------------------------------------------------------------------------------------------------------------
// A choice
// ---------------------------------------------------------------------------------------------------------------

/** A choice the step offers (`periodChoose` has checked it). */
export function chooseSuspension(
  sport: PeriodSport,
  current: PeriodSuspensionFlow,
  id: string,
  display: PeriodDisplay,
): PeriodMove {
  const team = display.sides[current.side];
  switch (current.step) {
    case 'class':
      return flow(classChosen(sport, current, id.slice(CLASS.length), team));
    case 'player': {
      const player = playerChosen(team.penalised, id);
      const asked = sport.asksServer(current.class, player, player !== null);
      const person = player?.personId ?? null;
      return flow({ ...current, person, step: asked ? 'server' : 'reason' });
    }
    case 'server': {
      const servedBy = playerChosen(team.players, id)?.personId ?? null;
      return flow({ ...current, servedBy, step: 'reason' });
    }
    case 'reason':
      return reasonChosen(current, id, display);
  }
}

/**
 * The step after the class: the reason where there is no team sheet to pick from; else the player, or, for a class the
 * sport asks a server of with nobody penalised (a bench penalty), who serves it.
 */
function classChosen(
  sport: PeriodSport,
  { kind, side, stamp }: PeriodSuspensionFlow,
  suspensionClass: string,
  { sheet }: PeriodTeam,
): PeriodSuspensionFlow {
  const bench = sport.asksServer(suspensionClass, null, true);
  return {
    kind,
    side,
    stamp,
    step: sheet ? (bench ? 'server' : 'player') : 'reason',
    class: suspensionClass,
    person: null,
    servedBy: null,
    minutes: null,
  };
}

/** A minute less or more stays on the step; a reason, or none, records the suspension. */
function reasonChosen(current: Classed, id: string, display: PeriodDisplay): PeriodMove {
  const minutes = minutesOf(current, display);
  if (minutes !== null && (id === 'minuteLess' || id === 'minuteMore')) {
    const next = id === 'minuteLess' ? minutes - 1 : minutes + 1;
    // The class's own are never sent (design §6.3).
    return flow({ ...current, minutes: next === ownMinutes(current, display) ? null : next });
  }
  const { side, person, servedBy, stamp } = current;
  return tap({
    kind: 'suspension',
    side,
    class: current.class,
    person,
    servedBy,
    reason: wordChosen(REASON, id),
    minutes: current.minutes,
    stamp,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// End suspension early
// ---------------------------------------------------------------------------------------------------------------

export type PeriodEndRow = {
  readonly suspension: PeriodRunning;
  /** The running one its event would end instead, which has to end first; null when no other is in front. */
  readonly blockedBy: PeriodRunning | null;
  /** Its event would take one whose time is up and leave this one running, so it may need a second press. */
  readonly again: boolean;
};

const personOf = ({ person }: PeriodRunning): string | null => person?.personId ?? null;

/** One class, and one player or none: the engine cannot tell the two apart. */
const same = (one: PeriodRunning, other: PeriodRunning) =>
  one.class === other.class && personOf(one) === personOf(other);

/** Whether the engine would take `other` for `row`'s event: one that names no player fits any of its class. */
const fits = (row: PeriodRunning, other: PeriodRunning) =>
  row.person === null ? row.class === other.class : same(row, other);

/**
 * What End suspension early offers for a team at `now`, in the engine's order: the running ones that are not for the rest
 * of the match, identical ones once. The engine ends the first that fits, so a nameless one behind a named one of its
 * class is blocked by it (design §6.3). It also still holds one whose time is up, until its next stamped event: that one
 * is no row and blocks none, but an event it takes leaves the row's own running (ruling R15). With no reading nothing is
 * known to be over.
 */
export function endRows(
  { suspensions }: PeriodTeam,
  now: GameTime | null,
  phases: readonly string[],
): readonly PeriodEndRow[] {
  const isOver = ({ expiresAt }: PeriodRunning) =>
    now !== null && timeLeft(expiresAt, now, phases) === 0;
  const held = suspensions.filter(({ permanent }) => !permanent);
  const running = held.filter((one) => !isOver(one));
  return running
    .filter((one, index) => running.findIndex((other) => same(one, other)) === index)
    .map((suspension) => {
      const first = running.find((other) => fits(suspension, other)) ?? suspension;
      const taken = held.find((other) => fits(suspension, other)) ?? suspension;
      return {
        suspension,
        blockedBy: same(first, suspension) ? null : first,
        again: isOver(taken),
      };
    });
}

/**
 * A row's id names its suspension, never its place in the list, which can change under the finger (ruling R16). It holds a
 * person's id, so it stays inside the app: never in a record or a log line.
 */
const endId = (side: PadSide, suspension: PeriodRunning): string =>
  `end.${side}.${suspension.class}.${personOf(suspension) ?? ''}`;

/** An End early row: its label is always words of the pad's, never a name alone. */
export type PeriodEndOption = PeriodStepOption & { readonly label: PadText<PeriodPadKey> };

/** The rows as More draws them at `now` (`periodNow`'s): a blocked one is off, and says which to end first. */
export function endOptions(
  sport: PeriodSport,
  display: PeriodDisplay,
  side: PadSide,
  now: GameTime | null,
): readonly PeriodEndOption[] {
  const team = display.sides[side];
  return endRows(team, now, display.phases).map(({ suspension, blockedBy, again }) => {
    const option = row(
      endId(side, suspension),
      sheetText(sport, 'endEarly', {
        class: classText(sport.copy, suspension.class),
        who: suspension.person === null ? team.name : playerLabel(suspension.person),
      }),
    );
    if (blockedBy !== null) return { ...option, disabled: true, note: endFirst(sport, blockedBy) };
    return again ? { ...option, note: sheetText(sport, 'endAgain') } : option;
  });
}

/** "End #7's first": the number, the name of a player with none, the class where nobody is named. */
const endFirst = (sport: PeriodSport, { person, class: key }: PeriodRunning) =>
  sheetText(sport, 'endFirst', {
    who: person === null ? classText(sport.copy, key) : playerMark(person),
  });

/**
 * An End early row pressed at `stamp`: its tap at once, or nothing for one that is blocked, over or gone, judged at the
 * moment it was drawn at (`periodNow`). The row is found by the id it was drawn with, which is never read apart: a
 * class may have a dot in its key.
 */
export function endChosen(id: string, display: PeriodDisplay, stamp: GameTime | null): PeriodMove {
  for (const side of ['first', 'second'] as const) {
    const rows = endRows(display.sides[side], periodNow(display, stamp), display.phases);
    const chosen = rows.find(({ suspension }) => endId(side, suspension) === id);
    if (chosen !== undefined && chosen.blockedBy === null) {
      const { suspension } = chosen;
      const person = personOf(suspension);
      return tap({ kind: 'suspensionEnd', side, class: suspension.class, person, stamp });
    }
  }
  return STAY;
}
