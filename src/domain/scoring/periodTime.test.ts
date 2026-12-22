import { describe, expect, it } from 'vitest';
import {
  elapsedFromFace,
  faceSeconds,
  periodLengths,
  stepOnFace,
  timeLeft,
} from '@/domain/scoring/periodTime';
import type { PeriodCfg } from '@/domain/scoring/periodTypes';

/**
 * The time left of a suspension, the clock's face and each period's length (S2-8 design §6.1, §6.2, §8 item 3). Every
 * expected value is arithmetic on the rules' own numbers, written out. `hockeyEngine.contract.test.ts` holds
 * `periodLengths` to the engine's private table.
 */
const QUARTERS = ['pre', 'Q1', 'Q2', 'Q3', 'Q4'] as const;

const cfgOf = (more: Partial<PeriodCfg> = {}): PeriodCfg => ({
  periods: { count: 4, minutes: 15 },
  overtime: null,
  shootout: null,
  suspensions: null,
  strength: { base: 11, min: 7 },
  goalKinds: [],
  setPieceKinds: [],
  assists: false,
  ...more,
});

describe('timeLeft', () => {
  const expiry = { period: 'Q2', elapsed: 240 };

  it.each([
    ['running in its own period', { period: 'Q2', elapsed: 50 }, 190],
    ['one second to go', { period: 'Q2', elapsed: 239 }, 1],
    ['exactly reached', { period: 'Q2', elapsed: 240 }, 0],
    ['passed', { period: 'Q2', elapsed: 300 }, 0],
    ['carried into a period not begun', { period: 'Q1', elapsed: 890 }, null],
    ['a period after it', { period: 'Q3', elapsed: 0 }, 0],
  ])('%s', (_what, now, left) => {
    expect(timeLeft(expiry, now, QUARTERS)).toBe(left);
  });

  it('is null with no expiry', () => {
    expect(timeLeft(null, { period: 'Q2', elapsed: 50 }, QUARTERS)).toBeNull();
  });

  // The engine never releases a suspension it cannot order (its config changed after the card), so none reads as over.
  it('is null when either period is not in the order', () => {
    expect(timeLeft({ period: 'H1', elapsed: 60 }, { period: 'Q2', elapsed: 90 }, QUARTERS)).toBe(
      null,
    );
    expect(timeLeft(expiry, { period: 'done', elapsed: 0 }, QUARTERS)).toBeNull();
    expect(
      timeLeft({ period: 'H1', elapsed: 60 }, { period: 'H1', elapsed: 90 }, QUARTERS),
    ).toBeNull();
  });
});

describe('the clock’s face (ruling 287)', () => {
  it.each([
    [0, 1200],
    [1195, 5],
    [1200, 0],
    [1300, 0],
  ])('counting down a 20-minute period, %i s elapsed reads %i', (elapsed, face) => {
    expect(faceSeconds(elapsed, 1200, 'down')).toBe(face);
  });

  it('a time left entered on a face counting down is stamped as time elapsed', () => {
    expect(elapsedFromFace(500, 1200, 'down')).toBe(700);
    expect(elapsedFromFace(1200, 1200, 'down')).toBe(0);
    // More time left than the period has: no stamp is below its start.
    expect(elapsedFromFace(1300, 1200, 'down')).toBe(0);
  });

  it('counting up, the face is the time elapsed both ways, past the length too', () => {
    expect(faceSeconds(1300, 1200, 'up')).toBe(1300);
    expect(elapsedFromFace(500, 1200, 'up')).toBe(500);
  });

  it('with no length to count from, the face is the time elapsed', () => {
    expect(faceSeconds(75, undefined, 'down')).toBe(75);
    expect(elapsedFromFace(75, undefined, 'down')).toBe(75);
  });
});

describe('a step on the face (Correct)', () => {
  it('counting up, it is a step in the time played, never under the start', () => {
    expect(stepOnFace(100, 10, 900, 'up')).toBe(110);
    expect(stepOnFace(100, -60, 900, 'up')).toBe(40);
    expect(stepOnFace(30, -60, 900, 'up')).toBe(0);
    expect(stepOnFace(950, 60, 900, 'up')).toBe(1010);
  });

  it('counting down, more time left is less time played', () => {
    // 10:00 left of 20:00.
    expect(stepOnFace(600, 60, 1200, 'down')).toBe(540);
    expect(stepOnFace(600, -10, 1200, 'down')).toBe(610);
    // 0:30 left, a minute off it: the face stops at 0:00.
    expect(stepOnFace(1170, -60, 1200, 'down')).toBe(1200);
    // More than the period has.
    expect(stepOnFace(20, 60, 1200, 'down')).toBe(0);
  });

  it('counting down past 0:00, a step up is counted from the 0:00 on screen, and one down moves nothing', () => {
    expect(stepOnFace(1260, 10, 1200, 'down')).toBe(1190);
    expect(stepOnFace(1260, -10, 1200, 'down')).toBe(1260);
  });

  it('with no length to count from, it steps the time played', () => {
    expect(stepOnFace(75, 10, undefined, 'down')).toBe(85);
  });
});

describe('periodLengths', () => {
  it('four quarters of 15 minutes are 900 s each, and no other phase has a length', () => {
    expect(periodLengths(cfgOf({ shootout: { attempts: 5 } }), [...QUARTERS, 'SHOOTOUT'])).toEqual({
      Q1: 900,
      Q2: 900,
      Q3: 900,
      Q4: 900,
    });
  });

  it('ignores `periodSeconds` that gives every period the same length, as the engine does', () => {
    const periodSeconds = { Q1: 600, Q2: 600, Q3: 600, Q4: 600 };
    expect(periodLengths(cfgOf({ periodSeconds }), QUARTERS)).toEqual({
      Q1: 900,
      Q2: 900,
      Q3: 900,
      Q4: 900,
    });
  });

  it('uses one odd `periodSeconds` value, and the minutes for the rest', () => {
    expect(periodLengths(cfgOf({ periodSeconds: { Q2: 600 } }), QUARTERS)).toEqual({
      Q1: 900,
      Q2: 600,
      Q3: 900,
      Q4: 900,
    });
  });

  it('overtime has its own length, judged apart from the periods’', () => {
    const overtime = { kind: 'periods', count: 2, minutes: 5 } as const;
    const order = [...QUARTERS, 'OT1', 'OT2'];
    expect(periodLengths(cfgOf({ overtime }), order)).toEqual({
      Q1: 900,
      Q2: 900,
      Q3: 900,
      Q4: 900,
      OT1: 300,
      OT2: 300,
    });
    // The same length for both overtimes is ignored, one odd one is used.
    const same = { OT1: 420, OT2: 420 };
    expect(periodLengths(cfgOf({ overtime, periodSeconds: same }), order).OT1).toBe(300);
    expect(periodLengths(cfgOf({ overtime, periodSeconds: { OT2: 420 } }), order)).toMatchObject({
      Q4: 900,
      OT1: 300,
      OT2: 420,
    });
    // One overtime is a group of one, so its own value says nothing the minutes do not.
    const one = { kind: 'sudden_death', minutes: 5 } as const;
    const lengths = periodLengths(cfgOf({ overtime: one, periodSeconds: { OT: 420 } }), [
      ...QUARTERS,
      'OT',
    ]);
    expect(lengths.OT).toBe(300);
  });

  it('a phase past the periods has no length in a match with no overtime, never 0', () => {
    const lengths = periodLengths(cfgOf(), [...QUARTERS, 'OT']);
    expect(lengths).toEqual({ Q1: 900, Q2: 900, Q3: 900, Q4: 900 });
  });
});
