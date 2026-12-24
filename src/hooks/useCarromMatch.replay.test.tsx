import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PadSide } from '@/domain/scoring/padView';
import {
  boardOf,
  flush,
  more,
  opened,
  pad,
  pick,
  press,
  say,
  sent,
  square,
  T0,
  wait,
  type Match,
} from '@/hooks/useCarromMatch.testkit';
import {
  AWAY_ENTRANT,
  CLUB29_CFG,
  doublesSeed,
  HOME_ENTRANT,
  singlesSeed,
} from '@/services/fakeCarromPad';

// Two whole matches through the pad's own actions (S2-9 plan Task 8 Step 2), every append judged by the fake server with the
// engine alone. The scores, the breaks and the ledger are worked out by hand from the plan, never by the code under test.

const REPLAY_TIMEOUT = 120_000;
const H = HOME_ENTRANT;
const A = AWAY_ENTRANT;

const scoreOf = (view: Match) => pad(view).board.columns.map((column) => Number(column.score));
const breaksOf = (view: Match): PadSide | null =>
  pad(view).board.columns.find((column) => column.breaks)?.side ?? null;
const placeOf = (view: Match) => say(pad(view).board.bar?.place);

/** What each queen row says the board would score, in the rows' order. */
function rowsOf(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'step' || sheet.sheet.kind !== 'choices') throw new Error('no queen step');
  return sheet.sheet.options.map((option) => say(option.sideNote));
}

async function start(view: Match) {
  press(view, (actions) => actions.pickServer('first'));
  await flush();
  press(view, (actions) => actions.start());
  await flush();
  await wait(1_000);
}

/** One board, by hand: who breaks, who won it with how many coins left, what the three rows say, the score it leaves. */
type Board = {
  readonly breaks: PadSide;
  readonly winner: PadSide;
  readonly coins: number;
  readonly queen: 'winner' | 'nobody';
  readonly rows: readonly [string, string, string];
  readonly score: readonly [number, number];
};

async function play(view: Match, board: Board) {
  expect(breaksOf(view)).toBe(board.breaks);
  await square(view, board.winner, String(board.coins));
  expect(rowsOf(view)).toEqual(board.rows);
  await pick(view, board.queen);
  await wait(1_000);
  expect(scoreOf(view)).toEqual(board.score);
}

const withQueen = (coins: number): Board['rows'] => [
  `+5 · board scores ${coins + 5}`,
  `board scores ${coins}`,
  `board scores ${coins}`,
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

it(
  'Club 29 singles, two games: the score, the break and the queen after every board, the title and the ledger',
  async () => {
    const seed = singlesSeed();
    const { fakes, view } = await opened(seed);
    await start(view);
    const [first, second] = ['first', 'second'] as const;
    const game1: readonly Board[] = [
      {
        breaks: first,
        winner: first,
        coins: 4,
        queen: 'winner',
        rows: withQueen(4),
        score: [9, 0],
      },
      {
        breaks: second,
        winner: second,
        coins: 6,
        queen: 'winner',
        rows: withQueen(6),
        score: [9, 11],
      },
      {
        breaks: first,
        winner: first,
        coins: 7,
        queen: 'nobody',
        rows: withQueen(7),
        score: [16, 11],
      },
      {
        breaks: second,
        winner: second,
        coins: 1,
        queen: 'winner',
        rows: withQueen(1),
        score: [16, 17],
      },
      {
        breaks: first,
        winner: first,
        coins: 8,
        queen: 'winner',
        rows: withQueen(8),
        score: [0, 0],
      },
    ];
    for (const board of game1) await play(view, board);
    expect(placeOf(view)).toBe('Game 2 · Board 1');
    expect(pad(view).board.columns.map((column) => column.games)).toEqual(['(1)', '(0)']);
    // At 24 and over the queen is worth nothing: the last board is played at 27.
    const game2: readonly Board[] = [
      {
        breaks: second,
        winner: second,
        coins: 7,
        queen: 'winner',
        rows: withQueen(7),
        score: [0, 12],
      },
      {
        breaks: first,
        winner: first,
        coins: 9,
        queen: 'winner',
        rows: withQueen(9),
        score: [14, 12],
      },
      {
        breaks: second,
        winner: first,
        coins: 5,
        queen: 'winner',
        rows: withQueen(5),
        score: [24, 12],
      },
      {
        breaks: first,
        winner: first,
        coins: 3,
        queen: 'winner',
        rows: ['board scores 3', 'board scores 3', 'board scores 3'],
        score: [27, 12],
      },
    ];
    for (const board of game2) await play(view, board);
    expect(pad(view).over).toBe(false);
    await more(view, 'add.first', '2', 'due_coins');
    await wait(1_000);
    expect(pad(view).over).toBe(true);
    const { card } = pad(view).view;
    expect(card?.kind === 'resultRecorded' && say(card.title)).toBe('Meena Arora won 2–0');
    expect(await sent(fakes, seed)).toEqual([
      { type: 'carrom.toss', payload: { firstBreak: H } },
      { type: 'core.start', payload: {} },
      boardOf(H, 4, H),
      boardOf(A, 6, A),
      boardOf(H, 7),
      boardOf(A, 1, A),
      boardOf(H, 8, H),
      boardOf(A, 7, A),
      boardOf(H, 9, H),
      boardOf(H, 5, H),
      boardOf(H, 3, H),
      { type: 'carrom.game.adjust', payload: { entrantId: H, delta: 2, reason: 'due_coins' } },
    ]);
  },
  REPLAY_TIMEOUT,
);

it(
  'doubles with drawn games on: a drawn game and one each end the match drawn',
  async () => {
    const cfg = { ...CLUB29_CFG, maxBoards: 2, tieBoard: 'draw' };
    const seed = doublesSeed({ cfg });
    const { fakes, view } = await opened(seed);
    await start(view);
    await square(view, 'first', '4', 'nobody');
    await square(view, 'second', '4', 'nobody');
    expect(placeOf(view)).toBe('Game 2 · Board 1');
    await square(view, 'first', '4', 'nobody');
    await square(view, 'first', '3', 'nobody');
    await square(view, 'second', '5', 'nobody');
    await square(view, 'second', '2', 'nobody');
    await wait(1_000);
    expect(pad(view).over).toBe(true);
    const { card } = pad(view).view;
    expect(card?.kind === 'resultRecorded' && say(card.title)).toBe('Match drawn 1–1');
    expect(await sent(fakes, seed)).toEqual([
      { type: 'carrom.toss', payload: { firstBreak: H } },
      { type: 'core.start', payload: {} },
      boardOf(H, 4),
      boardOf(A, 4),
      boardOf(H, 4),
      boardOf(H, 3),
      boardOf(A, 5),
      boardOf(A, 2),
    ]);
  },
  REPLAY_TIMEOUT,
);
