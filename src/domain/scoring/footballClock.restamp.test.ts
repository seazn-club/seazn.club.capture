import { describe, expect, it } from 'vitest';
import { restamp } from '@/domain/scoring/footballClock';

/** What `restamp` keeps for football before it hands a tap to the shared `restampAt` (S2-8 plan Task 1). */
describe('restamp, football’s substitution branch', () => {
  const stoppage = { period: 'H1', elapsed: 600 };
  const floor = { period: 'H1', elapsed: 600 };
  const tap = { at: { period: 'H1', elapsed: 660 } };

  it('joins only a substitution to a stoppage, never another tap', () => {
    expect(restamp('football.sub', tap, floor, 'H1', stoppage)).toEqual({ at: stoppage });
    expect(restamp('football.goal', tap, floor, 'H1', stoppage)).toBe(tap);
  });

  it('leaves a substitution stamped in a period no football cfg has', () => {
    const odd = { at: { period: 'Z', elapsed: 5 } };
    expect(restamp('football.sub', odd, { period: 'Z', elapsed: 9 }, 'Z', null)).toBe(odd);
  });
});
