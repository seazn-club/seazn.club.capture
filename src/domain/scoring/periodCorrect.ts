import { minutesAndSeconds } from '@/domain/scoring/matchClock';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { faceSeconds, periodLengths, stepOnFace } from '@/domain/scoring/periodTime';
import type { PeriodSport } from '@/domain/scoring/periodTypes';

/**
 * Correct, for the sports played in periods, pure (S2-8 design §6.4): the scorer moves the time as the face shows it, and
 * the time played is what is recorded. The sheet holds the move alone, `delta` seconds played from the clock's own
 * reading, so a running clock runs on under it and a time set unchanged is the reading itself, past 0:00 too. No time
 * goes under the last event's stamp in the period: the web refuses one.
 */

/** A move of Correct's steppers, in seconds of the face. */
export type ClockDelta = -60 | -10 | 10 | 60;

/** Correct's sheet at one moment. */
export type CorrectNow = {
  /** The time on the sheet, as the face counts it. */
  readonly time: string;
  /** Whether the time is at the last event's: the steppers towards `earlier` do nothing more. */
  readonly atFloor: boolean;
  /** The last event's time, as the face counts it. */
  readonly floorTime: string;
  /** The steppers that go earlier in the period: back on a face counting up, on for one counting down. */
  readonly earlier: 'back' | 'on';
};

/** The seconds played that Set records. */
export const correctedTo = (display: PeriodDisplay, reading: number, delta: number): number =>
  Math.max(floorOf(display), reading + delta);

/** The move held after a stepper. One that would pass the floor stops there, so the time runs on from it at once. */
export function correctStep(
  sport: PeriodSport,
  display: PeriodDisplay,
  reading: number,
  delta: number,
  by: ClockDelta,
): number {
  const from = correctedTo(display, reading, delta);
  const to = stepOnFace(from, by, lengthOf(display), sport.direction);
  return Math.max(floorOf(display), to) - reading;
}

export function correctNow(
  sport: PeriodSport,
  display: PeriodDisplay,
  reading: number,
  delta: number,
): CorrectNow {
  const elapsed = correctedTo(display, reading, delta);
  const floor = floorOf(display);
  const face = (seconds: number) =>
    minutesAndSeconds(faceSeconds(seconds, lengthOf(display), sport.direction));
  return {
    time: face(elapsed),
    atFloor: elapsed === floor,
    floorTime: face(floor),
    earlier: sport.direction === 'up' ? 'back' : 'on',
  };
}

/**
 * The last event's stamp. It is in the period in play: Correct is offered only once that period's clock has started, and
 * its Start is stamped.
 */
const floorOf = ({ clock }: PeriodDisplay): number => clock.asOf?.elapsed ?? 0;

const lengthOf = ({ cfg, phases, enginePhase }: PeriodDisplay): number | undefined =>
  periodLengths(cfg, phases)[enginePhase];
