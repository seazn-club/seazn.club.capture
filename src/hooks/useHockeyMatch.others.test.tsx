import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Q1,
  STARTED,
  advance,
  goalBy,
  home,
  ledger,
  opened,
  sent,
} from '@/hooks/useHockeyMatch.testkit';
import {
  P,
  T0,
  backOnline,
  column,
  elsewhere,
  flush,
  lines,
  more,
  pad,
  pick,
  press,
  wait,
  type Match,
} from '@/hooks/usePeriodMatch.testkit';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakeHockeyPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';

// The field hockey match hook (S2-8 plan Task 7): another phone, the reconnect question and a Start accepted late, over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges with the engine alone. Copy is keys here (the screen draws the
// words); every expectation is a literal from the design (§6) and the plan's rulings.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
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
