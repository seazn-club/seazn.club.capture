import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layout } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { declaredStyle } from '../../../test/declaredStyle';
import { at, clock, goal, penalty, start } from '../../../test/iceHockeyLedger';
import { AWAY, HOME, LIVE, P1, periodButton, seedOf } from '../../../test/iceHockeyPadScreen';
import { linesAllowed } from '../../../test/linesAllowed';
import {
  away,
  buttonNames,
  clockBar,
  column,
  home,
  later,
  marks,
  open,
  pass,
  press,
  say,
  sent,
  strength,
  type Side,
} from '../../../test/periodPadScreen';
import { flush } from '../../../test/routedApp';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// S2-8 plan Task 10: the ice hockey pad (design §6), on the fake server with the real runner, queue, sender and fold under
// it. Only what differs from field hockey is here: the two share `PeriodPadScreen`, whose ticks, marks' order, hold and
// states are `HockeyPadScreen`'s two test files'. Every expectation is the dictionary's or written out by hand.

const CLASSES = [
  'minor',
  'bench_minor',
  'double_minor',
  'major',
  'misconduct',
  'game_misconduct',
  'match',
] as const;

const lastTap = () => screen.getByTestId('last-tap-sentence').textContent;
const value = (side: Side) => within(column(side)).getByTestId('column-value').textContent;

describe.each(['en', 'es', 'fr', 'nl'] as const)('the board in %s', (lang) => {
  it('heads each column with its team, the score in the Goal square, then Penalty, and no third button', async () => {
    await open(LIVE, lang);
    for (const [side, team] of [
      ['first', HOME],
      ['second', AWAY],
    ] as const) {
      expect(within(column(side)).getByText(team)).toBeTruthy();
      expect(buttonNames(side)).toEqual([
        say('scoring.iceHockey.column.goalSaid', { team, value: '0' }),
        say('scoring.iceHockey.column.suspensionSaid', { team }),
      ]);
      for (const word of ['goal', 'suspension'] as const)
        expect(
          within(column(side)).getByText(say(`scoring.iceHockey.column.${word}`)),
        ).toBeTruthy();
    }
    expect(within(clockBar()).getByText(say('scoring.iceHockey.period.P1'))).toBeTruthy();
    expect(periodButton(say('scoring.iceHockey.end.P1'))).toBeTruthy();
  });

  it('a running minor: “5 v 4” under the clock, “2 min”, the number and the time left; both go at its end, with nothing sent', async () => {
    const seed = seedOf([
      start(),
      clock(true, P1(0)),
      penalty('A', 'minor', { person: away(5), at: P1(0) }),
    ]);
    const app = await open(seed, lang);
    await pass(app, 5000);
    const said = say('scoring.iceHockey.mark.saidLeft', {
      class: say('scoring.iceHockey.class.minor'),
      who: ' #5',
      time: '1:55',
    });
    const word = say('scoring.iceHockey.mark.minutes', { minutes: '2' });
    expect([strength(), marks('second')]).toEqual(['5 v 4', [[said, `${word}#51:55`]]]);
    await pass(app, 114_000);
    expect([strength(), marks('second').length]).toEqual(['5 v 4', 1]);
    await pass(app, 1000);
    expect([strength(), marks('second').length]).toEqual([null, 0]);
    expect(await sent(app, seed)).toEqual([]);
  });

  it('a goal with a kind and two assists is said on the last-tap line, the time as the face reads', async () => {
    const scored = { kind: 'pp', person: home(9), assists: [home(7), home(4)], at: P1(125) };
    await open(seedOf([start(), clock(true, P1(0)), goal('H', scored)]), lang);
    expect(value('first')).toBe('1');
    expect(lastTap()).toBe(
      say('scoring.iceHockey.last.goalKind', {
        team: HOME,
        kind: say('scoring.iceHockey.goalKind.pp'),
        who: ' · #9 R. Ito (#7, #4)',
        at: ' 17:55',
      }),
    );
  });
});

describe('the Start screen', () => {
  // Seven classes make the longest match card of any sport: they scroll, and Start match stays (ruling R30).
  it.each(['en', 'es', 'fr', 'nl'] as const)(
    'in %s: every penalty is a row of the scroll, and Start match, outside it, starts the match',
    async (lang) => {
      const app = await open(seedOf([]), lang);
      const scroll = within(screen.getByTestId('start-scroll'));
      for (const each of CLASSES)
        expect(scroll.getByText(say(`scoring.iceHockey.class.${each}`))).toBeTruthy();
      expect(scroll.queryByRole('button')).toBeNull();
      await press(app, say('scoring.start.confirm'));
      expect(screen.queryByTestId('start-screen')).toBeNull();
      expect(within(clockBar()).getByText('20:00')).toBeTruthy();
    },
  );
});

describe('the clock counts down (ruling 287)', () => {
  it('reads the whole period before the face-off, with Start and no strength line', async () => {
    await open(seedOf([start()]));
    expect(within(clockBar()).getByText('20:00')).toBeTruthy();
    expect(within(clockBar()).getByRole('button', { name: 'Start' })).toBeTruthy();
    expect(strength()).toBeNull();
  });

  it('runs down, and Pause sends the time played', async () => {
    const app = await open(LIVE);
    await pass(app, 5000);
    expect(within(clockBar()).getByText('19:55')).toBeTruthy();
    await press(app, 'Pause', clockBar());
    expect(within(clockBar()).getByText('19:54')).toBeTruthy();
    expect(await sent(app, LIVE)).toEqual([
      { type: 'icehockey.clock', payload: { running: false, at: P1(6) } },
    ]);
  });

  it('stays at 0:00 with the period still open, and a goal then has its true time', async () => {
    const seed = seedOf([start(), clock(true, P1(1195))], { sheet: 'none' });
    const app = await open(seed);
    await pass(app, 10_000);
    expect(within(clockBar()).getByText('0:00')).toBeTruthy();
    expect(within(clockBar()).getByRole('button', { name: 'Pause' })).toBeTruthy();
    await press(app, `Goal, ${HOME}, 0`);
    expect(await sent(app, seed)).toEqual([
      { type: 'icehockey.goal', payload: { by: 'ent-home', at: P1(1206) } },
    ]);
  });
});

describe('the suspension marks', () => {
  const given = (side: 'H' | 'A', kind: string, person?: string) =>
    penalty(side, kind, { person, at: P1(0) });

  it('each class is its short word, never a card’s colour, and one for the rest of the match has no time', async () => {
    const app = await open(
      seedOf([
        ...[start(), clock(true, P1(0))],
        given('H', 'minor', home(5)),
        given('H', 'double_minor', home(6)),
        given('A', 'misconduct', away(8)),
        given('A', 'game_misconduct', away(9)),
      ]),
    );
    await pass(app, 1000);
    expect(marks('first')).toEqual([
      ['Minor #5, 1:59 left', '2 min#51:59'],
      ['Double minor #6, 3:59 left', '4 min#63:59'],
    ]);
    expect(marks('second')).toEqual([
      ['Misconduct #8, 9:59 left', 'Misc.#89:59'],
      ['Game misconduct #9', 'Game#9'],
    ]);
    expect(screen.queryByTestId('suspension-card')).toBeNull();
  });

  it('a major and a match penalty are five minutes each and are not said alike; a bench minor names nobody', async () => {
    const app = await open(
      seedOf([
        ...[start(), clock(true, P1(0))],
        given('H', 'bench_minor'),
        given('A', 'major', away(8)),
        given('A', 'match', away(9)),
      ]),
    );
    await pass(app, 1000);
    expect(marks('first')).toEqual([['Bench minor, 1:59 left', '2 min1:59']]);
    expect(marks('second')).toEqual([
      ['Major #8, 4:59 left', '5 min#84:59'],
      ['Match penalty #9, 4:59 left', 'Match#94:59'],
    ]);
  });
});

describe('the column’s buttons', () => {
  it('Penalty is a full-width row, a touch target tall, with no drawing on it', async () => {
    await open(LIVE);
    expect(screen.queryByTestId('column-cards')).toBeNull();
    expect(screen.queryByTestId('cards-glyph')).toBeNull();
    expect(screen.queryByTestId('corner-glyph')).toBeNull();
    const button = within(column('first')).getByRole('button', { name: `Penalty, ${HOME}` });
    expect(declaredStyle(button, 'min-height')).toBe(`${layout.touch}px`);
    expect(button.parentElement).toBe(within(column('first')).getByTestId('team-column'));
  });

  it('Goal asks the scorer, then two assists; a kind is sent only when it is chosen', async () => {
    const app = await open(LIVE);
    await press(app, `Goal, ${HOME}, 0`);
    await press(app, '#9 R. Ito');
    await press(app, '#7 R. Garcia');
    await press(app, '#4 R. Dlamini');
    expect(value('first')).toBe('1');
    expect(lastTap()).toBe(`Goal · ${HOME} · #9 R. Ito (#7, #4) 19:59`);
    expect(await sent(app, LIVE)).toEqual([
      {
        type: 'icehockey.goal',
        payload: { by: 'ent-home', person: home(9), assists: [home(7), home(4)], at: P1(1) },
      },
    ]);
  });

  it('a bench minor asks who serves it, and lists no goalkeeper', async () => {
    const app = await open(LIVE);
    await press(app, `Penalty, ${AWAY}`);
    await press(app, 'Bench minor');
    const sheet = within(screen.getByTestId('step-sheet'));
    expect(sheet.getByText(`Who serves it? · ${AWAY}`)).toBeTruthy();
    expect(sheet.queryByRole('button', { name: '#1 H. Adeyemi' })).toBeNull();
    await press(app, '#8 H. Hughes');
    await press(app, 'Too many men');
    expect(await sent(app, LIVE)).toEqual([
      {
        type: 'icehockey.suspension.start',
        payload: {
          by: 'ent-away',
          class: 'bench_minor',
          servedBy: away(8),
          reason: 'too_many_men',
          at: P1(1),
        },
      },
    ]);
  });

  // The last-tap line keeps three lines from the start: a longer sentence ends in an ellipsis and moves nothing.
  it('a sentence too long for its line is cut there: the line keeps its height, and the score and the clock stand', async () => {
    const name = 'Wanderers United Academy';
    const long = 'Alexandrina Wolstenholme-Fitzgerald';
    const seed = seedOf([
      ...[start(), clock(true, P1(0))],
      goal('H', { kind: 'sh', person: home(9), assists: [home(7), home(4)], at: P1(125) }),
    ]);
    const team = seed.sides.home!;
    const named = {
      ...team,
      name,
      members: team.members.map((member) => ({ ...member, fullName: long })),
      lineup: team.lineup.map(({ squadNumber: _none, ...row }) => row),
    };
    await open({ ...seed, sides: { ...seed.sides, home: named } });
    expect(lastTap()).toBe(`Goal · ${name} · Short-handed · ${long} (${long}, ${long}) 17:55`);
    expect(linesAllowed(screen.getByTestId('last-tap-sentence'))).toBe(layout.padLineLines);
    expect(declaredStyle(screen.getByTestId('last-tap'), 'min-height')).toBe(
      `${layout.padLineLines * typeScale.control.lineHeight}px`,
    );
    expect(value('first')).toBe('1');
    expect(within(clockBar()).getByTestId('clock-face')).toBeTruthy();
  });
});

describe('a second touch', () => {
  it('two touches on Goal with no team sheet, which asks nothing, record one goal', async () => {
    const seed = seedOf([start(), clock(true, P1(0))], { sheet: 'none' });
    const app = await open(seed);
    const button = within(column('second')).getByRole('button', { name: `Goal, ${AWAY}, 0` });
    later(app);
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await flush(400);
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(value('second')).toBe('1');
    expect(await sent(app, seed)).toEqual([
      { type: 'icehockey.goal', payload: { by: 'ent-away', at: P1(1) } },
    ]);
  });

  it('two touches on Penalty open one sheet, and two on a class choose no player', async () => {
    const app = await open(LIVE);
    const twice = async (button: () => HTMLElement) => {
      later(app);
      const target = button();
      act(() => fireEvent.click(target));
      act(() => fireEvent.click(target));
      await flush(400);
    };
    await twice(() => within(column('first')).getByRole('button', { name: `Penalty, ${HOME}` }));
    expect(screen.getAllByTestId('step-sheet')).toHaveLength(1);
    await twice(() => screen.getByRole('button', { name: 'Minor' }));
    expect(screen.getByText(`Minor · ${HOME}`)).toBeTruthy();
    expect(await sent(app, LIVE)).toEqual([]);
  });
});

describe('with no team sheet', () => {
  it('Penalty asks the class and the reason, names nobody, and sends no empty field', async () => {
    const seed = seedOf([start(), clock(true, at('P1', 0))], { sheet: 'none' });
    const app = await open(seed);
    await press(app, `Penalty, ${AWAY}`);
    await press(app, 'Bench minor');
    await press(app, 'No reason');
    // Given at 0:01 of play, and drawn two taps, a second each, later.
    expect(marks('second').map(([, drawn]) => drawn)).toEqual(['2 min1:58']);
    expect(await sent(app, seed)).toEqual([
      {
        type: 'icehockey.suspension.start',
        payload: { by: 'ent-away', class: 'bench_minor', at: P1(1) },
      },
    ]);
  });
});
