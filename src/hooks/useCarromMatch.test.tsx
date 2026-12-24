import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PadSide } from '@/domain/scoring/padView';
import {
  boardOf,
  elsewhere,
  flush,
  LIVE,
  more,
  online,
  opened,
  pad,
  pick,
  press,
  queued,
  reopened,
  say,
  sent,
  square,
  START,
  stepOf,
  told,
  T0,
  TOSS_HOME,
  wait,
  warned,
  type Match,
} from '@/hooks/useCarromMatch.testkit';
import { AWAY_ENTRANT, HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';
import { readRecord, type FakePorts } from '../../test/fakePorts';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';

// Carrom's match hook (S2-9 plan Task 8). Every claim reads the server's ledger, the queue file or the session record.

const FRESH = singlesSeed();
const ONE_GAME_TO_5 = { gameTo: 5, bestOf: 1, queenCapAt: 5 };
const NOT_COUNTED = { kind: 'refusal', key: 'scoring.refusal.notCounted' };
const VOID_BOARD: FakeSeedEvent = { type: 'core.void', payload: { event_id: 'fake-event-3' } };
const AWAY_BOARD = boardOf(AWAY_ENTRANT, 2, AWAY_ENTRANT);

/** One touch now, inside whatever bounce window stands. */
const choose = (view: Match, id: string) => press(view, (actions) => actions.choose(id));
const tapSquare = (view: Match, side: PadSide = 'first') =>
  press(view, (actions) => actions.tapHalf(side));

async function begin(view: Match, side: PadSide = 'second') {
  press(view, (actions) => actions.pickServer(side));
  await flush();
  press(view, (actions) => actions.start());
  await flush();
  await wait(2_000);
}

async function undo(view: Match) {
  await wait();
  act(() => void pad(view).actions.undo());
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a square and More', () => {
  it('a square opens the coins sheet and records nothing; the coins and the queen make one board', async () => {
    const { fakes, view } = await opened();
    await square(view, 'second');
    expect(stepOf(view)).toEqual({
      title: 'scoring.carrom.sheet.boardTo',
      ids: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
    });
    await pick(view, '6');
    expect(stepOf(view)).toEqual({
      title: 'scoring.carrom.sheet.whoQueen',
      ids: ['winner', 'opponent', 'nobody'],
    });
    expect(await sent(fakes)).toEqual([]);
    expect(queued(fakes)).toEqual([]);
    await pick(view, 'winner');
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([boardOf(AWAY_ENTRANT, 6, AWAY_ENTRANT)]);
    expect(pad(view).board.columns.map((column) => column.score)).toEqual(['4', '11']);
  });

  it('More, the points and why make one adjustment, and Nobody leaves the queen out', async () => {
    const { fakes, view } = await opened();
    await more(view, 'deduct.first', '3', 'foul');
    await square(view, 'first', '1', 'nobody');
    expect(await sent(fakes)).toEqual([
      {
        type: 'carrom.game.adjust',
        payload: { entrantId: HOME_ENTRANT, delta: -3, reason: 'foul' },
      },
      boardOf(HOME_ENTRANT, 1),
    ]);
  });

  it('Back goes a step back and closes from the first, and records nothing', async () => {
    const { fakes, view } = await opened();
    await more(view, 'add.second', '5');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.why');
    act(() => void fakes.back.press());
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.add');
    act(() => void fakes.back.press());
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.more');
    act(() => void fakes.back.press());
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([]);
  });

  it('a tool the pad does not have opens nothing', async () => {
    const { view } = await opened();
    press(view, (actions) => actions.tool('other'));
    expect(pad(view).sheet).toBeNull();
  });

  it('no sheet opens before the start, nor once the match is over', async () => {
    const before = await opened(FRESH);
    await square(before.view, 'first');
    expect(pad(before.view).sheet).toBeNull();
    await more(before.view);
    expect(pad(before.view).sheet).toBeNull();
    const over = singlesSeed({
      cfg: ONE_GAME_TO_5,
      events: [START, boardOf(HOME_ENTRANT, 9)],
    });
    const after = await opened(over);
    expect(pad(after.view).over).toBe(true);
    await square(after.view, 'first');
    await more(after.view);
    expect(pad(after.view).sheet).toBeNull();
  });
});

describe('a second call', () => {
  it('two touches 100 ms apart on a square open one coins sheet and pick no coin', async () => {
    const { fakes, view } = await opened();
    tapSquare(view);
    await wait(100);
    // The second touch may reach the square again, or the key the sheet drew under the finger.
    tapSquare(view, 'second');
    choose(view, '4');
    await flush();
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.boardTo');
    await pick(view, '4');
    await pick(view, 'nobody');
    expect(await sent(fakes)).toEqual([boardOf(HOME_ENTRANT, 4)]);
  });

  it('two touches on a coin key pick no queen row', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first', '4');
    await wait(100);
    choose(view, 'winner');
    await flush();
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    expect(await sent(fakes)).toEqual([]);
  });

  it('two coin keys touched before the queen step is drawn: the first counts', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first');
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('4');
      actions.choose('6');
    });
    await pick(view, 'nobody');
    expect(await sent(fakes)).toEqual([boardOf(HOME_ENTRANT, 4)]);
  });

  it('two touches on a queen row record one board, and open nothing beneath', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first', '4');
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('winner');
      actions.choose('winner');
    });
    await wait(100);
    tapSquare(view, 'second');
    press(view, (now) => now.tool('more'));
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([boardOf(HOME_ENTRANT, 4, HOME_ENTRANT)]);
  });

  it('two touches on a reason record one adjustment', async () => {
    const { fakes, view } = await opened();
    await more(view, 'add.first', '2');
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('due_coins');
      actions.choose('due_coins');
    });
    await flush();
    expect(await sent(fakes)).toEqual([
      {
        type: 'carrom.game.adjust',
        payload: { entrantId: HOME_ENTRANT, delta: 2, reason: 'due_coins' },
      },
    ]);
  });

  it('Start match twice sends one toss and one start, in that order', async () => {
    const { fakes, view } = await opened(FRESH);
    press(view, (actions) => actions.pickServer('second'));
    await flush();
    const { actions } = pad(view);
    act(() => {
      actions.start();
      actions.start();
    });
    await wait(1_000);
    expect(await sent(fakes, FRESH)).toEqual([
      { type: 'carrom.toss', payload: { firstBreak: AWAY_ENTRANT } },
      { type: 'core.start', payload: {} },
    ]);
  });

  it('a touch on the dim in the window of the sheet appearing leaves it; a later one closes it and opens nothing beneath', async () => {
    const { view } = await opened();
    tapSquare(view);
    await wait(100);
    press(view, (actions) => actions.cancel());
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.boardTo');
    await wait();
    press(view, (actions) => actions.cancel());
    expect(pad(view).sheet).toBeNull();
    await wait(100);
    press(view, (actions) => actions.tool('more'));
    expect(pad(view).sheet).toBeNull();
  });
});

/** Each step open, and its title. */
const STEPS: readonly (readonly [string, string, (view: Match) => Promise<void>])[] = [
  ['coins', 'scoring.carrom.sheet.boardTo', (view) => square(view, 'first')],
  ['queen', 'scoring.carrom.sheet.whoQueen', (view) => square(view, 'first', '4')],
  ['more', 'scoring.carrom.sheet.more', (view) => more(view)],
  ['points', 'scoring.carrom.sheet.add', (view) => more(view, 'add.first')],
  ['why', 'scoring.carrom.sheet.why', (view) => more(view, 'add.first', '2')],
];

// `sheet` is not on the record's allow-list, so the record itself reads `***` there: the claim is what the hook logs.
const dropped = (fakes: FakePorts) => warned(fakes, 'scoring.sheet-dropped');

describe('the match moves on under an open sheet (ruling 306)', () => {
  const moves = [
    ['another link’s board', AWAY_BOARD],
    ['another link’s Undo', VOID_BOARD],
  ] as const;
  const cases = STEPS.flatMap(([step, title, open]) =>
    moves.map(([name, event]) => ({ step, title, open, name, event })),
  );

  it.each(cases)('$name closes the $step step: nothing sent, said once', async (one) => {
    const { fakes, view } = await opened();
    await one.open(view);
    expect(stepOf(view)?.title).toBe(one.title);
    await elsewhere(fakes, one.event);
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toEqual(NOT_COUNTED);
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', sheet: one.step }]);
    await wait(16_000);
    expect(await sent(fakes)).toEqual([{ type: one.event.type, payload: one.event.payload }]);
    expect(queued(fakes)).toEqual([]);
  });

  it('a touch on the step drawn before the move sends nothing', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first', '4');
    await wait();
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    const stale = pad(view).actions;
    await elsewhere(fakes, AWAY_BOARD);
    act(() => stale.choose('winner'));
    await flush();
    expect(await sent(fakes)).toEqual([{ ...AWAY_BOARD }]);
  });

  it('History and Match details stay open', async () => {
    const { fakes, view } = await opened();
    press(view, (actions) => actions.history());
    await elsewhere(fakes, AWAY_BOARD);
    const { sheet } = pad(view);
    expect(sheet?.kind).toBe('history');
    expect(sheet?.kind === 'history' && sheet.groups.flatMap((group) => group.rows)).toHaveLength(
      4,
    );
    await wait();
    press(view, (actions) => actions.dismiss());
    press(view, (actions) => actions.details());
    await elsewhere(fakes, boardOf(HOME_ENTRANT, 1));
    expect(pad(view).sheet?.kind).toBe('details');
    expect(dropped(fakes)).toEqual([]);
  });

  it('this phone’s previous board accepted while the queen sheet is open: it stays, and its choice records', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await square(view, 'second', '2', 'winner');
    expect(queued(fakes)).toHaveLength(1);
    await square(view, 'first', '3');
    await online(fakes);
    expect(queued(fakes)).toEqual([]);
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    await pick(view, 'nobody');
    expect(await sent(fakes)).toEqual([AWAY_BOARD, boardOf(HOME_ENTRANT, 3)]);
    expect(dropped(fakes)).toEqual([]);
  });

  // While its answer is out, the board and the Undo waiting on it are left out of the fold; the answer brings both in.
  it('this phone’s own Undo of a board whose answer was lost leaves the next sheet open, and its choice records', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.dropNextAnswer();
    await square(view, 'second', '2', 'winner');
    await undo(view);
    await square(view, 'first', '3');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    expect(await sent(fakes)).toEqual([AWAY_BOARD]);
    await wait(16_000);
    expect(queued(fakes)).toEqual([]);
    expect(dropped(fakes)).toEqual([]);
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    await pick(view, 'nobody');
    expect(await sent(fakes)).toEqual([
      AWAY_BOARD,
      { type: 'core.void', payload: { event_id: 'fake-event-4' } },
      boardOf(HOME_ENTRANT, 3),
    ]);
  });

  // The bare count of events hides this one: the console's Undo of the first board comes in as the deduction it makes illegal
  // goes out of the queue. An Undo raises no question, so nothing else closes the sheet.
  it('a move that drops a queued tap of this phone’s closes the sheet too', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await more(view, 'add.second', '1', 'other');
    await more(view, 'deduct.first', '4', 'foul');
    expect(queued(fakes)).toHaveLength(2);
    await square(view, 'first');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.boardTo');
    fakes.scoring.addConsoleEvent(VOID_BOARD.type, VOID_BOARD.payload);
    await online(fakes);
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toEqual(NOT_COUNTED);
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', sheet: 'coins' }]);
    expect(await sent(fakes)).toEqual([
      VOID_BOARD,
      {
        type: 'carrom.game.adjust',
        payload: { entrantId: AWAY_ENTRANT, delta: 1, reason: 'other' },
      },
    ]);
  });

  it('a queued tap of this phone’s that the server refuses closes the sheet, with no other scorer’s event', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await more(view, 'deduct.first', '4', 'foul');
    await square(view, 'first');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.boardTo');
    vi.spyOn(fakes.scoring, 'append').mockResolvedValueOnce({
      kind: 'refused',
      status: 422,
      code: 'WRONG_PHASE',
    });
    await online(fakes);
    expect(queued(fakes)).toEqual([]);
    expect(await sent(fakes)).toEqual([]);
    expect(pad(view).sheet).toBeNull();
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', sheet: 'coins' }]);
  });
});

describe('the toss', () => {
  it('waits for the pick, and the side picked breaks first', async () => {
    const { fakes, view } = await opened(FRESH);
    expect(pad(view).view.start?.needsToss).toBe(true);
    press(view, (actions) => actions.start());
    await flush();
    expect(await sent(fakes, FRESH)).toEqual([]);
    await begin(view, 'second');
    expect(pad(view).board.columns.map((column) => column.breaks)).toEqual([false, true]);
  });

  it('the console’s toss is not asked again, and stays when this phone’s start is undone', async () => {
    const seed = singlesSeed({ events: [TOSS_HOME] });
    const { fakes, view } = await opened(seed);
    expect(pad(view).view.start?.needsToss).toBe(false);
    press(view, (actions) => actions.start());
    await wait(2_000);
    expect(await sent(fakes, seed)).toEqual([{ type: 'core.start', payload: {} }]);
    await undo(view);
    await wait(5_000);
    expect(await sent(fakes, seed)).toEqual([
      { type: 'core.start', payload: {} },
      { type: 'core.void', payload: { event_id: 'fake-event-2' } },
    ]);
    expect(pad(view).view.start?.needsToss).toBe(false);
  });

  it('an Undo of a board owes the toss nothing: it stands when the organiser later voids the start', async () => {
    const { fakes, view } = await opened(FRESH);
    await begin(view);
    await square(view, 'first', '4', 'nobody');
    await wait(1_000);
    await undo(view);
    await wait(2_000);
    await elsewhere(fakes, { type: 'core.void', payload: { event_id: 'fake-event-2' } });
    await wait(2_000);
    expect(pad(view).view.start?.needsToss).toBe(false);
    expect(await sent(fakes, FRESH)).toHaveLength(5);
    expect(queued(fakes, FRESH)).toEqual([]);
  });

  it('this phone’s own toss goes with its start, and the question is asked again', async () => {
    const { fakes, view } = await opened(FRESH);
    await begin(view);
    await undo(view);
    await wait(5_000);
    expect(await sent(fakes, FRESH)).toEqual([
      { type: 'carrom.toss', payload: { firstBreak: AWAY_ENTRANT } },
      { type: 'core.start', payload: {} },
      { type: 'core.void', payload: { event_id: 'fake-event-2' } },
      { type: 'core.void', payload: { event_id: 'fake-event-1' } },
    ]);
    expect(pad(view).view.start?.needsToss).toBe(true);
    expect(pad(view).toss).toBeNull();
  });
});

describe('an interruption', () => {
  it('killed between the toss and the start, opened again: the toss stands and Start match is ready', async () => {
    const { fakes, view } = await opened(FRESH);
    fakes.scoring.goOffline(true);
    press(view, (actions) => actions.pickServer('second'));
    await flush();
    press(view, (actions) => actions.start());
    await flush();
    view.unmount();
    // The app died as the toss's save landed and before the start's did: the disk holds the toss alone.
    const name = `${FRESH.fixtureId}.json`;
    const disk = JSON.parse(fakes.queueFiles.files.get(name) ?? '') as { pending: unknown[] };
    fakes.queueFiles.files.set(
      name,
      JSON.stringify({ ...disk, pending: disk.pending.slice(0, 1) }),
    );
    expect(queued(fakes, FRESH).map(({ type }) => type)).toEqual(['carrom.toss']);
    fakes.scoring.goOffline(false);
    const again = await reopened(fakes, view, FRESH);
    expect(pad(again).view.start?.needsToss).toBe(false);
    press(again, (actions) => actions.start());
    await wait(2_000);
    expect(await sent(fakes, FRESH)).toEqual([
      { type: 'carrom.toss', payload: { firstBreak: AWAY_ENTRANT } },
      { type: 'core.start', payload: {} },
    ]);
  });

  it('three boards offline, killed and opened again, are sent once each', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await square(view, 'first', '1', 'nobody');
    await square(view, 'second', '2', 'winner');
    await square(view, 'first', '3', 'opponent');
    const again = await reopened(fakes, view, LIVE);
    expect(queued(fakes)).toHaveLength(3);
    await online(fakes);
    expect(await sent(fakes)).toEqual([
      boardOf(HOME_ENTRANT, 1),
      AWAY_BOARD,
      boardOf(HOME_ENTRANT, 3, AWAY_ENTRANT),
    ]);
    expect(queued(fakes)).toEqual([]);
    expect(pad(again).sheet).toBeNull();
  });

  it('a second scorer’s same board while this phone is offline: the question stands before anything is sent', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await square(view, 'second', '2', 'winner');
    await square(view, 'first', '3');
    await wait(5_000);
    fakes.scoring.addOtherScorerEvent(AWAY_BOARD.type, AWAY_BOARD.payload);
    fakes.scoring.goOffline(false);
    await told(fakes);
    // A touch as the question appears is no answer to it.
    press(view, (actions) => actions.askDiscard());
    expect(pad(view).sheet?.kind).toBe('ask');
    await wait(16_000);
    expect(await sent(fakes)).toEqual([AWAY_BOARD]);
    press(view, (actions) => actions.askDiscard());
    expect(pad(view).sheet?.kind).toBe('discard');
    await wait();
    press(view, (actions) => actions.confirmDiscard());
    await wait(16_000);
    expect(pad(view).sheet).toBeNull();
    expect(queued(fakes)).toEqual([]);
    expect(await sent(fakes)).toEqual([AWAY_BOARD]);
  });

  it('the app going to the background closes the sheet with no event', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first', '4');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    act(() => fakes.foreground.leave());
    act(() => fakes.foreground.fire());
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toBeNull();
    expect(await sent(fakes)).toEqual([]);
  });

  it('changed entrants close the sheet silently, with no event', async () => {
    const seed = singlesSeed({ events: [START] });
    const { fakes, view } = await opened(seed);
    await wait(16_000);
    await square(view, 'first', '4');
    expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
    const { home } = seed.sides;
    fakes.scoring.setSide('home', { ...home, entrantId: 'ent-new' });
    act(() => fakes.foreground.fire());
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(dropped(fakes)).toEqual([]);
    expect(await sent(fakes, seed)).toEqual([]);
  });
});

/** The organiser finalized it with nothing decided on the ledger: only the bootstrap's status says so, and play looks on. */
function finalizedInPlay({ scoring }: FakePorts) {
  const { bootstrap } = scoring;
  scoring.bootstrap = async (...asked) => {
    const answer = await bootstrap(...asked);
    if (answer.kind !== 'ok') return answer;
    return { kind: 'ok', bootstrap: { ...answer.bootstrap, status: 'finalized' } };
  };
}

describe('under a card the runtime puts up', () => {
  const cards = [
    ['a view-only', 'viewOnly', finalizedInPlay],
    ['a dead link’s', 'linkInvalid', (fakes: FakePorts) => fakes.scoring.revoke()],
  ] as const;

  it.each(cards)(
    '%s card: the sheet closes, the squares are off, and a tap opens nothing',
    async (_name, card, put) => {
      const { fakes, view } = await opened();
      await wait(16_000);
      await square(view, 'first', '4');
      expect(stepOf(view)?.title).toBe('scoring.carrom.sheet.whoQueen');
      put(fakes);
      act(() => fakes.foreground.fire());
      await flush();
      expect(pad(view).view.card?.kind).toBe(card);
      expect(pad(view).sheet).toBeNull();
      // Closed, not hidden: Back has nothing left to close.
      let handled = true;
      act(() => {
        handled = fakes.back.press();
      });
      expect(handled).toBe(false);
      expect(pad(view).board.columns.map((column) => column.enabled)).toEqual([false, false]);
      const { actions } = pad(view);
      act(() => actions.tapHalf('first'));
      await wait();
      act(() => actions.tool('more'));
      await flush();
      expect(pad(view).sheet).toBeNull();
      expect(queued(fakes)).toEqual([]);
    },
  );
});

it('History goes with a dead link, and stays under a view-only card', async () => {
  const dead = await opened();
  press(dead.view, (actions) => actions.history());
  dead.fakes.scoring.revoke();
  await told(dead.fakes);
  expect(pad(dead.view).view.card?.kind).toBe('linkInvalid');
  expect(pad(dead.view).sheet).toBeNull();
  const final = await opened();
  await wait(16_000);
  press(final.view, (actions) => actions.history());
  finalizedInPlay(final.fakes);
  act(() => final.fakes.foreground.fire());
  await flush();
  expect(pad(final.view).view.card?.kind).toBe('viewOnly');
  expect(pad(final.view).sheet?.kind).toBe('history');
});

describe('Undo', () => {
  it('waits 3 s after one Undo, then takes the next', async () => {
    const { fakes, view } = await opened();
    await square(view, 'first', '1', 'nobody');
    await square(view, 'second', '2', 'winner');
    await wait(1_000);
    const again = () => {
      const { cooldown } = view.result.current;
      act(() => cooldown.run(pad(view).actions.undo));
    };
    again();
    await flush();
    expect(view.result.current.cooldown.seconds).toBe(3);
    await wait(2_000);
    again();
    await flush();
    expect(await sent(fakes)).toHaveLength(3);
    await wait(1_100);
    expect(view.result.current.cooldown.seconds).toBe(0);
    again();
    await flush();
    await wait(1_000);
    expect((await sent(fakes)).slice(2)).toEqual([
      { type: 'core.void', payload: { event_id: 'fake-event-5' } },
      { type: 'core.void', payload: { event_id: 'fake-event-4' } },
    ]);
  });

  it('closes 45 s after the tap that decided the match', async () => {
    const seed = singlesSeed({ cfg: ONE_GAME_TO_5, events: [START] });
    const { fakes, view } = await opened(seed);
    await square(view, 'first', '5', 'nobody');
    expect(pad(view).over).toBe(true);
    expect(pad(view).view.card).toMatchObject({ kind: 'resultRecorded', undoLeft: 45 });
    expect(pad(view).view.lastTap?.undo).toBe(true);
    await wait(46_000);
    expect(pad(view).view.card).toMatchObject({ kind: 'resultRecorded', undoLeft: null });
    expect(pad(view).view.lastTap?.undo).toBe(false);
    expect(await sent(fakes, seed)).toHaveLength(1);
  });
});

it('no record line holds a name, an entrant id or the link’s token', async () => {
  const { fakes, view } = await opened(FRESH);
  await begin(view);
  await square(view, 'first', '4', 'winner');
  await more(view, 'add.second', '2', 'other');
  await square(view, 'second', '1');
  await elsewhere(fakes, boardOf(HOME_ENTRANT, 1));
  await undo(view);
  await wait(2_000);
  expect(dropped(fakes)).toHaveLength(1);
  const said = vi.mocked(fakes.ports.logger.warn).mock.calls;
  const record = JSON.stringify([readRecord(fakes.record), said]);
  for (const secret of ['Meena', 'Ravi', HOME_ENTRANT, AWAY_ENTRANT, FAKE_SCORING_SECRET]) {
    expect(record).not.toContain(secret);
  }
  expect(say(pad(view).view.lastTap?.text)).not.toBeNull();
});
