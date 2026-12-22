import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_TIME,
  LINK,
  LIVE,
  NOT_STARTED,
  P,
  PUSH_BACK,
  START,
  STARTED,
  T0,
  advance,
  away,
  backOnline,
  column,
  correcting,
  elsewhere,
  flush,
  home,
  ledger,
  lines,
  more,
  moreRows,
  openCorrect,
  opened,
  pad,
  pick,
  press,
  sent,
  stepOf,
  typesOf,
  wait,
  type Match,
} from '@/hooks/useHockeyMatch.testkit';
import { AWAY_ENTRANT, HOME_ENTRANT, hockeySeed } from '@/services/fakeHockeyPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';
import { createFakePorts, readRecord, timerClock, type FakePorts } from '../../test/fakePorts';

// The field hockey match hook (S2-8 plan Task 7): what the pad screen is drawn from, over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges with the engine alone. Copy is keys here (the screen draws the
// words); every expectation is a literal from the design (§6) and the plan's rulings.

const Q1 = (elapsed: number) => ({ period: 'Q1', elapsed });
const goalBy = (by: string, more_: Readonly<Record<string, unknown>> = {}): FakeSeedEvent => ({
  type: 'hockey.goal',
  payload: { by, kind: 'fg', ...more_ },
});
const green = (person?: string): FakeSeedEvent => ({
  type: 'hockey.suspension.start',
  payload: {
    by: HOME_ENTRANT,
    class: 'green',
    ...(person === undefined ? {} : { person }),
    at: Q1(0),
  },
});
/** The shoot-out, neither side having taken an attempt. */
const SHOOTOUT_CFG = { shootout: { attempts: 5, clockSeconds: 8 } };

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

/** The sheets a tap can be made from, and how a scorer opens each. */
const SHEETS: readonly (readonly [string, string, (view: Match) => Promise<void>])[] = [
  ['Goal', 'step', (view) => column(view, 'goal.first')],
  ['Card', 'step', (view) => column(view, 'suspension.second')],
  ['More', 'more', more],
  [
    'Shot',
    'step',
    async (view) => {
      await more(view);
      await pick(view, 'shot.first');
    },
  ],
  ['Correct', 'correct', openCorrect],
];

describe.each(SHEETS)('with %s open', (_name, kind, open) => {
  async function up() {
    const rig = await opened();
    await open(rig.view);
    expect(pad(rig.view).sheet?.kind).toBe(kind);
    return rig;
  }

  it.each<readonly [string, FakeSeedEvent]>([
    ['another link’s period end', advance('Q2', 'Q1', 900)],
    ['a forfeit', { type: 'core.forfeit', payload: { by: AWAY_ENTRANT, reason: 'disqualified' } }],
  ])('%s closes it and nothing is sent', async (_what, event) => {
    const { fakes, view } = await up();
    await elsewhere(fakes, event);
    expect(pad(view).sheet).toBeNull();
    press(view, (actions) => actions.choose('dontKnow'));
    press(view, (actions) => actions.set());
    await flush();
    await wait(2_000);
    expect(await sent(fakes)).toEqual([event]);
  });

  it('the app going to the background closes it', async () => {
    const { fakes, view } = await up();
    act(() => fakes.foreground.leave());
    expect(pad(view).sheet).toBeNull();
    act(() => fakes.foreground.fire());
    await flush();
    expect(await sent(fakes)).toEqual([]);
  });

  it('a dead link closes it', async () => {
    const { fakes, view } = await up();
    fakes.scoring.revoke();
    fakes.realtime.ping();
    await flush();
    await wait(16_000);
    expect(pad(view).view.card).toEqual({ kind: 'linkInvalid' });
    expect(pad(view).sheet).toBeNull();
  });

  it('Back and Cancel close it with nothing sent', async () => {
    const { fakes, view } = await up();
    act(() => void fakes.back.press());
    expect(pad(view).sheet).toBeNull();
    await wait(300);
    await open(view);
    await wait(300);
    press(view, (actions) => actions.cancelSheet());
    expect(pad(view).sheet).toBeNull();
    await flush();
    expect(await sent(fakes)).toEqual([]);
  });
});

it('an attempt taken on another phone closes this one’s sheet for it, and nothing is sent', async () => {
  const seed = hockeySeed({ cfg: SHOOTOUT_CFG, events: FULL_TIME });
  const { fakes, view } = await opened({ seed });
  await column(view, 'missed.first');
  expect(stepOf(view)?.ids).toContain('retake');
  const theirs = {
    type: 'hockey.shootout.attempt',
    payload: { by: HOME_ENTRANT, person: home(10), scored: true },
  };
  await elsewhere(fakes, theirs);
  expect(pad(view).sheet).toBeNull();
  press(view, (actions) => actions.choose('dontKnow'));
  await flush();
  expect(await sent(fakes, seed)).toEqual([theirs]);
});

it('a card that comes over the pad in the same period closes More, whose button it takes away', async () => {
  const { fakes, view } = await opened();
  fakes.scoring.goOffline(true);
  await column(view, 'corner.first');
  await wait();
  await more(view);
  expect(pad(view).sheet?.kind).toBe('more');
  // The server wants a newer app: the corner is refused and the match stands as it was.
  fakes.scoring.setEpochRequired(999);
  fakes.scoring.goOffline(false);
  fakes.realtime.ping();
  await flush();
  await wait(16_000);
  expect(pad(view).view.card?.kind).toBe('updateNeeded');
  expect(pad(view).display.enginePhase).toBe('Q1');
  expect(pad(view).sheet).toBeNull();
});

it('Match details closes with a dead link', async () => {
  const { fakes, view } = await opened();
  press(view, (actions) => actions.details());
  fakes.scoring.revoke();
  fakes.realtime.ping();
  await flush();
  await wait(16_000);
  expect(pad(view).view.card).toEqual({ kind: 'linkInvalid' });
  expect(pad(view).sheet).toBeNull();
});

it('a Set the match refuses is not said in the record', async () => {
  const { fakes, view } = await opened();
  await openCorrect(view);
  const { set } = pad(view).actions;
  fakes.scoring.revoke();
  fakes.realtime.ping();
  await flush();
  await wait(16_000);
  act(() => set());
  await flush();
  expect(lines(fakes, 'scoring.hockey.clock')).toEqual([]);
});

describe('the reconnect question', () => {
  it('a Discard in the bounce window of it appearing asks nothing', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await column(view, 'corner.first');
    await wait();
    fakes.scoring.addOtherScorerEvent('hockey.goal', goalBy(AWAY_ENTRANT).payload);
    fakes.scoring.goOffline(false);
    fakes.realtime.ping();
    await flush();
    expect(pad(view).sheet?.kind).toBe('ask');
    press(view, (actions) => actions.askDiscard());
    expect(pad(view).sheet?.kind).toBe('ask');
  });

  /** A corner recorded offline, a goal elsewhere meanwhile, `during` done, then the phone is back. */
  async function asked(during: (view: Match) => Promise<void>) {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await column(view, 'corner.first');
    await wait();
    await during(view);
    fakes.scoring.addOtherScorerEvent('hockey.goal', goalBy(AWAY_ENTRANT).payload);
    fakes.scoring.goOffline(false);
    fakes.realtime.ping();
    await flush();
    await wait(16_000);
    return { fakes, view };
  }

  it('stands over an open Goal sheet, which is gone once it is answered', async () => {
    const { fakes, view } = await asked((open) => column(open, 'goal.first'));
    expect(pad(view).sheet).toMatchObject({ kind: 'ask', ask: { foreign: 1, queued: 1 } });
    press(view, (actions) => actions.sendTaps());
    await flush();
    await wait(16_000);
    expect(pad(view).sheet).toBeNull();
    expect((await sent(fakes)).map(({ type }) => type)).toEqual([
      'hockey.goal',
      'hockey.set_piece',
    ]);
  });

  it('while it stands a Corner records nothing, and neither More nor Correct opens', async () => {
    const { view } = await asked(async () => undefined);
    await column(view, 'corner.second');
    expect(pad(view).sheet).toMatchObject({ kind: 'ask', ask: { queued: 1 } });
    await more(view);
    expect(pad(view).sheet).toMatchObject({ kind: 'ask', ask: { queued: 1 } });
  });

  it('Discard asks again, and its confirm deletes the corner', async () => {
    const { fakes, view } = await asked(async () => undefined);
    press(view, (actions) => actions.askDiscard());
    expect(pad(view).sheet?.kind).toBe('discard');
    press(view, (actions) => actions.confirmDiscard());
    expect(pad(view).sheet?.kind).toBe('discard');
    await wait(300);
    press(view, (actions) => actions.confirmDiscard());
    await flush();
    await wait(16_000);
    expect(pad(view).sheet).toBeNull();
    expect((await sent(fakes)).map(({ type }) => type)).toEqual(['hockey.goal']);
  });
});

describe('another phone’s clock and period over waiting taps', () => {
  it.each<readonly [string, FakeSeedEvent, Readonly<Record<string, unknown>>]>([
    ['Pause', { type: 'hockey.clock', payload: { running: false, at: Q1(5) } }, { at: Q1(30) }],
    [
      'Correct',
      { type: 'hockey.clock', payload: { running: true, at: Q1(300) } },
      // Raised to the newest stamp the ledger holds: the server takes no earlier one.
      { at: Q1(300) },
    ],
    // Q1 is over there, so the goal goes with no time rather than count in Q2.
    ['period end', advance('Q2', 'Q1', 0), {}],
  ])('%s: the waiting Start is withdrawn, the waiting goal is sent', async (_what, event, at) => {
    const { fakes, view } = await opened({ seed: STARTED });
    fakes.scoring.goOffline(true);
    press(view, (actions) => actions.clock());
    await flush();
    await wait(30_000);
    await column(view, 'goal.first');
    await pick(view, 'kind.fg');
    await pick(view, P(home(10)));
    await wait();
    fakes.scoring.addOtherScorerEvent(event.type, event.payload);
    await backOnline(fakes, view);
    expect(await sent(fakes, STARTED)).toEqual([
      event,
      goalBy(HOME_ENTRANT, { person: home(10), ...at }),
    ]);
    expect(pad(view).display.score).toEqual({ first: 1, second: 0 });
    expect(lines(fakes, 'scoring.hockey.clockTapWithdrawn').map((line) => line.fields)).toEqual([
      { phase: 'Q1' },
    ]);
    expect(lines(fakes, 'scoring.hockey.clock').map((line) => line.fields.action)).toEqual([
      'start',
    ]);
  });
});

describe('a Start accepted late', () => {
  async function late(ms: number, strict = false) {
    const { fakes, view } = await opened({ seed: STARTED, strict });
    fakes.scoring.rateLimit(ms);
    press(view, (actions) => actions.clock());
    await flush();
    await wait(30_000);
    const actions = lines(fakes, 'scoring.hockey.clock').map((line) => line.fields);
    return { sent: await sent(fakes, STARTED), actions };
  }

  it.each([false, true])(
    '5 s after its tap is followed by one resync (strict: %s)',
    async (strict) => {
      const answer = await late(5_000, strict);
      expect(answer.sent).toEqual([
        { type: 'hockey.clock', payload: { running: true, at: Q1(0) } },
        { type: 'hockey.clock', payload: { running: true, at: Q1(5) } },
      ]);
      expect(answer.actions).toEqual([
        { action: 'start', phase: 'Q1' },
        { action: 'resync', phase: 'Q1' },
      ]);
    },
  );

  it('2 s after its tap is followed by none', async () => {
    expect((await late(2_000)).sent).toHaveLength(1);
  });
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

it.each<readonly [string, (view: Match) => Promise<void>]>([
  ['a column', (view) => column(view, 'suspension.first')],
  [
    'More',
    async (view) => {
      await more(view);
      await pick(view, 'shot.first');
    },
  ],
])('a sheet that lists players, from %s, reads the team sheet again', async (_from, open) => {
  const { fakes, view } = await opened();
  await wait(16_000);
  const reads = vi.spyOn(fakes.scoring, 'bootstrap');
  await open(view);
  await flush();
  expect(reads).toHaveBeenCalledTimes(1);
  expect(reads.mock.calls[0]?.[0]).toEqual(LINK);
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
