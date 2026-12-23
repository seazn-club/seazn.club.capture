import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodRestamp } from '@/domain/scoring/periodRestamp';

/**
 * A waiting tap's stamp against the match it will meet (S2-8 plan ruling P1). The fold and the send share this one
 * function, so what the pad draws is what the server gets. Every expected stamp is written out.
 */
const ORDER = ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'SHOOTOUT'];
const stamped = (period: string, elapsed: number) => ({
  by: 'ent-home',
  class: 'green',
  at: { period, elapsed },
});
const START = 'hockey.suspension.start';

describe('a suspension whose period the match has left', () => {
  it('is stamped at the newest stamp of the present period', () => {
    expect(
      periodRestamp(HOCKEY, START, stamped('Q1', 880), { period: 'Q2', elapsed: 45 }, 'Q2', ORDER),
    ).toEqual(stamped('Q2', 45));
  });

  it('is stamped at 0:00 of it with no stamp there yet', () => {
    const payload = stamped('Q1', 880);
    expect(periodRestamp(HOCKEY, START, payload, null, 'Q2', ORDER)).toEqual(stamped('Q2', 0));
    const before = { period: 'Q1', elapsed: 900 };
    expect(periodRestamp(HOCKEY, START, payload, before, 'Q2', ORDER)).toEqual(stamped('Q2', 0));
  });

  it('is stamped at 0 of the shoot-out, and one tapped before the start at 0 of the first period', () => {
    expect(periodRestamp(HOCKEY, START, stamped('Q4', 880), null, 'SHOOTOUT', ORDER)).toEqual(
      stamped('SHOOTOUT', 0),
    );
    expect(periodRestamp(HOCKEY, START, stamped('pre', 0), null, 'Q1', ORDER)).toEqual(
      stamped('Q1', 0),
    );
  });
});

describe('every other stamp', () => {
  it('a suspension below the newest stamp of its own period is raised to it, one above kept', () => {
    const floor = { period: 'Q1', elapsed: 300 };
    expect(periodRestamp(HOCKEY, START, stamped('Q1', 200), floor, 'Q1', ORDER)).toEqual(
      stamped('Q1', 300),
    );
    expect(periodRestamp(HOCKEY, START, stamped('Q1', 400), floor, 'Q1', ORDER)).toEqual(
      stamped('Q1', 400),
    );
  });

  it('a suspension with no time stays without one: the scorer is not using the clock', () => {
    const payload = { by: 'ent-home', class: 'green' };
    const floor = { period: 'Q2', elapsed: 45 };
    expect(periodRestamp(HOCKEY, START, payload, floor, 'Q2', ORDER)).toEqual(payload);
  });

  it('a goal or a suspension’s end from a period now left loses its time', () => {
    const bare = { by: 'ent-home', class: 'green' };
    for (const type of ['hockey.goal', 'hockey.suspension.end']) {
      expect(periodRestamp(HOCKEY, type, stamped('Q1', 880), null, 'Q2', ORDER)).toEqual(bare);
    }
  });

  it('another sport’s suspension is no suspension of this one', () => {
    expect(
      periodRestamp(HOCKEY, 'icehockey.suspension.start', stamped('Q1', 880), null, 'Q2', ORDER),
    ).toEqual({ by: 'ent-home', class: 'green' });
  });

  it('a period the match does not have is left as it is', () => {
    expect(periodRestamp(HOCKEY, START, stamped('H1', 880), null, 'Q2', ORDER)).toEqual(
      stamped('H1', 880),
    );
  });
});
