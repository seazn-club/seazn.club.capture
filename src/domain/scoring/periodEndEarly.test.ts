import type { GameTime } from '@seazn/engine/core';
import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { periodOpen } from '@/domain/scoring/periodSheet';
import { endOptions, endRows } from '@/domain/scoring/periodSuspensionSheet';
import {
  MATCH,
  advance,
  at,
  clock,
  start,
  suspension,
  suspensionEnd,
  withCfg,
  type Spec,
} from '../../../test/hockeyLedger';
import { A, H, PUSH_BACK, displayOf, made } from '../../../test/hockeyPadFixtures';

/**
 * End suspension early (S2-8 design §6.3; plan Task 5, rulings R15 and R16). Every row is written out; what an end ends is
 * the real engine's word, through the real fold.
 */
const STAMP = at('Q1', 500);
const STAY = { kind: 'stay' };

describe('End suspension early (design §6.3)', () => {
  const card = (suspensionClass: string, person?: string, elapsed = 450): Spec =>
    suspension({
      by: 'H',
      class: suspensionClass,
      at: at('Q1', elapsed),
      ...(person === undefined ? {} : { person }),
    });
  const carded = (...cards: readonly Spec[]) => [...PUSH_BACK, ...cards];
  const running = (specs: readonly Spec[]) =>
    displayOf(specs).sides.first.suspensions.map((one) => [
      one.class,
      one.person?.personId ?? null,
    ]);
  const rowsOf = ({ sides, phases }: PeriodDisplay, now: GameTime | null) =>
    endRows(sides.first, now, phases);
  const rows = (specs: readonly Spec[], now: GameTime | null = STAMP) =>
    rowsOf(displayOf(specs), now).map(({ suspension: one, blockedBy }) => [
      one.class,
      one.person?.personId ?? null,
      blockedBy === null ? null : (blockedBy.person?.personId ?? blockedBy.class),
    ]);
  /** The ledger once row `id` is pressed at `now`, or what else the press did. */
  const pressing = (specs: readonly Spec[], id: string, now: GameTime = STAMP) => {
    const move = periodOpen(HOCKEY, id, displayOf(specs), now);
    if (move.kind !== 'tap') return move.kind;
    const event = made(move.tap, displayOf(specs));
    return event === null ? 'no event' : [...specs, event];
  };
  /** What still runs after row `id` is pressed and the engine has taken its event. */
  const afterEnding = (specs: readonly Spec[], id: string, now: GameTime = STAMP) => {
    const after = pressing(specs, id, now);
    return typeof after === 'string' ? after : running(after);
  };

  it('green #7 then a nameless green: the nameless one waits for #7’s, and #7’s ends his own', () => {
    const specs = carded(card('green', H(7)), card('green'));
    expect(rows(specs)).toEqual([
      ['green', 'H-p7', null],
      ['green', null, 'H-p7'],
    ]);
    expect(endOptions(HOCKEY, displayOf(specs), 'first', STAMP)).toEqual([
      {
        id: 'end.first.green.H-p7',
        label: {
          key: 'scoring.hockey.sheet.endEarly',
          vars: { class: { key: 'scoring.hockey.class.green' }, who: '#7 Home Player 7' },
        },
        tone: 'standard',
      },
      {
        id: 'end.first.green.',
        label: {
          key: 'scoring.hockey.sheet.endEarly',
          vars: { class: { key: 'scoring.hockey.class.green' }, who: 'Home HC' },
        },
        tone: 'standard',
        disabled: true,
        note: { key: 'scoring.hockey.sheet.endFirst', vars: { who: '#7' } },
      },
    ]);
    expect(afterEnding(specs, 'end.first.green.')).toBe('stay');
    expect(afterEnding(specs, 'end.first.green.H-p7')).toEqual([['green', null]]);
  });

  it('the other way round neither waits: each row ends the one it names', () => {
    const specs = carded(card('green'), card('green', H(7)));
    expect(rows(specs)).toEqual([
      ['green', null, null],
      ['green', 'H-p7', null],
    ]);
    expect(afterEnding(specs, 'end.first.green.')).toEqual([['green', 'H-p7']]);
    expect(afterEnding(specs, 'end.first.green.H-p7')).toEqual([['green', null]]);
  });

  it('identical ones are one row, and ending it leaves the other', () => {
    expect(rows(carded(card('green'), card('green')))).toEqual([['green', null, null]]);
    const twice = carded(card('green', H(7)), card('green', H(7)));
    expect(rows(twice)).toEqual([['green', 'H-p7', null]]);
    expect(afterEnding(twice, 'end.first.green.H-p7')).toEqual([['green', 'H-p7']]);
  });

  it('another class, another player or the other team is a row of its own, and blocks nothing', () => {
    const specs = carded(
      card('green', H(7)),
      card('yellow'),
      card('green', H(8)),
      suspension({ by: 'A', class: 'yellow', person: A(5), at: at('Q1', 300) }),
    );
    expect(rows(specs)).toEqual([
      ['green', 'H-p7', null],
      ['yellow', null, null],
      ['green', 'H-p8', null],
    ]);
    expect(afterEnding(specs, 'end.first.yellow.')).toEqual([
      ['green', 'H-p7'],
      ['green', 'H-p8'],
    ]);
    expect(afterEnding(specs, 'end.first.green.H-p8')).toEqual([
      ['green', 'H-p7'],
      ['yellow', null],
    ]);
  });

  it('one player’s two classes are two rows, and each ends its own', () => {
    const specs = carded(card('green', H(7)), card('yellow', H(7)));
    expect(rows(specs)).toEqual([
      ['green', 'H-p7', null],
      ['yellow', 'H-p7', null],
    ]);
    expect(afterEnding(specs, 'end.first.green.H-p7')).toEqual([['yellow', 'H-p7']]);
    expect(afterEnding(specs, 'end.first.yellow.H-p7')).toEqual([['green', 'H-p7']]);
  });

  it('a permanent one is no row and blocks none', () => {
    const specs = carded(card('red', H(7)), card('green'));
    expect(rows(specs)).toEqual([['green', null, null]]);
    expect(afterEnding(specs, 'end.first.green.')).toEqual([['red', 'H-p7']]);
    expect(afterEnding(specs, 'end.first.red.H-p7')).toBe('stay');
  });

  it('records at once, at the reading when it was pressed, for its own side', () => {
    const specs = carded(suspension({ by: 'A', class: 'yellow', person: A(5), at: at('Q1', 300) }));
    expect(periodOpen(HOCKEY, 'end.second.yellow.A-p5', displayOf(specs), STAMP)).toEqual({
      kind: 'tap',
      tap: {
        kind: 'suspensionEnd',
        side: 'second',
        class: 'yellow',
        person: 'A-p5',
        stamp: STAMP,
      },
    });
    expect(periodOpen(HOCKEY, 'end.first.yellow.A-p5', displayOf(specs), STAMP)).toEqual(STAY);
  });

  describe('one whose time is up, which the engine lets go only at its next stamped event (ruling R15)', () => {
    const NOW = at('Q1', 230);
    const AGAIN = { key: 'scoring.hockey.sheet.endAgain' };
    const drawn = (specs: readonly Spec[], now: GameTime | null = NOW) =>
      endOptions(HOCKEY, displayOf(specs), 'first', now).map(({ id, disabled, note }) => [
        id,
        disabled === true,
        note ?? null,
      ]);
    /** The expiries still held after each press of `id` in turn. */
    const heldAfter = (specs: readonly Spec[], id: string) => {
      const after = pressing(specs, id, NOW);
      if (typeof after === 'string') throw new Error(after);
      const held = displayOf(after).sides.first.suspensions.map(({ expiresAt }) => expiresAt);
      return { after, held };
    };

    it('two nameless greens, the first run out: one row that says to end it again, and again ends the other', () => {
      const specs = carded(card('green', undefined, 100), card('green', undefined, 200));
      expect(drawn(specs)).toEqual([['end.first.green.', false, AGAIN]]);
      const once = heldAfter(specs, 'end.first.green.');
      // The one still running is the card of 200 s.
      expect(once.held).toEqual([at('Q1', 320)]);
      expect(drawn(once.after)).toEqual([['end.first.green.', false, null]]);
      expect(heldAfter(once.after, 'end.first.green.').held).toEqual([]);
    });

    it('#7’s green run out ahead of a nameless one: the nameless row is not greyed, and again ends it', () => {
      const specs = carded(card('green', H(7), 100), card('green', undefined, 200));
      expect(drawn(specs)).toEqual([['end.first.green.', false, AGAIN]]);
      const once = heldAfter(specs, 'end.first.green.');
      expect(once.held).toEqual([at('Q1', 320)]);
      expect(heldAfter(once.after, 'end.first.green.').held).toEqual([]);
    });

    it('a run-out card alone is no row, and a press on the row it had records nothing', () => {
      const specs = carded(card('green', H(7), 100));
      expect(drawn(specs, at('Q1', 219))).toEqual([['end.first.green.H-p7', false, null]]);
      expect(drawn(specs, at('Q1', 220))).toEqual([]);
      expect(afterEnding(specs, 'end.first.green.H-p7', NOW)).toBe('stay');
    });

    it('one carried into the next quarter is offered until what was left of it is played', () => {
      // Green at 850 s of a 900 s quarter: 50 s served, 70 s left for Q2.
      const carried = [
        ...PUSH_BACK,
        card('green', H(7), 850),
        advance('Q2', at('Q1', 900)),
        clock(true, at('Q2', 0)),
      ];
      expect(drawn(carried, at('Q2', 69))).toEqual([['end.first.green.H-p7', false, null]]);
      expect(drawn(carried, at('Q2', 70))).toEqual([]);
    });

    it('a run-out one in front and a running #7 too: greyed for #7, who comes first of the two', () => {
      const specs = carded(
        card('green', undefined, 100),
        card('green', H(7), 200),
        card('green', undefined, 210),
      );
      expect(drawn(specs)).toEqual([
        ['end.first.green.H-p7', false, null],
        ['end.first.green.', true, { key: 'scoring.hockey.sheet.endFirst', vars: { who: '#7' } }],
      ]);
    });

    it('with no reading nothing has run out', () => {
      const specs = carded(card('green', H(7), 100));
      expect(drawn(specs, null)).toEqual([['end.first.green.H-p7', false, null]]);
      expect(periodOpen(HOCKEY, 'end.first.green.H-p7', displayOf(specs), null).kind).toBe('tap');
    });
  });

  describe('a row is the suspension it named (ruling R16)', () => {
    it('two quick presses on #7’s row end #7’s alone', () => {
      const specs = carded(card('green', H(7)), card('green', H(8)));
      const once = pressing(specs, 'end.first.green.H-p7');
      if (typeof once === 'string') throw new Error(once);
      expect(running(once)).toEqual([['green', 'H-p8']]);
      expect(pressing(once, 'end.first.green.H-p7')).toBe('stay');
    });

    it('a list that changes under the finger does not move the row to another player', () => {
      const drawnOver = carded(card('green', H(7)), card('green', H(8)));
      const ids = endOptions(HOCKEY, displayOf(drawnOver), 'first', STAMP).map(({ id }) => id);
      expect(ids).toEqual(['end.first.green.H-p7', 'end.first.green.H-p8']);
      // Another phone ends #7's before the press on #8's lands.
      const changed = [
        ...drawnOver,
        suspensionEnd({ by: 'H', class: 'green', person: H(7), at: STAMP }),
      ];
      expect(afterEnding(changed, ids[1]!)).toEqual([]);
    });

    it('a class key with a dot in it is a row like any other', () => {
      const dotted = withCfg(MATCH, {
        suspensions: { classes: { 'sin.bin': { minutes: 10, teamShort: true } } },
      });
      const display = displayOf(carded(card('sin.bin', H(7))), dotted);
      const [only] = endOptions(HOCKEY, display, 'first', STAMP);
      expect(only?.id).toBe('end.first.sin.bin.H-p7');
      expect(periodOpen(HOCKEY, only!.id, display, STAMP)).toMatchObject({
        kind: 'tap',
        tap: { class: 'sin.bin', person: 'H-p7' },
      });
    });
  });

  it('nothing runs: no rows', () => {
    expect(endOptions(HOCKEY, displayOf([start()]), 'first', STAMP)).toEqual([]);
  });

  it('a blocking one is named by its number, or its name with none; one with no player blocks nothing', () => {
    const named = (person: { number: number | null } | null) => {
      const display = displayOf(carded(card('green', H(7)), card('green')));
      const [first, second] = display.sides.first.suspensions;
      const player = first!.person!;
      const blocker = { ...first!, person: person === null ? null : { ...player, ...person } };
      const team = { ...display.sides.first, suspensions: [blocker, second!] };
      return endOptions(
        HOCKEY,
        { ...display, sides: { ...display.sides, first: team } },
        'first',
        STAMP,
      );
    };
    expect(named({ number: null })[1]?.note).toEqual({
      key: 'scoring.hockey.sheet.endFirst',
      vars: { who: 'Home Player 7' },
    });
    // With no player the two are identical: one row, and nothing to wait for.
    expect(named(null)).toHaveLength(1);
  });
});
