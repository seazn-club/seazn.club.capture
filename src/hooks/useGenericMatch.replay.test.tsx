import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PadSide } from '@/domain/scoring/padView';
import {
  choose,
  end,
  flush,
  more,
  opened,
  pad,
  press,
  queued,
  say,
  scoreOf,
  sent,
  T0,
  wait,
  type Match,
} from '@/hooks/useGenericMatch.testkit';
import {
  AWAY_ENTRANT,
  HOME_ENTRANT,
  teamsSeed,
  WIN_LOSS_NO_DRAWS_CFG,
} from '@/services/fakeGenericPad';

// Whole matches through the pad's own actions (S2-10 plan Task 8 Step 2), every append judged by the fake server with the
// engine alone. The scores and the ledgers are worked out by hand from the plan, never by the code under test.

const REPLAY_TIMEOUT = 120_000;
const point = (by: string, points: number) => ({ type: 'generic.score', payload: { by, points } });
const START = { type: 'core.start', payload: {} };

const titleOf = (view: Match) => {
  const { card } = pad(view).view;
  return card?.kind === 'resultRecorded' ? say(card.title) : null;
};

async function start(view: Match) {
  press(view, (actions) => actions.start());
  await wait(1_000);
}

/** One touch: whose key, what it adds, and the score it leaves. */
type Touch = readonly [PadSide, number, readonly [number, number]];

/** Twenty: the eight keys from the top, two rounds and a half. */
const TOUCHES: readonly Touch[] = [
  ['first', 1, [1, 0]],
  ['first', 2, [3, 0]],
  ['first', 3, [6, 0]],
  ['first', 5, [11, 0]],
  ['second', 1, [11, 1]],
  ['second', 2, [11, 3]],
  ['second', 3, [11, 6]],
  ['second', 5, [11, 11]],
  ['first', 1, [12, 11]],
  ['first', 2, [14, 11]],
  ['first', 3, [17, 11]],
  ['first', 5, [22, 11]],
  ['second', 1, [22, 12]],
  ['second', 2, [22, 14]],
  ['second', 3, [22, 17]],
  ['second', 5, [22, 22]],
  ['first', 1, [23, 22]],
  ['first', 2, [25, 22]],
  ['first', 3, [28, 22]],
  ['first', 5, [33, 22]],
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

it(
  'twenty taps 60 ms apart, two taken off, a last five and End match',
  async () => {
    const seed = teamsSeed();
    const { fakes, view } = await opened(seed);
    await start(view);
    for (const [side, points, score] of TOUCHES) {
      press(view, (actions) => (points === 1 ? actions.tapHalf(side) : actions.key(side, points)));
      await wait(60);
      expect(scoreOf(view)).toEqual(score);
    }
    await more(view, 'off.first');
    expect(scoreOf(view)).toEqual([32, 22]);
    await more(view, 'off.first');
    expect(scoreOf(view)).toEqual([31, 22]);
    await wait();
    press(view, (actions) => actions.key('second', 5));
    await flush();
    expect(scoreOf(view)).toEqual([31, 27]);
    expect(pad(view).over).toBe(false);
    await end(view);
    await wait(16_000);
    expect(pad(view).over).toBe(true);
    expect(say(pad(view).view.lastTap?.text)).toBe('Match ended · 31–27');
    expect(titleOf(view)).toBe('Northgate Raiders won 31–27');
    expect(queued(fakes, seed)).toEqual([]);
    const [H, A] = [HOME_ENTRANT, AWAY_ENTRANT];
    expect(await sent(fakes, seed)).toEqual([
      START,
      point(H, 1),
      point(H, 2),
      point(H, 3),
      point(H, 5),
      point(A, 1),
      point(A, 2),
      point(A, 3),
      point(A, 5),
      point(H, 1),
      point(H, 2),
      point(H, 3),
      point(H, 5),
      point(A, 1),
      point(A, 2),
      point(A, 3),
      point(A, 5),
      point(H, 1),
      point(H, 2),
      point(H, 3),
      point(H, 5),
      point(H, -1),
      point(H, -1),
      point(A, 5),
      { type: 'generic.result', payload: {} },
    ]);
  },
  REPLAY_TIMEOUT,
);

it('a match only won or lost, with no draws: two choices, and the winner recorded', async () => {
  const seed = teamsSeed({ cfg: WIN_LOSS_NO_DRAWS_CFG });
  const { fakes, view } = await opened(seed);
  await start(view);
  const { board } = pad(view);
  expect(board.mode === 'winLoss' && board.choices.map((each) => say(each.word))).toEqual([
    'Northgate Raiders won',
    'Riverside Bulls won',
  ]);
  press(view, (actions) => actions.pick('second'));
  await flush();
  const { sheet } = pad(view);
  expect(sheet?.kind === 'step' && sheet.sheet.kind === 'choices' && say(sheet.sheet.title)).toBe(
    'Record Riverside Bulls won?',
  );
  await choose(view, 'record');
  await wait(1_000);
  expect(titleOf(view)).toBe('Riverside Bulls won');
  expect(await sent(fakes, seed)).toEqual([
    START,
    { type: 'generic.result', payload: { winnerId: AWAY_ENTRANT } },
  ]);
});

it('a final score of 42–38 with no tally', async () => {
  const seed = teamsSeed();
  const { fakes, view } = await opened(seed);
  await start(view);
  await more(view, 'final');
  await wait();
  press(view, (actions) => actions.saveFinal('42', '38'));
  await wait(1_000);
  expect(titleOf(view)).toBe('Northgate Raiders won 42–38');
  expect(scoreOf(view)).toEqual([42, 38]);
  expect(await sent(fakes, seed)).toEqual([
    START,
    { type: 'generic.result', payload: { p1Score: 42, p2Score: 38 } },
  ]);
});
