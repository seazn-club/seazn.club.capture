import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS } from '@/hooks/useHold';
import { screenIsHeld, type HoldLog } from '../../../test/heldScreen';
import {
  TO_OVERTIME,
  TO_SHOOTOUT,
  advance,
  at,
  attempt,
  clock,
  goal,
  start,
} from '../../../test/iceHockeyLedger';
import { AWAY, HOME, LIVE, P1, periodButton, seedOf } from '../../../test/iceHockeyPadScreen';
import {
  board,
  buttonNames,
  clockBar,
  column,
  elsewhere,
  home,
  open,
  pass,
  press,
  say,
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

// The rest of the ice hockey pad's screen (S2-8 plan Task 10): Adjust clock on a clock counting down, a sheet the match
// moves under, overtime, the shoot-out and a view-only link. What is the same for both hockeys is field hockey's file's.

const openMore = (app: LaunchedApp) => press(app, say('scoring.iceHockey.tool.more'));

async function adjust(app: LaunchedApp) {
  await openMore(app);
  await press(app, say('scoring.iceHockey.more.correct'));
  return screen.getByTestId('clock-correct-sheet');
}
const STEPS = ['back60', 'back10', 'fwd10', 'fwd60'] as const;
/** Which steppers are off, in their order on the sheet. */
const off = (sheet: HTMLElement) =>
  STEPS.filter(
    (step) =>
      within(sheet)
        .getByRole('button', { name: say(`scoring.iceHockey.correct.${step}`) })
        .getAttribute('aria-disabled') === 'true',
  );

describe('Adjust clock on a clock counting down', () => {
  it.each(['en', 'es', 'fr', 'nl'] as const)(
    'in %s: its time runs down, −1 min takes a minute off it, and Done sends the time played',
    async (lang) => {
      const app = await open(LIVE, lang);
      await pass(app, 2000);
      const sheet = await adjust(app);
      expect(within(sheet).getByText('19:56')).toBeTruthy();
      await pass(app, 2000);
      expect(within(sheet).getByText('19:54')).toBeTruthy();
      expect(off(sheet)).toEqual([]);
      await press(app, say('scoring.iceHockey.correct.back60'), sheet);
      expect(within(sheet).getByText('18:53')).toBeTruthy();
      await press(app, say('scoring.iceHockey.correct.set'), sheet);
      expect(await sent(app, LIVE)).toEqual([
        { type: 'icehockey.clock', payload: { running: true, at: P1(68) } },
      ]);
    },
  );

  // Time given back is what goes before the last event here: the pair that is off at the floor is the other one.
  it('at the last event’s time + goes off and − stays live, and the line names the time left then', async () => {
    const seed = seedOf([
      start(),
      clock(true, P1(0)),
      goal('H', { at: P1(30) }),
      clock(false, P1(30)),
    ]);
    const app = await open(seed);
    const sheet = await adjust(app);
    const floor = say('scoring.iceHockey.correct.floor', { time: '19:30' });
    expect(within(sheet).getByText(floor)).toBeTruthy();
    expect(off(sheet)).toEqual(['fwd10', 'fwd60']);
    await press(app, say('scoring.iceHockey.correct.back10'), sheet);
    expect(within(sheet).getByText('19:20')).toBeTruthy();
    expect([within(sheet).queryByText(floor), off(sheet)]).toEqual([null, []]);
    // Past the floor in one step: it stops there.
    await press(app, say('scoring.iceHockey.correct.fwd60'), sheet);
    expect(within(sheet).getByText('19:30')).toBeTruthy();
    expect(off(sheet)).toEqual(['fwd10', 'fwd60']);
  });
});

describe('the match changing under an open sheet', () => {
  it('another scorer ends the period: Goal’s sheet goes, nothing is recorded, and the clock reads the next one', async () => {
    const app = await open(LIVE);
    await press(app, `Goal, ${HOME}, 0`);
    expect(screen.getByTestId('step-sheet')).toBeTruthy();
    const ended = advance('P2', P1(600));
    await elsewhere(app, ended);
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(within(clockBar()).getByText('2nd period')).toBeTruthy();
    expect(within(clockBar()).getByText('20:00')).toBeTruthy();
    expect(await sent(app, LIVE)).toEqual([ended]);
  });

  it('another scorer’s goal leaves it open, and the scorer’s own goal is recorded after it', async () => {
    const app = await open(LIVE);
    await press(app, `Goal, ${HOME}, 0`);
    await elsewhere(app, { type: 'icehockey.goal', payload: { by: 'ent-away', at: P1(1) } });
    await press(app, '#9 R. Ito');
    await press(app, 'No assist');
    expect(buttonNames('first')[0]).toBe(`Goal, ${HOME}, 1`);
    expect(buttonNames('second')[0]).toBe(`Goal, ${AWAY}, 1`);
    expect((await sent(app, LIVE)).at(-1)).toEqual({
      type: 'icehockey.goal',
      payload: { by: 'ent-home', person: home(9), at: P1(1) },
    });
  });
});

describe('overtime and the shoot-out', () => {
  it('overtime reads five minutes, and its end is held by its own name', async () => {
    const seed = seedOf([...TO_OVERTIME, clock(true, at('OT', 0))]);
    const app = await open(seed);
    expect(within(clockBar()).getByText('5:00')).toBeTruthy();
    expect(within(clockBar()).getByText('Overtime')).toBeTruthy();
    const button = () => periodButton('End overtime');
    pressIn(button());
    await flush(HOLD_MS);
    pressOut(button());
    await flush();
    expect(await sent(app, seed)).toEqual([
      { type: 'icehockey.period.advance', payload: { to: 'FT', at: at('OT', 0) } },
    ]);
  });

  it('the shoot-out has Scored and Missed for the team to go, and Penalty in More for each', async () => {
    const seed = seedOf([...TO_SHOOTOUT, attempt('H', true), attempt('A', false)]);
    const app = await open(seed);
    expect(buttonNames('first')).toEqual([`Scored, ${HOME}, 0 (1)`, `Missed, ${HOME}`]);
    expect(buttonNames('second')).toEqual([`Scored, ${AWAY}, 0 (0)`, `Missed, ${AWAY}`]);
    const dots = (side: 'first' | 'second') => [
      within(column(side)).queryAllByTestId('kick-scored').length,
      within(column(side)).queryAllByTestId('kick-missed').length,
    ];
    expect([dots('first'), dots('second')]).toEqual([
      [1, 0],
      [0, 1],
    ]);
    await openMore(app);
    for (const team of [HOME, AWAY])
      expect(screen.getByRole('button', { name: `Penalty · ${team}` })).toBeTruthy();
  });
});

describe('a sheet’s steps (the phone round’s F2)', () => {
  const list = () => screen.getByTestId('step-options');
  /** Scrolls the step on screen, as a finger does, then presses one of its rows; the offset the sheet is left at. */
  const after = async (app: LaunchedApp, name: string) => {
    list().scrollTop = 90;
    await press(app, name, screen.getByTestId('step-sheet'));
    return list().scrollTop;
  };

  it('Penalty: the players and the reasons open at their top; a minute less keeps the place', async () => {
    const app = await open(LIVE);
    await press(app, `Penalty, ${HOME}`);
    expect(await after(app, say('scoring.iceHockey.class.match'))).toBe(0);
    expect(await after(app, say('scoring.iceHockey.sheet.dontKnow'))).toBe(0);
    expect(await after(app, say('scoring.iceHockey.sheet.dontKnow'))).toBe(0);
    expect(await after(app, say('scoring.iceHockey.sheet.minuteLess'))).toBe(90);
  });

  it('Goal: each assist’s list opens at its top; a tick of the clock keeps the place', async () => {
    const app = await open(LIVE);
    await press(app, `Goal, ${HOME}, 0`);
    list().scrollTop = 90;
    await pass(app, 3000);
    expect(list().scrollTop).toBe(90);
    expect(await after(app, '#9 R. Ito')).toBe(0);
    expect(await after(app, '#7 R. Garcia')).toBe(0);
  });
});

describe('a match with a result', () => {
  it.each(['en', 'es', 'fr', 'nl'] as const)(
    'in %s: Full time under the final time, and a screen reader hears it after the clock',
    async (lang) => {
      const goalInOvertime = goal('H', { at: at('OT', 100) });
      await open(seedOf([...TO_OVERTIME, clock(true, at('OT', 0)), goalInOvertime]), lang);
      const word = say('scoring.iceHockey.end.fullTime');
      expect(within(clockBar()).getByText('3:20')).toBeTruthy();
      expect(within(clockBar()).getByText(word)).toBeTruthy();
      expect(screen.getByTestId('clock-face').getAttribute('aria-label')).toBe(
        `${say('scoring.iceHockey.clock.said', { time: '3:20' })}, ${word}`,
      );
    },
  );
});

describe('a view-only link', () => {
  it('says so, every button is off and the screen may sleep', async () => {
    await open({ ...LIVE, screen: 'viewOnly' });
    expect(screen.getByTestId('pad-card').textContent).toContain(
      say('scoring.card.viewOnly.title'),
    );
    expect(within(clockBar()).queryByRole('button')).toBeNull();
    const buttons = within(board()).getAllByRole('button');
    expect(buttons).toHaveLength(4);
    for (const button of buttons) expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screenIsHeld(holds)).toBe(false);
  });
});

describe('a match that is no pad', () => {
  it('opened with no connection: the card every sport shows for it, then the pad by itself once there is one', async () => {
    const app = await open(LIVE, 'en', (fakes) => fakes.scoring.goOffline(true));
    expect(within(screen.getByTestId('scoring-state-card')).getByRole('heading').textContent).toBe(
      say('scoring.state.offline.title'),
    );
    expect(screen.queryByTestId('period-board')).toBeNull();
    app.scoring.goOffline(false);
    await flush(16_000);
    expect(screen.queryByTestId('scoring-state-card')).toBeNull();
    expect(buttonNames('first')[0]).toBe(`Goal, ${HOME}, 0`);
  });
});
