import type { GameTime } from '@seazn/engine/core';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import type { PeriodCfg } from '@/domain/scoring/periodTypes';

/**
 * Time within the periods, pure (S2-8 design §6.1, §6.2): how long each period is, how long a suspension has left, and
 * the clock's face against the time played. Every stamp is whole seconds played in its period; only the face counts down.
 */

/** The phases with no match clock, and so no length: before the start, and the shoot-out. The engine's own words. */
const UNTIMED: readonly string[] = ['pre', 'SHOOTOUT'];

/**
 * Each timed phase's length in seconds. The engine keeps its own table private (`phaseLengths`), so this mirrors it, and a
 * contract test holds the two together. `phases` is the engine's order (`playPhases`): the first `periods.count`
 * timed ones are the periods, the rest overtime. `periodSeconds` counts only where it says what the minutes cannot,
 * periods of unequal length: one that gives a whole group the same length is ignored. A phase past the periods in a match
 * with no overtime has no length, never 0: a clock counting down from 0 would read over.
 */
export function periodLengths(
  cfg: PeriodCfg,
  phases: readonly string[],
): Readonly<Record<string, number>> {
  const timed = phases.filter((phase) => !UNTIMED.includes(phase));
  const { count, minutes } = cfg.periods;
  return Object.fromEntries([
    ...groupLengths(timed.slice(0, count), minutes, cfg.periodSeconds),
    ...(cfg.overtime === null
      ? []
      : groupLengths(timed.slice(count), cfg.overtime.minutes, cfg.periodSeconds)),
  ]);
}

function groupLengths(
  group: readonly string[],
  minutes: number,
  given: Readonly<Record<string, number>> = {},
): readonly (readonly [string, number])[] {
  const first = given[group[0] ?? ''];
  const uniform = group.every((phase) => given[phase] === first);
  return group.map((phase) => [phase, (uniform ? undefined : given[phase]) ?? minutes * 60]);
}

/**
 * The present moment, which suspension marks, the strength line and More are judged at (ruling R17). `reading` is the
 * clock's, and counts only while the clock of the engine's own period has started, running or paused. The shoot-out has
 * no clock: it is always its own 0, so a card served at once there is over as it is given. Null in a break, with a
 * clock never started, before the start and once the match is over: nothing is then known to have run out.
 */
export function periodNow(
  { phase, enginePhase, clock }: PeriodDisplay,
  reading: GameTime | null,
): GameTime | null {
  if (phase === 'shootout') return { period: enginePhase, elapsed: 0 };
  return clock.started && reading?.period === enginePhase ? reading : null;
}

/**
 * The seconds a suspension has left at `now`, 0 once it is over. Null when there is no time to show: it has no expiry,
 * its time runs out in a period not begun yet (the mark shows its class alone until then), or either period is not in
 * `order`, which the engine reads as never over.
 */
export function timeLeft(
  expiresAt: GameTime | null,
  now: GameTime,
  order: readonly string[],
): number | null {
  if (expiresAt === null) return null;
  const due = order.indexOf(expiresAt.period);
  const current = order.indexOf(now.period);
  // An unknown `now` (-1) is caught by the second half: every known period is after it.
  if (due < 0 || due > current) return null;
  return due < current ? 0 : Math.max(0, expiresAt.elapsed - now.elapsed);
}

/**
 * What the clock's face reads after `elapsed` seconds of a period (ruling 287). Counting down it stays at 0:00 past the
 * length, while the stamp goes on (ruling 288). A period of no known length has nothing to count down from.
 */
export function faceSeconds(
  elapsed: number,
  length: number | undefined,
  direction: 'up' | 'down',
): number {
  return direction === 'up' || length === undefined ? elapsed : Math.max(0, length - elapsed);
}

/** The seconds played that a face says, the inverse of `faceSeconds`: Correct is entered as the face reads. */
export function elapsedFromFace(
  face: number,
  length: number | undefined,
  direction: 'up' | 'down',
): number {
  return direction === 'up' || length === undefined ? face : Math.max(0, length - face);
}

/**
 * The seconds played after one of Correct's steppers moved the time on screen by `delta`: on a face counting down a step
 * up is time given back, so fewer seconds played. It moves what the scorer sees: past 0:00 a step up counts from the 0:00
 * shown, and a step that cannot move the face leaves the seconds as they are.
 */
export function stepOnFace(
  elapsed: number,
  delta: number,
  length: number | undefined,
  direction: 'up' | 'down',
): number {
  const face = faceSeconds(elapsed, length, direction);
  const next = Math.max(0, face + delta);
  return next === face ? elapsed : elapsedFromFace(next, length, direction);
}
