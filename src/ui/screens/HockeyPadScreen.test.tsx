import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { colour, layout } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import { advance, clock, goal, start, suspension } from '../../../test/hockeyLedger';
import { PUSH_BACK } from '../../../test/hockeyPadFixtures';
import { HOME, AWAY, seedOf, Q1, card, LIVE, periodButton } from '../../../test/hockeyPadScreen';
import {
  home,
  away,
  say,
  later,
  open,
  press,
  pass,
  column,
  board,
  clockBar,
  strength,
  marks,
  buttonNames,
  sent,
} from '../../../test/periodPadScreen';
import { fillOf } from '../../../test/pressState';
import { flush } from '../../../test/routedApp';

// Every render of a team's column and of the pad's frame that got past its memo: the clock, the strength line and the
// marks tick once a second, and nothing around them may.
const renders = vi.hoisted(() => ({ columns: 0, board: 0, pad: 0, screen: 0 }));
vi.mock('@/ui/components/TeamColumn', async () => {
  const actual = await vi.importActual<typeof import('@/ui/components/TeamColumn')>(
    '@/ui/components/TeamColumn',
  );
  const { createElement, memo } = await import('react');
  const Counted = memo(function Counted(props: ComponentProps<typeof actual.TeamColumn>) {
    renders.columns += 1;
    return createElement(actual.TeamColumn, props);
  });
  return { ...actual, TeamColumn: Counted };
});
vi.mock('@/ui/components/PadContent', async () => {
  const actual = await vi.importActual<typeof import('@/ui/components/PadContent')>(
    '@/ui/components/PadContent',
  );
  const { createElement, memo } = await import('react');
  const Counted = memo(function Counted(props: ComponentProps<typeof actual.PadContent>) {
    renders.pad += 1;
    return createElement(actual.PadContent, props);
  });
  return { ...actual, PadContent: Counted };
});

vi.mock('@/ui/screens/PeriodPadSheets', async () => {
  const actual = await vi.importActual<typeof import('@/ui/screens/PeriodPadSheets')>(
    '@/ui/screens/PeriodPadSheets',
  );
  const { createElement } = await import('react');
  // No memo here: it is drawn once for every render of the screen itself.
  const PeriodPadSheet = (props: ComponentProps<typeof actual.PeriodPadSheet>) => {
    renders.screen += 1;
    return createElement(actual.PeriodPadSheet, props);
  };
  return { ...actual, PeriodPadSheet };
});
vi.mock('@/ui/components/boardFaces', async () => {
  const actual = await vi.importActual<typeof import('@/ui/components/boardFaces')>(
    '@/ui/components/boardFaces',
  );
  return {
    ...actual,
    useBoardFaces: (kept?: number) => {
      renders.board += 1;
      return actual.useBoardFaces(kept);
    },
  };
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// S2-8 plan Task 8: the field hockey pad (design §6), on the fake server with the real runner, queue, sender and fold
// under it. Each test reads what the scorer sees; copy is the dictionary's, names are the fake's. Colours as drawn, a
// press's feedback, the fill's motion and TalkBack are the device check's.

describe.each(['en', 'es', 'fr', 'nl'] as const)('the board in %s', (lang) => {
  it('heads each column with its team, the score in the Goal square, then Card and Corner, each named for its team', async () => {
    await open(LIVE, lang);
    for (const [side, team] of [
      ['first', HOME],
      ['second', AWAY],
    ] as const) {
      expect(within(column(side)).getByText(team)).toBeTruthy();
      expect(buttonNames(side)).toEqual([
        say('scoring.hockey.column.goalSaid', { team, value: '0' }),
        say('scoring.hockey.column.suspensionSaid', { team }),
        say('scoring.hockey.column.cornerSaid', { team }),
      ]);
      for (const word of ['goal', 'suspension', 'corner'] as const)
        expect(
          within(column(side)).getByText(say(`scoring.hockey.column.${word}`)),
          word,
        ).toBeTruthy();
    }
    expect(within(clockBar()).getByText(say('scoring.hockey.period.Q1'))).toBeTruthy();
  });

  it('a running card: “11 v 10” under the clock and the player’s mark counting down; both go at its end, with nothing sent', async () => {
    const seed = seedOf([...PUSH_BACK, card('A', 'green', away(7))]);
    const app = await open(seed, lang);
    await pass(app, 5000);
    expect(strength()).toBe('11 v 10');
    const left = (time: string) =>
      say('scoring.hockey.mark.saidLeft', {
        class: say('scoring.hockey.class.green'),
        who: ' #7',
        time,
      });
    expect(marks('second')).toEqual([[left('1:55'), '#71:55']]);
    expect(marks('first')).toEqual([]);
    await pass(app, 10_000);
    expect(marks('second')).toEqual([[left('1:45'), '#71:45']]);
    await pass(app, 104_000);
    expect([strength(), marks('second').length]).toEqual(['11 v 10', 1]);
    await pass(app, 1000);
    expect([strength(), marks('second').length]).toEqual([null, 0]);
    expect(await sent(app, seed)).toEqual([]);
  });

  it('End of period is named for the period and says it is held', async () => {
    await open(LIVE, lang);
    const button = periodButton(say('scoring.hockey.end.Q1'));
    expect(within(button).getByText(say('scoring.hockey.end.Q1'))).toBeTruthy();
  });
});

describe('the clock', () => {
  it('before the push-back: 0:00 and Start, no strength line', async () => {
    await open(seedOf([start()]));
    expect(within(clockBar()).getByText('0:00')).toBeTruthy();
    expect(
      within(clockBar()).getByRole('button', { name: say('scoring.hockey.clock.start') }),
    ).toBeTruthy();
    expect(strength()).toBeNull();
  });

  it('runs up, and Pause stops it at once on a tap', async () => {
    const app = await open(LIVE);
    await pass(app, 5000);
    expect(within(clockBar()).getByText('0:05')).toBeTruthy();
    await press(app, say('scoring.hockey.clock.pause'), clockBar());
    expect(within(clockBar()).getByText(say('scoring.hockey.clock.paused'))).toBeTruthy();
    expect(await sent(app, LIVE)).toEqual([
      { type: 'hockey.clock', payload: { running: false, at: Q1(6) } },
    ]);
  });

  it('a stopped clock stops the marks and keeps the strength line', async () => {
    const app = await open(
      seedOf([start(), clock(true, Q1(0)), card('A', 'green', away(7)), clock(false, Q1(30))]),
    );
    await pass(app, 5000);
    expect(marks('second').map(([, drawn]) => drawn)).toEqual(['#71:30']);
    expect(strength()).toBe('11 v 10');
  });

  // The buttons must not move under a finger when a card's end takes the line away (the controller's ruling).
  it('the strength line stands on the period’s own line: with it and without, the clock’s rows are the same', async () => {
    const app = await open(seedOf([...PUSH_BACK, card('A', 'green', away(7))]));
    const rows = () =>
      [...screen.getByTestId('clock-face').children].map((row) =>
        declaredStyle(row as HTMLElement, 'height'),
      );
    const during = rows();
    expect(screen.getByTestId('clock-strength').parentElement).toBe(
      screen.getByTestId('clock-face').lastElementChild,
    );
    await pass(app, 121_000);
    expect(strength()).toBeNull();
    expect(rows()).toEqual(during);
  });

  it('a screen reader hears the strength with the clock', async () => {
    const app = await open(seedOf([...PUSH_BACK, card('A', 'green')]));
    await pass(app, 1000);
    expect(screen.getByTestId('clock-face').getAttribute('aria-label')).toBe(
      'Match clock 0:01, 1st quarter, 11 v 10',
    );
  });

  it('ticks alone: in 10 s of a running clock and card neither the columns, the board nor the pad around them is drawn again', async () => {
    const app = await open(seedOf([...PUSH_BACK, card('A', 'green', away(7))]));
    await pass(app, 1000);
    renders.columns = 0;
    renders.board = 0;
    renders.pad = 0;
    renders.screen = 0;
    await pass(app, 10_000);
    expect(within(clockBar()).getByText('0:11')).toBeTruthy();
    expect(marks('second')[0]?.[1]).toBe('#71:49');
    expect(renders).toEqual({ columns: 0, board: 0, pad: 0, screen: 0 });
  });
});

describe('the suspension marks', () => {
  const THREE = seedOf([
    ...PUSH_BACK,
    card('H', 'red', home(9)),
    card('H', 'yellow', home(8)),
    card('H', 'green', home(7)),
  ]);

  it('two at most, the soonest to end first, then +1; at the first’s end the third takes its place', async () => {
    const app = await open(THREE);
    await pass(app, 1000);
    expect(marks('first')).toEqual([
      ['Green card #7, 1:59 left', '#71:59'],
      ['Yellow card #8, 4:59 left', '#84:59'],
    ]);
    const more = within(column('first')).getByTestId('suspension-more');
    expect([more.textContent, more.getAttribute('aria-label')]).toEqual(['+1', '1 more']);
    await pass(app, 119_000);
    expect(marks('first')).toEqual([
      ['Yellow card #8, 3:00 left', '#83:00'],
      ['Red card #9', '#9'],
    ]);
    expect(within(column('first')).queryByTestId('suspension-more')).toBeNull();
  });

  it('each is its card’s colour from the pad’s card tokens, never the ON AIR red', async () => {
    const app = await open(THREE);
    const swatches = () =>
      within(column('first'))
        .getAllByTestId('suspension-card')
        .map((swatch) => getComputedStyle(swatch).backgroundColor);
    expect(swatches()).toEqual([colour.cardAdvisory, colour.cardCaution].map(fillOf));
    await pass(app, 121_000);
    expect(swatches()).toEqual([colour.cardCaution, colour.cardDismissal].map(fillOf));
  });

  it('is no button: a tap on one opens nothing', async () => {
    const app = await open(THREE);
    later(app);
    act(() => fireEvent.click(within(column('first')).getAllByTestId('suspension-tag')[0]!));
    await flush(400);
    expect(screen.queryByTestId('step-sheet')).toBeNull();
  });

  it('in the break a mark has no time; a card with nobody named says its class alone', async () => {
    await open(
      seedOf([
        ...PUSH_BACK,
        suspension({ by: 'H', class: 'green', at: Q1(880) }),
        advance('Q2', Q1(900)),
      ]),
    );
    expect(marks('first')).toEqual([['Green card', '']]);
  });

  // The engine takes a class the organiser added; it has no card colour, so its key is drawn and Card has no cards on it.
  it('an organiser’s class is drawn by its name, and a match with no coloured class has a plain Card button', async () => {
    const cfg = { suspensions: { classes: { blue: { minutes: 10, teamShort: true } } } };
    const app = await open(seedOf([...PUSH_BACK, card('H', 'blue', home(7))], { cfg }));
    await pass(app, 1000);
    expect(marks('first')).toEqual([['blue #7, 9:59 left', 'blue#79:59']]);
    expect(within(column('first')).queryByTestId('suspension-card')).toBeNull();
    expect(screen.queryByTestId('cards-glyph')).toBeNull();
    await press(app, 'Card, Riverside HC');
    expect(screen.getByTestId('step-sheet')).toBeTruthy();
  });

  // The controller's ruling: reserved while the match can give a card, so none ever moves a button; gone when it cannot.
  it('keeps two lines’ room in both columns with no card given', async () => {
    await open(LIVE);
    const rooms = screen.getAllByTestId('suspension-marks');
    expect(rooms.map((room) => declaredStyle(room, 'height'))).toEqual(['32px', '32px']);
  });

  it('a match with no suspensions has no Card button and no empty room for marks', async () => {
    await open(seedOf(PUSH_BACK, { cfg: { suspensions: null } }));
    expect(screen.queryByTestId('suspension-marks')).toBeNull();
    expect(screen.queryByTestId('column-marks-room')).toBeNull();
    expect(buttonNames('first')).toEqual(['Goal, Riverside HC, 0', 'Penalty corner, Riverside HC']);
  });
});

describe('the column’s buttons', () => {
  it('Card and Corner are one row of two, each a touch target with a drawing over its word, and no note line', async () => {
    await open(LIVE);
    const row = within(column('first')).getByTestId('column-cards');
    const cells = within(row).getAllByRole('button');
    expect(cells.map((cell) => cell.textContent)).toEqual(['Card', 'Corner']);
    for (const cell of cells) {
      expect(declaredStyle(cell, 'min-height')).toBe(`${layout.touch}px`);
      // Not a square: half a column is wider than a touch target, and a square that tall would push the board over.
      expect(declaredStyle(cell, 'aspect-ratio')).toBe('');
    }
    expect(within(cells[0]!).getByTestId('cards-glyph')).toBeTruthy();
    expect(within(cells[1]!).getByTestId('corner-glyph')).toBeTruthy();
    expect(within(column('first')).queryByTestId('column-note-room')).toBeNull();
  });

  it('a match whose classes have no colour keeps Card in the row with Corner, its word alone', async () => {
    const cfg = { suspensions: { classes: { blue: { minutes: 10, teamShort: true } } } };
    await open(seedOf(PUSH_BACK, { cfg }));
    const row = within(column('first')).getByTestId('column-cards');
    const cells = within(row).getAllByRole('button');
    expect(cells.map((cell) => cell.textContent)).toEqual(['Card', 'Corner']);
    expect(cells[0]!.children).toHaveLength(1);
    expect(declaredStyle(cells[0]!, 'min-height')).toBe(`${layout.touch}px`);
    expect(declaredStyle(cells[0]!, 'aspect-ratio')).toBe('');
  });

  it('a match that records no corners leaves Card the whole row', async () => {
    await open(seedOf(PUSH_BACK, { cfg: { setPieceKinds: [] } }));
    const row = within(column('first')).getByTestId('column-cards');
    expect(within(row).getAllByRole('button')).toHaveLength(1);
  });

  it('Goal asks the kind and the scorer, then the score is in the square and on the last-tap line', async () => {
    const app = await open(LIVE);
    await press(app, 'Goal, Riverside HC, 0');
    await press(app, say('scoring.hockey.sheet.fieldGoal'));
    await press(app, '#9 R. Ito');
    expect(within(column('first')).getByTestId('column-value').textContent).toBe('1');
    expect(screen.getByTestId('last-tap-sentence').textContent).toContain('#9 R. Ito');
    expect(await sent(app, LIVE)).toHaveLength(1);
  });

  it('two touches on Corner record one corner', async () => {
    const app = await open(LIVE);
    const corner = within(column('first')).getByRole('button', {
      name: 'Penalty corner, Riverside HC',
    });
    later(app);
    act(() => {
      fireEvent.click(corner);
      fireEvent.click(corner);
    });
    await flush(400);
    expect(await sent(app, LIVE)).toHaveLength(1);
  });

  it('with no team sheet Goal asks the kind and sends, Card names nobody, and nothing more is said about it', async () => {
    const seed = seedOf(PUSH_BACK, { sheet: 'none' });
    const app = await open(seed);
    expect(within(column('first')).queryByTestId('column-note-room')).toBeNull();
    await press(app, 'Goal, Riverside HC, 0');
    await press(app, say('scoring.hockey.sheet.fieldGoal'));
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(within(column('first')).getByTestId('column-value').textContent).toBe('1');
    await press(app, 'Card, Harbour HC');
    await press(app, say('scoring.hockey.class.green'));
    await press(app, say('scoring.hockey.sheet.noReason'));
    expect(marks('second').map(([, drawn]) => drawn)).toEqual([expect.stringMatching(/^[12]:/)]);
  });
});
