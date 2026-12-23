import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_TIME,
  LIVE,
  NOT_STARTED,
  PUSH_BACK,
  Q1,
  SHOOTOUT_CFG,
  START,
  goalBy,
  green,
  home,
  ledger,
  opened,
  sent,
  typesOf,
} from '@/hooks/useHockeyMatch.testkit';
import {
  P,
  T0,
  column,
  flush,
  lines,
  more,
  moreRows,
  openCorrect,
  pad,
  pick,
  press,
  stepOf,
  wait,
} from '@/hooks/usePeriodMatch.testkit';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import { createFakePorts, readRecord, timerClock, type FakePorts } from '../../test/fakePorts';

// The field hockey match hook (S2-8 plan Task 7): what the pad screen is drawn from and its taps, over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges with the engine alone. Copy is keys here (the screen draws the
// words); every expectation is a literal from the design (§6) and the plan's rulings.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the start and the clock', () => {
  it('Start match needs no pick, then Start runs the clock from Q1 0:00, said in the record', async () => {
    const { fakes, view } = await opened({ seed: NOT_STARTED });
    expect(pad(view).toss).toBeNull();
    press(view, (actions) => actions.start());
    await flush();
    await wait();
    expect(pad(view).now.running).toBe(false);
    press(view, (actions) => actions.clock());
    await flush();
    expect(await sent(fakes, NOT_STARTED)).toEqual([
      START,
      { type: 'hockey.clock', payload: { running: true, at: Q1(0) } },
    ]);
    expect(pad(view).now.running).toBe(true);
    expect(lines(fakes, 'scoring.hockey.clock').map((line) => line.fields)).toEqual([
      { action: 'start', phase: 'Q1' },
    ]);
  });

  it('Pause stops the clock at the reading; a double tap on it is one Pause', async () => {
    const { fakes, view } = await opened();
    await wait(41_000);
    press(view, (actions) => actions.clock());
    press(view, (actions) => actions.clock());
    await flush();
    expect(await sent(fakes)).toEqual([
      { type: 'hockey.clock', payload: { running: false, at: Q1(42) } },
    ]);
    await wait(10_000);
    expect(pad(view).readingNow()).toBe(42);
    expect(pad(view).now.clockBar()).toMatchObject({ time: '0:42', action: { kind: 'resume' } });
    expect(lines(fakes, 'scoring.hockey.clock').map((line) => line.fields)).toEqual([
      { action: 'pause', phase: 'Q1' },
    ]);
  });

  it('a link that died refuses the clock and the record does not say it', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.revoke();
    await column(view, 'corner.first');
    await wait(1_000);
    expect(pad(view).view.card).toEqual({ kind: 'linkInvalid' });
    press(view, (actions) => actions.clock());
    // Past the clock's bounce window and End of period's 2 s off, so that only the match refuses it.
    await wait(2_300);
    press(view, (actions) => actions.tool('period'));
    await flush();
    expect(lines(fakes, 'scoring.hockey.clock')).toEqual([]);
    expect(lines(fakes, 'scoring.hockey.period')).toEqual([]);
  });
});

describe('a tap counts once', () => {
  it('a touch on the heels of a Cancel presses nothing under it', async () => {
    const { fakes, view } = await opened();
    await column(view, 'goal.first');
    press(view, (actions) => actions.cancelSheet());
    press(view, (actions) => actions.column('corner.first'));
    await flush();
    expect(await sent(fakes)).toEqual([]);
  });

  it('a double tap on Correct’s Set is one Correct, and presses nothing under it', async () => {
    const { fakes, view } = await opened();
    await openCorrect(view);
    const { set } = pad(view).actions;
    act(() => {
      set();
      set();
    });
    press(view, (actions) => actions.column('corner.first'));
    await flush();
    expect((await sent(fakes)).map(({ type }) => type)).toEqual(['hockey.clock']);
  });

  it('a double tap on Corner records one corner, at once', async () => {
    const { fakes, view } = await opened();
    await wait(4_000);
    press(view, (actions) => actions.column('corner.second'));
    press(view, (actions) => actions.column('corner.second'));
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([
      { type: 'hockey.set_piece', payload: { by: AWAY_ENTRANT, kind: 'pc', at: Q1(5) } },
    ]);
  });

  it('a double tap on Goal opens one sheet, and its second touch chooses nothing', async () => {
    const { fakes, view } = await opened();
    press(view, (actions) => actions.column('goal.first'));
    press(view, (actions) => actions.column('goal.first'));
    expect(stepOf(view)?.title).toBe('scoring.hockey.sheet.whichGoal');
    press(view, (actions) => actions.choose('kind.fg'));
    press(view, (actions) => actions.cancelSheet());
    expect(stepOf(view)?.title).toBe('scoring.hockey.sheet.whichGoal');
    expect(await sent(fakes)).toEqual([]);
  });

  it('a double tap on a kind moves one step: the row now under the finger is not chosen', async () => {
    const { fakes, view } = await opened();
    await column(view, 'goal.first');
    press(view, (actions) => actions.choose('kind.pc'));
    press(view, (actions) => actions.choose('dontKnow'));
    await flush();
    expect(stepOf(view)?.title).toBe('scoring.hockey.sheet.whoScored');
    expect(await sent(fakes)).toEqual([]);
  });

  it('a second tap on the last choice records once, stamped when Goal was pressed', async () => {
    const { fakes, view } = await opened();
    await wait(9_000);
    await column(view, 'goal.first');
    await wait(20_000);
    await pick(view, 'kind.pc');
    await wait(300);
    const { choose } = pad(view).actions;
    act(() => {
      choose(P(home(9)));
      choose(P(home(9)));
    });
    press(view, (actions) => actions.choose(P(home(9))));
    await flush();
    expect(await sent(fakes)).toEqual([
      goalBy(HOME_ENTRANT, { kind: 'pc', person: home(9), at: Q1(10) }),
    ]);
    expect(pad(view).sheet).toBeNull();
  });

  it('with no team sheet, a double tap on Scored records one attempt', async () => {
    const seed = hockeySeed({ sheet: 'none', cfg: SHOOTOUT_CFG, events: FULL_TIME });
    const { fakes, view } = await opened({ seed });
    press(view, (actions) => actions.column('scored.first'));
    press(view, (actions) => actions.column('scored.first'));
    await flush();
    expect(await sent(fakes, seed)).toEqual([
      { type: 'hockey.shootout.attempt', payload: { by: HOME_ENTRANT, scored: true } },
    ]);
  });

  it('two running greens with no name share a row: a quick second press ends one, not both', async () => {
    const seed = hockeySeed({ events: [START, PUSH_BACK, green(), green()] });
    const { fakes, view } = await opened({ seed });
    await more(view);
    const id = `end.first.green.`;
    expect(moreRows(view).map((row) => row.id)).toContain(id);
    const { choose } = pad(view).actions;
    act(() => {
      choose(id);
      choose(id);
    });
    press(view, (actions) => actions.choose(id));
    await flush();
    await wait(2_000);
    expect(await sent(fakes, seed)).toEqual([
      { type: 'hockey.suspension.end', payload: { by: HOME_ENTRANT, class: 'green', at: Q1(1) } },
    ]);
    expect(pad(view).now.marks('first').shown).toHaveLength(1);
  });
});

it('Undo takes back this phone’s last tap alone', async () => {
  const { fakes, view } = await opened();
  await column(view, 'corner.first');
  await wait(1_000);
  await column(view, 'corner.second');
  await wait(1_000);
  const last = (await ledger(fakes)).at(-1)!;
  press(view, (actions) => actions.undo());
  await flush();
  await wait(1_000);
  const voids = (await ledger(fakes)).filter((event) => event.type === 'core.void');
  expect(voids.map((event) => event.voids)).toEqual([last.id]);
});

it('History opens over the pad', async () => {
  const { view } = await opened();
  await column(view, 'corner.first');
  await wait(1_000);
  press(view, (actions) => actions.history());
  const { sheet } = pad(view);
  const rows = sheet?.kind === 'history' ? sheet.groups.flatMap((group) => group.rows) : [];
  expect(rows[0]?.said.key).toBe('scoring.hockey.last.setPiece');
});

// Privacy (design §7): a row's id holds a person's id, so neither may reach a line of the record.
it('no record line holds a player’s name or id, nor a row’s id', async () => {
  const fakes: FakePorts = createFakePorts({ clock: timerClock, scoringSeed: LIVE });
  const { view } = await opened({ fakes });
  await column(view, 'goal.first');
  await pick(view, 'kind.fg');
  await pick(view, P(home(15)));
  await wait();
  await column(view, 'suspension.first');
  await pick(view, 'class.green');
  await pick(view, P(home(15)));
  await pick(view, 'noReason');
  await wait();
  await more(view);
  await pick(view, `end.first.green.${home(15)}`);
  await wait();
  await openCorrect(view);
  press(view, (actions) => actions.set());
  await flush();
  await wait(2_000);
  press(view, (actions) => actions.tool('period'));
  await flush();
  expect((await typesOf(fakes)).slice(2)).toEqual([
    'hockey.goal',
    'hockey.suspension.start',
    'hockey.suspension.end',
    'hockey.clock',
    'hockey.period.advance',
  ]);
  const record = readRecord(fakes.record);
  expect(record.map((line) => line.event)).toContain('scoring.hockey.period');
  const text = JSON.stringify(record);
  // Okafor wears 15 (`fakeHockeyPad`).
  for (const secret of ['Okafor', home(15), HOME_ENTRANT, 'end.first', 'p.ent', 'kind.fg'])
    expect(text, secret).not.toContain(secret);
});
