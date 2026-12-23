import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import {
  markSaid,
  markWord,
  marksNow,
  periodBoard,
  strengthLine,
  type PeriodMark,
} from '@/domain/scoring/periodBoard';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  LEAGUE,
  MATCH,
  at,
  attempt,
  goal,
  start,
  suspension,
  withCfg,
  type At,
  type Spec,
} from '../../../test/hockeyLedger';
import { A, BREAK, H, PUSH_BACK, TO_SHOOTOUT, displayOf } from '../../../test/hockeyPadFixtures';

/**
 * The board of the sports played in periods, on field hockey's facts (S2-8 design §6; plan Task 6). Every expected
 * value is written out from the design, the rulings or the dictionary, never computed by the board.
 */
const QUARTERS = ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'SHOOTOUT'];

const boardOf = (specs: readonly Spec[], bootstrap?: Bootstrap) =>
  periodBoard(HOCKEY, displayOf(specs, bootstrap), null);
/** A column's buttons as `id`, or `(id)` for one that takes no press. */
const buttons = ({ columns }: ReturnType<typeof periodBoard>) =>
  columns.map(({ actions }) => actions.map(({ id, enabled }) => (enabled ? id : `(${id})`)));

describe('the columns in play (design §6, ruling 289)', () => {
  it('each team has Goal, Card and Corner, its own', () => {
    expect(buttons(boardOf(PUSH_BACK))).toEqual([
      ['goal.first', 'suspension.first', 'corner.first'],
      ['goal.second', 'suspension.second', 'corner.second'],
    ]);
  });

  it('each button has its word, and a screen reader hears its team', () => {
    const one = [...PUSH_BACK, goal({ by: 'A', kind: 'fg' })];
    expect(boardOf(one).columns[1].actions).toEqual([
      {
        id: 'goal.second',
        label: { key: 'scoring.hockey.column.goal' },
        said: { key: 'scoring.hockey.column.goalSaid', vars: { team: 'Away HC', value: '1' } },
        primary: true,
        enabled: true,
      },
      {
        id: 'suspension.second',
        label: { key: 'scoring.hockey.column.suspension' },
        said: {
          key: 'scoring.hockey.column.suspensionSaid',
          vars: { team: 'Away HC', value: '1' },
        },
        primary: false,
        enabled: true,
      },
      {
        id: 'corner.second',
        label: { key: 'scoring.hockey.column.corner' },
        said: { key: 'scoring.hockey.column.cornerSaid', vars: { team: 'Away HC', value: '1' } },
        primary: false,
        enabled: true,
      },
    ]);
  });

  it('nothing is live before the start, under a card or once the match is decided', () => {
    const off = [
      ['(goal.first)', '(suspension.first)', '(corner.first)'],
      ['(goal.second)', '(suspension.second)', '(corner.second)'],
    ];
    expect(buttons(boardOf([]))).toEqual(off);
    const covered = periodBoard(HOCKEY, displayOf(PUSH_BACK), { kind: 'viewOnly' });
    expect(buttons(covered)).toEqual(off);
    expect(buttons(boardOf(TO_SHOOTOUT, withCfg(MATCH, LEAGUE)))).toEqual(off);
  });

  it('a break leaves the buttons live: a card given in it is served from the next start', () => {
    expect(buttons(boardOf(BREAK))[0]).toEqual(['goal.first', 'suspension.first', 'corner.first']);
  });

  it.each<[string, unknown]>([
    ['tracks no suspensions', { suspensions: null }],
    ['offers no class', { suspensions: { classes: {} } }],
  ])('a match that %s has no Card button', (_what, cfg) => {
    expect(buttons(boardOf(PUSH_BACK, withCfg(MATCH, cfg)))[0]).toEqual([
      'goal.first',
      'corner.first',
    ]);
  });

  it('a match that records no penalty corner has no Corner, nor has a sport with no third button', () => {
    const strokes = withCfg(MATCH, { setPieceKinds: ['stroke'] });
    expect(buttons(boardOf(PUSH_BACK, strokes))[0]).toEqual(['goal.first', 'suspension.first']);
    const two = periodBoard({ ...HOCKEY, corner: null }, displayOf(PUSH_BACK), null);
    expect(buttons(two)[0]).toEqual(['goal.first', 'suspension.first']);
  });
});

describe('the columns in the shoot-out (design §6.5)', () => {
  it('either team may go first; then only the one the engine says is next', () => {
    expect(buttons(boardOf(TO_SHOOTOUT))).toEqual([
      ['scored.first', 'missed.first'],
      ['scored.second', 'missed.second'],
    ]);
    const one = [...TO_SHOOTOUT, attempt({ by: 'H', scored: true })];
    expect(buttons(boardOf(one))).toEqual([
      ['(scored.first)', '(missed.first)'],
      ['scored.second', 'missed.second'],
    ]);
  });

  it('Scored carries the score and says it, Missed says its team', () => {
    const one = [...TO_SHOOTOUT, attempt({ by: 'H', scored: true })];
    expect(boardOf(one).columns[0].actions).toEqual([
      {
        id: 'scored.first',
        label: { key: 'scoring.hockey.column.scored' },
        said: {
          key: 'scoring.hockey.column.scoredSaid',
          vars: { team: 'Home HC', value: '0 (1)' },
        },
        primary: true,
        enabled: false,
      },
      {
        id: 'missed.first',
        label: { key: 'scoring.hockey.column.missed' },
        said: {
          key: 'scoring.hockey.column.missedSaid',
          vars: { team: 'Home HC', value: '0 (1)' },
        },
        primary: false,
        enabled: false,
      },
    ]);
  });

  it('a retake is in no team’s row, and its team goes again', () => {
    const board = boardOf([
      ...TO_SHOOTOUT,
      attempt({ by: 'H', scored: true }),
      attempt({ by: 'A', scored: false, void: true }),
    ]);
    expect(board.kicks).toEqual([[true], []]);
    expect(buttons(board)[1]).toEqual(['scored.second', 'missed.second']);
    const after = [
      ...TO_SHOOTOUT,
      attempt({ by: 'H', scored: true }),
      attempt({ by: 'A', scored: false }),
    ];
    expect(boardOf(after).kicks).toEqual([[true], [false]]);
  });

  it('there are no rows outside a shoot-out, and once it is over nothing is live and the rows stay', () => {
    expect(boardOf(PUSH_BACK).kicks).toBeNull();
    const won = [0, 1, 2].flatMap(() => [
      attempt({ by: 'H', scored: true }),
      attempt({ by: 'A', scored: false }),
    ]);
    const board = boardOf([...TO_SHOOTOUT, ...won]);
    expect(buttons(board)).toEqual([
      ['(scored.first)', '(missed.first)'],
      ['(scored.second)', '(missed.second)'],
    ]);
    expect(board.kicks).toEqual([
      [true, true, true],
      [false, false, false],
    ]);
  });
});

describe('the suspension marks (design §6.2)', () => {
  const given = (suspensionClass: string, person?: string, stamp?: At): Spec =>
    suspension({
      by: 'H',
      class: suspensionClass,
      ...(person === undefined ? {} : { person }),
      ...(stamp === undefined ? {} : { at: stamp }),
    });

  it('a card is drawn in its colour, with the shirt number; nobody named, no label', () => {
    const board = boardOf([
      ...PUSH_BACK,
      given('green', H(7), at('Q1', 100)),
      given('yellow', undefined, at('Q1', 110)),
      given('red', H(9), at('Q1', 120)),
    ]);
    expect(board.columns[0].marks).toEqual([
      { mark: 'advisory', class: 'green', label: '#7', numbered: true, expiresAt: at('Q1', 220) },
      { mark: 'caution', class: 'yellow', label: '', numbered: false, expiresAt: at('Q1', 410) },
      { mark: 'dismissal', class: 'red', label: '#9', numbered: true, expiresAt: null },
    ]);
    expect(board.columns[1].marks).toEqual([]);
  });

  it('a player with no number is named, and a class with no colour is a word', () => {
    const own = withCfg(MATCH, {
      suspensions: { classes: { blue: { minutes: 10, teamShort: true } } },
    });
    const display = displayOf([...PUSH_BACK, given('blue', H(7), at('Q1', 0))], own);
    const [running] = display.sides.first.suspensions;
    const unnumbered = { ...running!, person: { ...running!.person!, number: null } };
    const sides = {
      ...display.sides,
      first: { ...display.sides.first, suspensions: [unnumbered] },
    };
    expect(periodBoard(HOCKEY, { ...display, sides }, null).columns[0].marks).toEqual([
      {
        mark: 'word',
        class: 'blue',
        label: 'Home Player 7',
        numbered: false,
        expiresAt: at('Q1', 600),
      },
    ]);
  });

  it('no mark stands once the match is decided', () => {
    const over = [start(), given('red', H(9)), ...TO_SHOOTOUT.slice(1)];
    expect(boardOf(over, withCfg(MATCH, LEAGUE)).columns[0].marks).toEqual([]);
    expect(boardOf(over).columns[0].marks).toHaveLength(1);
  });

  const mark = (label: string, expiresAt: At | null): PeriodMark => ({
    mark: 'advisory',
    class: 'green',
    label,
    numbered: false,
    expiresAt,
  });
  const shownOf = (marks: readonly PeriodMark[], now: At | null) => {
    const { shown, more } = marksNow(marks, now, QUARTERS);
    return [...shown.map(({ mark: { label }, left }) => [label, left]), more];
  };

  it('the soonest to end is first, two are shown and the rest counted', () => {
    const marks = [
      mark('red', null),
      mark('next', at('Q2', 10)),
      mark('late', at('Q1', 400)),
      mark('soon', at('Q1', 200)),
    ];
    expect(shownOf(marks, at('Q1', 100))).toEqual([['soon', 100], ['late', 300], 2]);
    expect(shownOf(marks, at('Q1', 250))).toEqual([['late', 150], ['next', null], 1]);
    // In the next quarter the carried one counts again, and one with no time comes after it.
    expect(shownOf(marks, at('Q2', 4))).toEqual([['next', 6], ['red', null], 0]);
  });

  it('one at exactly 0 is gone, one a second short of it is not', () => {
    const marks = [mark('#7', at('Q1', 220))];
    expect(shownOf(marks, at('Q1', 219))).toEqual([['#7', 1], 0]);
    expect(shownOf(marks, at('Q1', 220))).toEqual([0]);
  });

  it('two that end together, and two with no time, keep the order they were given in', () => {
    const together = [mark('a', at('Q1', 200)), mark('b', at('Q1', 200))];
    expect(shownOf(together, at('Q1', 0))).toEqual([['a', 200], ['b', 200], 0]);
    expect(shownOf([mark('c', null), mark('d', null)], at('Q1', 0))).toEqual([
      ['c', null],
      ['d', null],
      0,
    ]);
  });

  it('with no reading nothing is gone and no time is shown', () => {
    expect(shownOf([mark('a', at('Q1', 200))], null)).toEqual([['a', null], 0]);
  });

  it('one that runs out in a period this match does not have comes after the timed ones', () => {
    const marks = [mark('odd', at('P9', 1)), mark('a', at('Q1', 200))];
    expect(shownOf(marks, at('Q1', 0))).toEqual([['a', 200], ['odd', null], 0]);
  });

  it('a class’s short word is the sport’s: the minutes the config gives it, a word, else its name', () => {
    const sport = { ...HOCKEY, shortWordOf: ICE_HOCKEY.shortWordOf };
    const { cfg } = displayOf(
      PUSH_BACK,
      withCfg(MATCH, {
        suspensions: {
          classes: {
            minor: { minutes: 3, teamShort: true },
            bench_minor: { minutes: 2, teamShort: true },
            double_minor: { minutes: 4, teamShort: true },
            major: { minutes: 5, teamShort: true },
            misconduct: { minutes: 10, teamShort: false },
            game_misconduct: { minutes: null, teamShort: false, permanent: true },
            match: { minutes: 5, teamShort: true },
            blue: { minutes: 10, teamShort: true },
          },
        },
      }),
    );
    const lengths = ['minor', 'bench_minor', 'double_minor', 'major'];
    expect(lengths.map((word) => markWord(sport, cfg, word))).toEqual(
      [3, 2, 4, 5].map((minutes) => ({ key: 'scoring.hockey.mark.minutes', vars: { minutes } })),
    );
    const words = ['misconduct', 'game_misconduct', 'match', 'green', 'blue'];
    expect(words.map((word) => markWord(sport, cfg, word))).toEqual([
      { key: 'scoring.hockey.mark.misconduct' },
      { key: 'scoring.hockey.mark.game_misconduct' },
      { key: 'scoring.hockey.mark.match' },
      { key: 'scoring.hockey.class.green' },
      'blue',
    ]);
    // Field hockey's facts shorten none, and a class the config gives no minutes has no length to say.
    expect(markWord(HOCKEY, cfg, 'minor')).toEqual({ key: 'scoring.hockey.class.minor' });
    const open = {
      ...cfg,
      suspensions: { classes: { minor: { minutes: null, teamShort: true } } },
    };
    expect(markWord(sport, open, 'minor')).toEqual({ key: 'scoring.hockey.class.minor' });
  });

  it('a screen reader hears the class, the player and the time left', () => {
    const green = { key: 'scoring.hockey.class.green' };
    expect(markSaid(HOCKEY, mark('#7', null), 190)).toEqual({
      key: 'scoring.hockey.mark.saidLeft',
      vars: { class: green, who: ' #7', time: '3:10' },
    });
    expect(markSaid(HOCKEY, mark('', null), null)).toEqual({
      key: 'scoring.hockey.mark.said',
      vars: { class: green, who: '' },
    });
  });
});

describe('the strength line (design §6.1, plan P4)', () => {
  const SHORT = [
    ...PUSH_BACK,
    suspension({ by: 'A', class: 'green', person: A(5), at: at('Q1', 100) }),
  ];

  it('reads home first while a card runs, and goes at its end with no event', () => {
    const display = displayOf(SHORT);
    expect(strengthLine(display, at('Q1', 219))).toBe('11 v 10');
    expect(strengthLine(display, at('Q1', 220))).toBeNull();
  });

  it('is nothing while the teams are even, and once the match is decided', () => {
    expect(strengthLine(displayOf(PUSH_BACK), at('Q1', 10))).toBeNull();
    const over = [
      start(),
      suspension({ by: 'A', class: 'red', person: A(5) }),
      ...TO_SHOOTOUT.slice(1),
    ];
    expect(strengthLine(displayOf(over), null)).toBe('11 v 10');
    expect(strengthLine(displayOf(over, withCfg(MATCH, LEAGUE)), null)).toBeNull();
  });
});
