import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { marksNow, periodBoard, periodMoreItems, strengthLine } from '@/domain/scoring/periodBoard';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { periodOpen } from '@/domain/scoring/periodSheet';
import { periodNow } from '@/domain/scoring/periodTime';
import {
  LEAGUE,
  MATCH,
  abandon,
  advance,
  at,
  clock,
  start,
  suspension,
  withCfg,
  type At,
  type Spec,
} from '../../../test/hockeyLedger';
import { A, H, PUSH_BACK, TO_SHOOTOUT, displayOf } from '../../../test/hockeyPadFixtures';

/**
 * The one reading marks, strength and More are judged at (S2-8 Task 6, ruling R17), over the real fold. Every expected
 * value is written out from the rulings.
 */

/** The home side's marks, the strength line and the End early rows, as the screen would draw them. */
function drawn(display: PeriodDisplay, reading: At | null) {
  const now = periodNow(display, reading);
  const { marks } = periodBoard(HOCKEY, display, null).columns[0];
  return {
    marks: marksNow(marks, now, display.phases).shown.map(({ mark, left }) => [mark.class, left]),
    strength: strengthLine(display, now),
    ends: periodMoreItems(HOCKEY, display, now)
      .map(({ id }) => id)
      .filter((id) => id.startsWith('end.')),
  };
}
const card = (suspensionClass: string, person: string, stamp?: At): Spec =>
  suspension({
    by: 'H',
    class: suspensionClass,
    person,
    ...(stamp === undefined ? {} : { at: stamp }),
  });

describe('the present moment', () => {
  it('in the shoot-out is its 0, whatever the reading', () => {
    const display = displayOf(TO_SHOOTOUT);
    expect(periodNow(display, null)).toEqual({ period: 'SHOOTOUT', elapsed: 0 });
    expect(periodNow(display, at('Q4', 900))).toEqual({ period: 'SHOOTOUT', elapsed: 0 });
  });

  it('is the reading while the clock runs, and while it is paused', () => {
    expect(periodNow(displayOf(PUSH_BACK), at('Q1', 30))).toEqual({ period: 'Q1', elapsed: 30 });
    const paused = displayOf([...PUSH_BACK, clock(false, at('Q1', 90))]);
    expect(periodNow(paused, at('Q1', 90))).toEqual({ period: 'Q1', elapsed: 90 });
    expect(periodNow(paused, null)).toBeNull();
  });

  it('is nothing for a reading of another period than the engine’s', () => {
    const second = [...PUSH_BACK, advance('Q2', at('Q1', 900)), clock(true, at('Q2', 0))];
    expect(periodNow(displayOf(second), at('Q1', 950))).toBeNull();
    expect(periodNow(displayOf(second), at('Q2', 5))).toEqual({ period: 'Q2', elapsed: 5 });
  });

  it('is nothing before the start, in a break, with a clock never started and once over', () => {
    expect(periodNow(displayOf([]), at('pre', 0))).toBeNull();
    const broken = displayOf([...PUSH_BACK, advance('Q2', at('Q1', 900))]);
    expect(periodNow(broken, at('Q2', 0))).toBeNull();
    expect(periodNow(displayOf([start()]), at('Q1', 0))).toBeNull();
    expect(periodNow(displayOf([...PUSH_BACK, abandon('weather')]), at('Q1', 9))).toBeNull();
    const league = displayOf(TO_SHOOTOUT, withCfg(MATCH, LEAGUE));
    expect(periodNow(league, at('Q4', 900))).toBeNull();
  });
});

describe('what is drawn at it', () => {
  it('a green in the shoot-out is over as it is given; a red stands and is counted', () => {
    const green = [...TO_SHOOTOUT, card('green', H(7), at('SHOOTOUT', 0))];
    expect(drawn(displayOf(green), null)).toEqual({ marks: [], strength: null, ends: [] });
    const both = displayOf([...green, card('red', H(9), at('SHOOTOUT', 0))]);
    expect(drawn(both, null)).toEqual({ marks: [['red', null]], strength: '10 v 11', ends: [] });
  });

  it('a card carried into the next quarter shows its class alone in the break, and is counted', () => {
    const carried = [
      ...PUSH_BACK,
      card('green', H(7), at('Q1', 850)),
      advance('Q2', at('Q1', 900)),
    ];
    expect(drawn(displayOf(carried), at('Q2', 0))).toEqual({
      marks: [['green', null]],
      strength: '10 v 11',
      ends: ['end.first.green.H-p7'],
    });
    const running = displayOf([...carried, clock(true, at('Q2', 0))]);
    expect(drawn(running, at('Q2', 69)).marks).toEqual([['green', 1]]);
    expect(drawn(running, at('Q2', 70))).toEqual({ marks: [], strength: null, ends: [] });
  });

  it('in a match that never starts its clock a card stands until it is ended', () => {
    expect(drawn(displayOf([start(), card('green', H(7))]), null)).toEqual({
      marks: [['green', null]],
      strength: '10 v 11',
      ends: ['end.first.green.H-p7'],
    });
  });

  it('a paused clock holds the time left', () => {
    const paused = displayOf([
      ...PUSH_BACK,
      card('green', H(7), at('Q1', 10)),
      clock(false, at('Q1', 90)),
    ]);
    expect(drawn(paused, at('Q1', 90))).toEqual({
      marks: [['green', 40]],
      strength: '10 v 11',
      ends: ['end.first.green.H-p7'],
    });
  });

  it('an End early row live in the shoot-out is live when pressed, with no reading to stamp', () => {
    const specs = [
      ...TO_SHOOTOUT,
      suspension({ by: 'A', class: 'green', person: A(5), at: at('SHOOTOUT', 0) }),
      suspension({ by: 'A', class: 'green' }),
    ];
    const display = displayOf(specs);
    const ends = periodMoreItems(HOCKEY, display, periodNow(display, null)).filter(({ id }) =>
      id.startsWith('end.'),
    );
    expect(ends.map(({ id, disabled }) => [id, disabled])).toEqual([
      ['end.second.green.', undefined],
    ]);
    expect(periodOpen(HOCKEY, 'end.second.green.', display, null)).toEqual({
      kind: 'tap',
      tap: { kind: 'suspensionEnd', side: 'second', class: 'green', person: null, stamp: null },
    });
  });
});
