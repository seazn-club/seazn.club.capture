import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_TIME,
  PUSH_BACK,
  Q1,
  SHOOTOUT_CFG,
  START,
  STARTED,
  advance,
  away,
  goalBy,
  green,
  home,
  opened,
  sent,
  typesOf,
} from '@/hooks/useHockeyMatch.testkit';
import {
  P,
  T0,
  column,
  correcting,
  elsewhere,
  flush,
  lines,
  more,
  moreRows,
  openCorrect,
  pad,
  pick,
  press,
  wait,
  type Match,
} from '@/hooks/usePeriodMatch.testkit';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';

// The field hockey match hook (S2-8 plan Task 7): what moves with the clock: More, the marks, the strength line and Correct, over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges with the engine alone. Copy is keys here (the screen draws the
// words); every expectation is a literal from the design (§6) and the plan's rulings.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('More', () => {
  it('offers strokes, shots, Correct and Match details, and no corner', async () => {
    const { view } = await opened();
    await more(view);
    expect(moreRows(view).map((row) => row.id)).toEqual([
      'piece.first',
      'piece.second',
      'shot.first',
      'shot.second',
      'correct',
      'details',
    ]);
    const { sheet } = pad(view);
    expect(sheet?.kind === 'more' && sheet.rows().title.key).toBe('scoring.hockey.tool.more');
  });

  it('a shot goes through its steps, stamped when it was picked', async () => {
    const { fakes, view } = await opened();
    await more(view);
    await wait(9_400);
    await pick(view, 'shot.second');
    await wait(5_000);
    await pick(view, 'outcome.saved');
    await pick(view, P(away(11)));
    expect(await sent(fakes)).toEqual([
      {
        type: 'hockey.shot',
        payload: { by: AWAY_ENTRANT, outcome: 'saved', person: away(11), at: Q1(11) },
      },
    ]);
  });

  it('Match details opens over the pad, and closes', async () => {
    const { view } = await opened();
    await more(view);
    await pick(view, 'details');
    expect(pad(view).sheet).toMatchObject({ kind: 'details' });
    await wait(300);
    press(view, (actions) => actions.dismiss());
    expect(pad(view).sheet).toBeNull();
  });

  it('a greyed row, and one More does not offer now, do nothing', async () => {
    const seed = hockeySeed({ events: [START, green(home(7)), green()] });
    const { fakes, view } = await opened({ seed });
    await more(view);
    const rows = moreRows(view);
    expect(rows.find((row) => row.id === 'end.first.green.')?.disabled).toBe(true);
    // The clock has not started, so there is nothing to correct; a goal is a column's.
    for (const id of ['end.first.green.', 'correct', 'goal.first', 'corner.first', '']) {
      press(view, (actions) => actions.choose(id));
      expect(pad(view).sheet?.kind, id).toBe('more');
    }
    await flush();
    expect(await sent(fakes, seed)).toEqual([]);
  });

  it('its rows follow the clock with no redraw of the pad: a card served leaves the list', async () => {
    const seed = hockeySeed({ events: [START, PUSH_BACK, green(home(7))] });
    const { fakes, view, drawn } = await opened({ seed });
    await more(view);
    const id = `end.first.green.${home(7)}`;
    expect(moreRows(view).map((row) => row.id)).toContain(id);
    const before = drawn.times;
    await wait(119_000);
    expect(moreRows(view).map((row) => row.id)).not.toContain(id);
    expect(drawn.times).toBe(before);
    press(view, (actions) => actions.choose(id));
    await flush();
    expect(pad(view).sheet?.kind).toBe('more');
    expect(await sent(fakes, seed)).toEqual([]);
  });
});

describe('what the screen draws as the clock runs', () => {
  it('a green counts down, then its mark and the strength line go, with nothing sent and no redraw', async () => {
    const seed = hockeySeed({ events: [START, PUSH_BACK, green(home(7))] });
    const { fakes, view, drawn } = await opened({ seed });
    expect(pad(view).now.running).toBe(true);
    expect(pad(view).now.marks('first')).toMatchObject({
      shown: [{ mark: { label: '#7' }, left: 119 }],
      more: 0,
    });
    expect(pad(view).now.marks('second').shown).toEqual([]);
    expect(pad(view).now.strength()).toBe('10 v 11');
    const before = drawn.times;
    await wait(119_000);
    expect(pad(view).now.marks('first').shown).toEqual([]);
    expect(pad(view).now.strength()).toBeNull();
    expect(pad(view).now.clockBar().time).toBe('2:00');
    expect(drawn.times).toBe(before);
    expect(await sent(fakes, seed)).toEqual([]);
  });

  it('the board carries no marks: a card whose time is up can only be drawn judged', async () => {
    const seed = hockeySeed({ events: [START, PUSH_BACK, green(home(7))] });
    const { view } = await opened({ seed });
    for (const column of pad(view).board.columns)
      expect(Object.keys(column).sort()).toEqual(['actions', 'side']);
  });

  it('in a break a card carried over shows no time', async () => {
    const yellow = { by: HOME_ENTRANT, class: 'yellow', person: home(4), at: Q1(840) };
    const seed = hockeySeed({
      events: [
        START,
        { type: 'hockey.suspension.start', payload: yellow },
        advance('Q2', 'Q1', 900),
      ],
    });
    const { view } = await opened({ seed });
    expect(
      pad(view)
        .now.marks('first')
        .shown.map(({ left }) => left),
    ).toEqual([null]);
    expect(pad(view).now.strength()).toBe('10 v 11');
  });

  it('in the shoot-out, whose clock gives no reading, a card given there is over as it is given', async () => {
    const card = { by: HOME_ENTRANT, class: 'green', at: { period: 'SHOOTOUT', elapsed: 0 } };
    const seed = hockeySeed({
      cfg: SHOOTOUT_CFG,
      events: [...FULL_TIME, { type: 'hockey.suspension.start', payload: card }],
    });
    const { view } = await opened({ seed });
    expect(pad(view).now.marks('first').shown).toEqual([]);
    expect(pad(view).now.strength()).toBeNull();
    await more(view);
    expect(moreRows(view).map((row) => row.id)).toEqual([
      'suspension.first',
      'suspension.second',
      'details',
    ]);
  });
});

describe('Correct', () => {
  it('starts at the reading, moves by the steps, and stops at the last event', async () => {
    const { fakes, view } = await opened();
    await wait(29_000);
    await elsewhere(fakes, goalBy(AWAY_ENTRANT, { at: Q1(30) }));
    await wait(9_400);
    await openCorrect(view);
    expect(correcting(view)).toEqual({
      time: '0:40',
      atFloor: false,
      floorTime: '0:30',
      earlier: 'back',
    });
    press(view, (actions) => actions.step(60));
    expect(correcting(view).time).toBe('1:40');
    press(view, (actions) => actions.step(-60));
    press(view, (actions) => actions.step(-60));
    expect(correcting(view)).toMatchObject({ time: '0:30', atFloor: true });
    // From the floor it runs on with the clock at once.
    await wait(5_000);
    expect(correcting(view)).toMatchObject({ time: '0:35', atFloor: false });
    press(view, (actions) => actions.step(10));
    expect(correcting(view)).toMatchObject({ time: '0:45', atFloor: false });
    press(view, (actions) => actions.set());
    press(view, (actions) => actions.set());
    await flush();
    expect((await sent(fakes)).slice(1)).toEqual([
      { type: 'hockey.clock', payload: { running: true, at: Q1(45) } },
    ]);
    expect(pad(view).sheet).toBeNull();
    expect(lines(fakes, 'scoring.hockey.clock').map((line) => line.fields)).toEqual([
      { action: 'correct', phase: 'Q1' },
    ]);
  });

  it('an event stamped later while it is open lifts the time, and the next step starts there', async () => {
    const { fakes, view } = await opened();
    await wait(39_000);
    await openCorrect(view);
    press(view, (actions) => actions.step(-60));
    expect(correcting(view)).toMatchObject({ time: '0:00', atFloor: true });
    await elsewhere(fakes, goalBy(AWAY_ENTRANT, { at: Q1(38) }));
    expect(correcting(view)).toMatchObject({ time: '0:38', atFloor: true, floorTime: '0:38' });
    press(view, (actions) => actions.step(10));
    expect(correcting(view).time).toBe('0:48');
  });

  it('closes when the period’s Start is taken back: there is no clock to set', async () => {
    const { fakes, view } = await opened({ seed: STARTED });
    press(view, (actions) => actions.clock());
    await flush();
    await wait();
    await openCorrect(view);
    press(view, (actions) => actions.undo());
    await flush();
    expect(pad(view).display.clock.started).toBe(false);
    expect(pad(view).sheet).toBeNull();
    press(view, (actions) => actions.set());
    await flush();
    expect(await typesOf(fakes, STARTED)).toEqual(['core.start', 'hockey.clock', 'core.void']);
  });

  it('while paused it stays paused', async () => {
    const { fakes, view } = await opened();
    press(view, (actions) => actions.clock());
    await wait(1_000);
    await openCorrect(view);
    press(view, (actions) => actions.step(10));
    press(view, (actions) => actions.set());
    await flush();
    expect((await sent(fakes)).at(-1)).toEqual({
      type: 'hockey.clock',
      payload: { running: false, at: Q1(11) },
    });
  });

  it('a stepper or Set in the bounce window of it appearing does nothing', async () => {
    const { fakes, view } = await opened();
    await more(view);
    press(view, (actions) => actions.choose('correct'));
    press(view, (actions) => actions.step(60));
    press(view, (actions) => actions.set());
    expect(correcting(view).time).toBe('0:01');
    await flush();
    expect(await sent(fakes)).toEqual([]);
  });
});
