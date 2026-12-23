import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS } from '@/hooks/useHold';
import en from '@/i18n/en.json';
import { typeScale } from '@/ui/theme/type';
import { screenIsHeld, type HoldLog } from '../../../test/heldScreen';
import {
  HOCKEY_SO,
  abandon,
  attempt,
  clock,
  goal,
  settle,
  start,
} from '../../../test/hockeyLedger';
import { BREAK, PUSH_BACK, TO_SHOOTOUT } from '../../../test/hockeyPadFixtures';
import { AWAY, HOME, seedOf, Q1, card, LIVE, periodButton } from '../../../test/hockeyPadScreen';
import { layOut } from '../../../test/layOut';
import { linesAllowed } from '../../../test/linesAllowed';
import {
  home,
  say,
  open,
  press,
  pass,
  type Side,
  column,
  board,
  clockBar,
  marks,
  buttonNames,
  sent,
} from '../../../test/periodPadScreen';
import { pressIn, pressOut } from '../../../test/press';
import { flush, type LaunchedApp } from '../../../test/routedApp';

const holds = vi.hoisted((): HoldLog => []);
vi.mock('@/hooks/keepAwake', async () => {
  const { recordingHold } = await import('../../../test/heldScreen');
  return { holdScreenOn: recordingHold(holds) };
});

beforeEach(() => {
  vi.useFakeTimers();
  holds.length = 0;
});
afterEach(() => vi.useRealTimers());

// The rest of the field hockey pad's screen (S2-8 plan Task 8): what is held, the shoot-out, the sheets and the states.

describe('End of period is a 3 s hold', () => {
  const END = en['scoring.hockey.end.Q1'];

  it('a tap and a release a millisecond early send nothing; a full hold sends one, stamped', async () => {
    const app = await open(LIVE);
    act(() => fireEvent.click(periodButton(END)));
    await flush(400);
    pressIn(periodButton(END));
    await flush(HOLD_MS - 1);
    pressOut(periodButton(END));
    await flush(HOLD_MS);
    expect(await sent(app, LIVE)).toEqual([]);
    pressIn(periodButton(END));
    await flush(HOLD_MS);
    pressOut(periodButton(END));
    await flush();
    expect(await sent(app, LIVE)).toEqual([
      {
        type: 'hockey.period.advance',
        payload: { to: 'Q2', at: expect.objectContaining({ period: 'Q1' }) },
      },
    ]);
  });

  it('More beside it stays a tap', async () => {
    const app = await open(LIVE);
    await press(app, say('scoring.hockey.tool.more'));
    expect(screen.getByTestId('step-sheet')).toBeTruthy();
  });
});

describe('the shoot-out', () => {
  const KICKS = [
    ...TO_SHOOTOUT,
    attempt({ by: 'H', scored: true }),
    attempt({ by: 'A', scored: false }),
    attempt({ by: 'H', scored: false, void: true }),
  ];

  it('Scored and Missed for the team to go, both dots rows with the retake in neither, and no Card or Corner', async () => {
    await open(seedOf(KICKS, { cfg: HOCKEY_SO }));
    expect(buttonNames('first')).toEqual(['Scored, Riverside HC, 0 (1)', 'Missed, Riverside HC']);
    expect(buttonNames('second')).toEqual(['Scored, Harbour HC, 0 (0)', 'Missed, Harbour HC']);
    const off = (side: Side) =>
      within(column(side))
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-disabled') === 'true');
    expect([off('first'), off('second')]).toEqual([
      [false, false],
      [true, true],
    ]);
    const dots = (side: Side) => [
      within(column(side)).queryAllByTestId('kick-scored').length,
      within(column(side)).queryAllByTestId('kick-missed').length,
    ];
    expect([dots('first'), dots('second')]).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(within(clockBar()).getByText(say('scoring.hockey.period.SHOOTOUT'))).toBeTruthy();
    expect(within(clockBar()).queryByRole('button')).toBeNull();
  });

  it('there are no dots before it', async () => {
    await open(LIVE);
    expect(screen.queryByTestId('kick-row')).toBeNull();
  });
});

describe('the sheets', () => {
  const openMore = (app: LaunchedApp) => press(app, say('scoring.hockey.tool.more'));

  it.each(['en', 'es', 'fr', 'nl'] as const)(
    'Adjust clock in %s: its time runs on, +1 min moves it, and Done sends it',
    async (lang) => {
      const app = await open(LIVE, lang);
      await pass(app, 2000);
      await openMore(app);
      await press(app, say('scoring.hockey.more.correct'));
      const sheet = screen.getByTestId('clock-correct-sheet');
      expect(within(sheet).getByText(say('scoring.hockey.correct.title'))).toBeTruthy();
      expect(within(sheet).getByText('0:04')).toBeTruthy();
      await pass(app, 2000);
      expect(within(sheet).getByText('0:06')).toBeTruthy();
      for (const step of ['back60', 'back10', 'fwd10'] as const)
        expect(
          within(sheet).getByRole('button', { name: say(`scoring.hockey.correct.${step}`) }),
        ).toBeTruthy();
      await press(app, say('scoring.hockey.correct.fwd60'), sheet);
      expect(within(sheet).getByText('1:07')).toBeTruthy();
      await press(app, say('scoring.hockey.correct.set'), sheet);
      expect(screen.queryByTestId('clock-correct-sheet')).toBeNull();
      expect(await sent(app, LIVE)).toEqual([
        { type: 'hockey.clock', payload: { running: true, at: Q1(68) } },
      ]);
    },
  );

  it('at the last event’s time the back steppers go off and the line names the time', async () => {
    const app = await open(
      seedOf([
        start(),
        clock(true, Q1(0)),
        goal({ by: 'H', kind: 'fg', at: Q1(30) }),
        clock(false, Q1(30)),
      ]),
    );
    await openMore(app);
    await press(app, say('scoring.hockey.more.correct'));
    const sheet = screen.getByTestId('clock-correct-sheet');
    expect(
      within(sheet).getByText(say('scoring.hockey.correct.floor', { time: '0:30' })),
    ).toBeTruthy();
    expect(
      within(sheet)
        .getByRole('button', { name: say('scoring.hockey.correct.back10') })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('More’s End early row goes by itself when the card’s time is up under it', async () => {
    const app = await open(seedOf([...PUSH_BACK, card('H', 'green', home(7))]));
    await pass(app, 110_000);
    await openMore(app);
    const row = () =>
      within(screen.getByTestId('step-sheet')).queryByRole('button', { name: /End early/ });
    expect(row()).toBeTruthy();
    await pass(app, 12_000);
    expect(row()).toBeNull();
  });

  it('Match details and History open over the pad, which is hidden under them, and close', async () => {
    const app = await open(LIVE);
    await openMore(app);
    await press(app, say('scoring.hockey.more.details'));
    const covered = () => screen.getByTestId('pad-content').getAttribute('aria-hidden');
    expect(screen.getByText(say('scoring.hockey.rules.format'))).toBeTruthy();
    expect(covered()).toBe('true');
    await press(app, en['panel.close']);
    expect(screen.queryByText(say('scoring.hockey.rules.format'))).toBeNull();
    await press(app, en['scoring.history.title']);
    const history = screen.getByTestId('history');
    expect(within(history).getByText(say('scoring.hockey.period.Q1'))).toBeTruthy();
    expect(covered()).toBe('true');
    await press(app, en['panel.close'], history);
    expect(screen.queryByTestId('history')).toBeNull();
    expect(covered()).not.toBe('true');
  });
});

describe('the states', () => {
  it('a view-only link: the card says so, every button is off and the screen may sleep', async () => {
    await open({ ...LIVE, screen: 'viewOnly' });
    expect(screen.getByTestId('pad-card').textContent).toContain(
      say('scoring.card.viewOnly.title'),
    );
    expect(within(clockBar()).queryByRole('button')).toBeNull();
    const buttons = within(board()).getAllByRole('button');
    expect(buttons).toHaveLength(6);
    for (const button of buttons) expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screenIsHeld(holds)).toBe(false);
  });

  // The engine's phase stays `abandoned` after a settle, so a card that asked only that would say cancelled.
  it('a match abandoned and then settled names who won, never a cancelled match', async () => {
    await open(seedOf([...PUSH_BACK, abandon('weather'), settle('H', 'organiser')]));
    const said = screen.getByTestId('pad-card').textContent;
    expect(said).toContain("Riverside HC won · organiser's decision");
    expect(said).not.toContain(say('scoring.card.cancelled.body'));
  });

  it('a link the organiser withdrew under a tap: its card in the board’s place, and the screen may sleep', async () => {
    const app = await open(LIVE);
    app.scoring.revoke();
    await press(app, 'Penalty corner, Riverside HC');
    await flush(2_000);
    expect(screen.getByTestId('pad-card').textContent).toContain(
      say('scoring.card.linkInvalid.title'),
    );
    expect(screen.queryByTestId('period-board')).toBeNull();
    expect(screenIsHeld(holds)).toBe(false);
  });

  it('the pad holds the screen on', async () => {
    await open(LIVE);
    expect(screenIsHeld(holds)).toBe(true);
  });

  it('between quarters the buttons stay live and the bar reads the quarter to come, with Start', async () => {
    await open(seedOf(BREAK));
    expect(within(clockBar()).getByText('2nd quarter')).toBeTruthy();
    expect(within(clockBar()).getByRole('button', { name: 'Start' })).toBeTruthy();
    expect(
      within(column('first'))
        .getByRole('button', { name: 'Card, Riverside HC' })
        .getAttribute('aria-disabled'),
    ).not.toBe('true');
  });

  // 16 dp more in a match that can go to a shoot-out: the attempts' row under columns with two lines of marks.
  it.each([
    ['a draw stands', {}, 472],
    ['a shoot-out can follow', HOCKEY_SO, 488],
  ])('where %s, a short board goes compact, and back', async (_what, cfg, least) => {
    await open(seedOf([start()], { cfg }));
    const size = () => getComputedStyle(within(clockBar()).getByText('0:00')).fontSize;
    // The columns go with it: a team's name has one line there and two on a full board.
    const names = () => [HOME, AWAY].map((team) => linesAllowed(within(board()).getByText(team)));
    layOut(board(), { width: 328, height: least - 1 });
    expect(size()).toBe(`${typeScale.tallyCompact.fontSize}px`);
    expect(names()).toEqual([1, 1]);
    layOut(board(), { width: 328, height: least });
    expect(size()).toBe(`${typeScale.clockHero.fontSize}px`);
    expect(names()).toEqual([2, 2]);
  });
});
