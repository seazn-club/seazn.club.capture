import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { hockeySport } from '@/domain/scoring/hockeySport';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { HOLD_MS, useHold } from '@/hooks/useHold';
import {
  FULL_TIME,
  LIVE,
  PUSH_BACK,
  Q1,
  START,
  advance,
  opened,
  sent,
} from '@/hooks/useHockeyMatch.testkit';
import {
  T0,
  correcting,
  elsewhere,
  flush,
  lines,
  openCorrect,
  pad,
  periodTool,
  press,
  wait,
  type Match,
} from '@/hooks/usePeriodMatch.testkit';
import { usePeriodMatch } from '@/hooks/usePeriodMatch';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { HOME_ENTRANT } from '@/services/fakePeriodPad';
import type { FakePorts } from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

// The parts of the periods' hook where one sport's facts, or the 3 s hold, decide (S2-8 plan Task 7): End of period never
// ends the next one, and Correct on a clock that counts down, held here before ice hockey is built.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('End of period', () => {
  /** The bottom row's held cell over the hook's own model, as the pad's `HeldToolButton` wires it. */
  function held(fakes: FakePorts, view: Match) {
    const drawn = () => {
      const { tools } = pad(view).view;
      const enabled = tools.find((tool) => tool.id === 'period')?.enabled === true;
      const { tool } = pad(view).actions;
      return { enabled, onHeld: () => tool('period') };
    };
    const cell = renderHook(({ enabled, onHeld }) => useHold(onHeld, enabled), {
      wrapper: wrapperFor(fakes),
      initialProps: drawn(),
    });
    return {
      holding: () => cell.result.current.holding,
      down: () => act(() => cell.result.current.pressIn()),
      up: () => act(() => cell.result.current.pressOut()),
      redraw: () => cell.rerender(drawn()),
    };
  }

  it('held 3 s it ends the period at the reading, and the record names the period it ended', async () => {
    const { fakes, view } = await opened();
    const finger = held(fakes, view);
    finger.down();
    await wait(HOLD_MS);
    finger.up();
    await flush();
    expect(await sent(fakes)).toEqual([
      { type: 'hockey.period.advance', payload: { to: 'Q2', at: Q1(4) } },
    ]);
    expect(lines(fakes, 'scoring.hockey.period').map((line) => line.fields)).toEqual([
      { phase: 'Q1' },
    ]);
  });

  /** Started, a goal in and the clock never used: End of period is offered, with no reading that could say it is stale. */
  const NO_CLOCK = hockeySeed({
    events: [START, { type: 'hockey.goal', payload: { by: HOME_ENTRANT, kind: 'fg' } }],
  });

  it.each([
    ['running', LIVE],
    ['never started', NO_CLOCK],
  ])(
    'ended by another link mid-hold (clock %s): the hold is let go and nothing is sent',
    async (_what, seed) => {
      const { fakes, view } = await opened({ seed });
      await wait(2_000);
      const finger = held(fakes, view);
      expect(periodTool(view)).toEqual({ key: 'scoring.hockey.end.Q1', enabled: true });
      finger.down();
      expect(finger.holding()).toBe(true);
      await wait(1_500);
      await elsewhere(fakes, advance('Q2', 'Q1', 5));
      expect(periodTool(view)).toEqual({ key: 'scoring.hockey.end.Q2', enabled: false });
      finger.redraw();
      await wait(1_500);
      finger.up();
      await flush();
      await wait(1_000);
      expect(await sent(fakes, seed)).toEqual([advance('Q2', 'Q1', 5)]);
      expect(lines(fakes, 'scoring.hockey.period')).toEqual([]);
    },
  );

  it.each([
    ['running', LIVE],
    ['never started', NO_CLOCK],
  ])('a press from before the period moved (clock %s) ends nothing', async (_what, seed) => {
    const { fakes, view } = await opened({ seed });
    await wait(2_000);
    const { tool } = pad(view).actions;
    await elsewhere(fakes, advance('Q2', 'Q1', 5));
    act(() => tool('period'));
    await flush();
    await wait(1_000);
    expect(await sent(fakes, seed)).toEqual([advance('Q2', 'Q1', 5)]);
    expect(lines(fakes, 'scoring.hockey.period')).toEqual([]);
  });

  // The other phone's event moves the clock, not the period, so the hold stands. What it records is the time on the pad
  // when the finger lifts: the reading of the clock as it was pressed on would be another.
  it.each([
    // Held from 0:03; paused at 0:04, 1.5 s before the finger lifts.
    ['Pause', LIVE, { running: false, at: Q1(4) }, '0:04', Q1(4)],
    ['Correct', LIVE, { running: true, at: Q1(300) }, '5:01', Q1(301)],
    ['first Start', NO_CLOCK, { running: true, at: Q1(0) }, '0:01', Q1(1)],
  ])(
    'another phone’s %s mid-hold: the end is stamped with the time the pad then shows',
    async (_what, seed, payload, face, at) => {
      const { fakes, view } = await opened({ seed });
      await wait(2_000);
      const finger = held(fakes, view);
      finger.down();
      await wait(1_500);
      const theirs = { type: 'hockey.clock', payload };
      await elsewhere(fakes, theirs);
      finger.redraw();
      expect(finger.holding()).toBe(true);
      await wait(1_500);
      expect(pad(view).now.clockBar().time).toBe(face);
      finger.up();
      await flush();
      await wait(1_000);
      expect(await sent(fakes, seed)).toEqual([
        theirs,
        { type: 'hockey.period.advance', payload: { to: 'Q2', at } },
      ]);
    },
  );

  it('two periods under one label re-arm all the same: it is the phase that moved', async () => {
    const seed = hockeySeed({
      cfg: { overtime: { kind: 'periods', count: 4, minutes: 5 } },
      events: [...FULL_TIME, advance('OT2', 'OT1', 0), advance('OT3', 'OT2', 0)],
    });
    const { fakes, view } = await opened({ seed });
    expect(pad(view).display.enginePhase).toBe('OT3');
    expect(periodTool(view)).toEqual({ key: 'scoring.hockey.end.unknown', enabled: true });
    press(view, (actions) => actions.tool('period'));
    await flush();
    expect(pad(view).display.enginePhase).toBe('OT4');
    expect(periodTool(view)).toEqual({ key: 'scoring.hockey.end.unknown', enabled: false });
    await wait(1_900);
    press(view, (actions) => actions.tool('period'));
    await flush();
    expect(await sent(fakes, seed)).toEqual([advance('OT4', 'OT3', 0)]);
    await wait(100);
    expect(periodTool(view)?.enabled).toBe(true);
  });

  it('a pad opened mid-match takes it at once', async () => {
    const { view } = await opened();
    expect(periodTool(view)).toEqual({ key: 'scoring.hockey.end.Q1', enabled: true });
  });
});

describe('Correct on a clock that counts down', () => {
  /** Field hockey's match on a face that shows the time left: the one fact that differs. */
  const DOWN: PeriodSport = { ...HOCKEY, direction: 'down' };
  const useDown = (fixtureId: string) => usePeriodMatch(fixtureId, DOWN, hockeySport);
  const paused = (elapsed: number) => ({
    type: 'hockey.clock',
    payload: { running: false, at: Q1(elapsed) },
  });
  const openedAt = async (elapsed: number) => {
    const seed = hockeySeed({ events: [START, PUSH_BACK, paused(elapsed)] });
    const rig = await opened({ seed, useMatch: useDown });
    await openCorrect(rig.view);
    return { ...rig, seed };
  };

  it('a step up in the time left lowers the time played', async () => {
    const { fakes, view, seed } = await openedAt(300);
    // The Pause is the last event, so the time left cannot go above it: the steps down come first.
    expect(correcting(view)).toEqual({
      time: '10:00',
      atFloor: true,
      floorTime: '10:00',
      earlier: 'on',
    });
    press(view, (actions) => actions.step(-60));
    expect(correcting(view)).toMatchObject({ time: '9:00', atFloor: false });
    press(view, (actions) => actions.step(10));
    expect(correcting(view).time).toBe('9:10');
    press(view, (actions) => actions.set());
    await flush();
    expect(await sent(fakes, seed)).toEqual([paused(350)]);
  });

  it('opened and set unchanged past 0:00, the clock is not set back', async () => {
    const { fakes, view, seed } = await openedAt(960);
    expect(correcting(view).time).toBe('0:00');
    press(view, (actions) => actions.set());
    await flush();
    expect(await sent(fakes, seed)).toEqual([paused(960)]);
  });

  it('from past 0:00 a step up shows at once: ten seconds left', async () => {
    const seed = hockeySeed({ events: [START, PUSH_BACK] });
    const { fakes, view } = await opened({ seed, useMatch: useDown });
    await wait(958_400);
    await openCorrect(view);
    expect(correcting(view)).toMatchObject({ time: '0:00', atFloor: false });
    press(view, (actions) => actions.step(10));
    expect(correcting(view).time).toBe('0:10');
    press(view, (actions) => actions.set());
    await flush();
    expect(await sent(fakes, seed)).toEqual([
      { type: 'hockey.clock', payload: { running: true, at: Q1(890) } },
    ]);
  });
});
