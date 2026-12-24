import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { genericSport } from '@/domain/scoring/genericSport';
import {
  add,
  elsewhere,
  end,
  ENDED,
  flush,
  LIVE,
  more,
  opened,
  pad,
  playedTo,
  press,
  queued,
  say,
  scored,
  scoreOf,
  sent,
  START,
  stepOf,
  T0,
  undo,
  voided,
  wait,
  type Match,
} from '@/hooks/useGenericMatch.testkit';
import {
  AWAY_ENTRANT,
  HOME_ENTRANT,
  SCORE_NO_DRAWS_CFG,
  teamsSeed,
  WIN_LOSS_CFG,
} from '@/services/fakeGenericPad';
import { readRecord } from '../../test/fakePorts';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';

// Generic's match hook (S2-10 plan Task 8): the keys, the hold, the sheets' taps and Undo. Every claim reads the server's
// ledger, the queue file or the session record. Its results in trouble and its open sheets are in the two files beside it.

const FRESH = teamsSeed();
const ONCE = { kind: 'note', key: 'scoring.pad.countedOnce' };
const HOLD_AGAIN = { kind: 'refusal', key: 'scoring.generic.refusal.scoreChanged' };
const HOME_WON = { type: 'generic.result', payload: { winnerId: HOME_ENTRANT } };
const WON_OR_LOST = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START] });

const titleOf = (view: Match) => {
  const { card } = pad(view).view;
  return card?.kind === 'resultRecorded' ? say(card.title) : null;
};

/** Two touches 100 ms apart, the second on whatever the first left on screen. */
async function twice(view: Match, make: (view: Match) => void) {
  await wait();
  make(view);
  await wait(100);
  make(view);
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a key', () => {
  it('counts once for a second touch on it, and flashes its side once', async () => {
    const { fakes, view } = await opened();
    await twice(view, (now) => press(now, (actions) => actions.key('second', 2)));
    expect(pad(view).line).toEqual(ONCE);
    expect(pad(view).flash).toEqual({ side: 'second', seq: 1 });
    expect(await sent(fakes)).toEqual([scored('second', 2)]);
    expect(scoreOf(view)).toEqual([24, 23]);
  });

  it('counts again at once under another number, and on the other side', async () => {
    const { fakes, view } = await opened();
    await wait();
    press(view, (actions) => actions.key('first', 2));
    await wait(100);
    press(view, (actions) => actions.key('first', 3));
    await wait(100);
    press(view, (actions) => actions.tapHalf('first'));
    await wait(100);
    press(view, (actions) => actions.tapHalf('second'));
    await wait(1_000);
    expect(await sent(fakes)).toEqual([
      scored('first', 2),
      scored('first', 3),
      scored('first', 1),
      scored('second', 1),
    ]);
    expect(scoreOf(view)).toEqual([30, 22]);
    expect(pad(view).line).toBeNull();
  });
});

describe('Start match', () => {
  it('starts at once, with nothing to pick, and once for two touches, the second on a key', async () => {
    const { fakes, view } = await opened(FRESH);
    expect(pad(view).view.start?.needsToss).toBe(false);
    expect(pad(view).toss).toBeNull();
    const { actions } = pad(view);
    act(() => {
      actions.start();
      actions.start();
    });
    await wait(100);
    press(view, (now) => now.tapHalf('first'));
    await wait(1_000);
    expect(await sent(fakes, FRESH)).toEqual([START]);
    expect(scoreOf(view)).toEqual([0, 0]);
  });
});

describe('End match', () => {
  it('ends on the tally and once: a second touch neither ends again nor undoes', async () => {
    const { fakes, view } = await opened();
    await end(view);
    await wait(100);
    press(view, (actions) => actions.tool('end'));
    act(() => void pad(view).actions.undo());
    await wait(1_000);
    expect(await sent(fakes)).toEqual([ENDED]);
    expect(pad(view).over).toBe(true);
    expect(titleOf(view)).toBe('Northgate Raiders won 24–21');
  });

  it('held at 24–21 and let go after this phone’s own +1: nothing recorded, said, and held again it ends at 25–21', async () => {
    const { fakes, view } = await opened();
    const pressed = pad(view).actions.tool;
    await add(view, 'first');
    await wait(1_000);
    act(() => pressed('end'));
    await flush();
    expect(queued(fakes)).toEqual([]);
    expect(pad(view).line).toEqual(HOLD_AGAIN);
    expect(pad(view).over).toBe(false);
    await end(view);
    await wait(1_000);
    expect(await sent(fakes)).toEqual([scored('first', 1), ENDED]);
    expect(titleOf(view)).toBe('Northgate Raiders won 25–21');
  });

  it('held at 24–21 and let go after another link’s point: nothing recorded, said, and held again it ends at 24–22', async () => {
    const { fakes, view } = await opened();
    const pressed = pad(view).actions.tool;
    await elsewhere(fakes, scored('second', 1));
    act(() => pressed('end'));
    await flush();
    expect(queued(fakes)).toEqual([]);
    expect(pad(view).line).toEqual(HOLD_AGAIN);
    await end(view);
    await wait(1_000);
    expect(await sent(fakes)).toEqual([scored('second', 1), ENDED]);
    expect(titleOf(view)).toBe('Northgate Raiders won 24–22');
  });

  it('is off at a 0–0 the engine would take, and at a level score with no draws', async () => {
    const back = teamsSeed({ events: [START, scored('first', 1), scored('first', -1)] });
    const nil = await opened(back);
    await end(nil.view);
    const level = playedTo(24, 24, SCORE_NO_DRAWS_CFG);
    const tied = await opened(level);
    await end(tied.view);
    await wait(1_000);
    expect(await sent(nil.fakes, back)).toEqual([]);
    expect(await sent(tied.fakes, level)).toEqual([]);
    expect([pad(nil.view).line, pad(tied.view).line]).toEqual([null, null]);
  });
});

describe('More', () => {
  it('takes a point off once for two touches, and the second scores nothing beneath', async () => {
    const { fakes, view } = await opened();
    await more(view);
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('off.first');
      actions.choose('off.first');
    });
    await wait(100);
    press(view, (now) => now.key('first', 5));
    expect(pad(view).line).toEqual(ONCE);
    await wait(1_000);
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([scored('first', -1)]);
    expect(scoreOf(view)).toEqual([23, 21]);
  });

  it('saves a typed score once, and the second touch scores nothing beneath', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    expect(pad(view).sheet).toMatchObject({ kind: 'step', sheet: { initial: [24, 21] } });
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.saveFinal('42', '38');
      actions.saveFinal('42', '38');
    });
    await flush();
    expect(pad(view).line).toEqual(ONCE);
    await wait(100);
    press(view, (now) => now.tapHalf('second'));
    await wait(1_000);
    expect(await sent(fakes)).toEqual([
      { type: 'generic.result', payload: { p1Score: 42, p2Score: 38 } },
    ]);
    expect(titleOf(view)).toBe('Northgate Raiders won 42–38');
  });

  it('a Save the match refuses closes the sheet, so the line that says why is seen', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    await wait();
    vi.spyOn(genericSport, 'eventFor').mockReturnValueOnce(null);
    press(view, (actions) => actions.saveFinal('42', '38'));
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toEqual({ kind: 'refusal', key: 'scoring.refusal.notNow' });
    expect(queued(fakes)).toEqual([]);
  });

  it('a second touch on Enter final score saves nothing', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    await wait(100);
    press(view, (actions) => actions.saveFinal('24', '21'));
    await wait(1_000);
    expect(stepOf(view)).toBe('final');
    expect(await sent(fakes)).toEqual([]);
  });

  it.each([
    ['', '21'],
    ['24', '2.5'],
    ['-1', '21'],
    ['501', '21'],
    ['24', '501'],
    ['24', '24'],
  ])('a typed %j and %j record nothing, and the sheet stays', async (first, second) => {
    const seed = playedTo(24, 21, SCORE_NO_DRAWS_CFG);
    const { fakes, view } = await opened(seed);
    await more(view, 'final');
    await wait();
    press(view, (actions) => actions.saveFinal(first, second));
    await wait(1_000);
    expect(stepOf(view)).toBe('final');
    expect(await sent(fakes, seed)).toEqual([]);
    expect(pad(view).line).toBeNull();
  });

  it('says why a level score is no result where no draw is allowed, and says nothing where one is', async () => {
    const none = await opened(playedTo(24, 21, SCORE_NO_DRAWS_CFG));
    expect(say(pad(none.view).actions.finalRefusal(30, 30))).toBe(
      'Level · this match needs a winner',
    );
    expect(pad(none.view).actions.finalRefusal(30, 29)).toBeNull();
    const draws = await opened();
    expect(pad(draws.view).actions.finalRefusal(30, 30)).toBeNull();
  });

  it('a typed score saves nothing on a step that is not the typed score', async () => {
    const { fakes, view } = await opened();
    await more(view);
    await wait();
    press(view, (actions) => actions.saveFinal('42', '38'));
    await wait(1_000);
    expect(stepOf(view)).toBe('scoring.generic.sheet.more');
    expect(await sent(fakes)).toEqual([]);
  });

  it('is not there before the start, once over, or in a match only won or lost', async () => {
    const over = teamsSeed({ events: [...LIVE.events, ENDED] });
    for (const seed of [FRESH, over, WON_OR_LOST]) {
      const { fakes, view } = await opened(seed);
      await more(view);
      await end(view);
      expect(pad(view).sheet).toBeNull();
      expect(queued(fakes, seed)).toEqual([]);
      expect(await sent(fakes, seed)).toEqual([]);
    }
  });
});

describe('a match only won or lost', () => {
  it('asks before it records, once for two touches; Undo takes the result back', async () => {
    const { fakes, view } = await opened(WON_OR_LOST);
    await wait();
    press(view, (actions) => actions.pick('first'));
    expect(stepOf(view)).toBe('scoring.generic.confirm.won');
    // The second touch of a double tap on the choice lands on Record.
    await wait(100);
    press(view, (actions) => actions.choose('record'));
    await flush();
    expect(queued(fakes, WON_OR_LOST)).toEqual([]);
    expect(await sent(fakes, WON_OR_LOST)).toEqual([]);
    fakes.scoring.goOffline(true);
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('record');
      actions.choose('record');
    });
    await flush();
    expect(queued(fakes, WON_OR_LOST)).toEqual([HOME_WON]);
    expect(titleOf(view)).toBe('Northgate Raiders won');
    fakes.scoring.goOffline(false);
    await wait(16_000);
    expect(queued(fakes, WON_OR_LOST)).toEqual([]);
    expect(await sent(fakes, WON_OR_LOST)).toEqual([HOME_WON]);
    await undo(view);
    await wait(2_000);
    expect(await sent(fakes, WON_OR_LOST)).toEqual([HOME_WON, voided(2)]);
    expect(pad(view).over).toBe(false);
    expect(pad(view).board).toMatchObject({
      mode: 'winLoss',
      choices: [{ enabled: true }, { enabled: true }, { enabled: true }],
    });
  });

  it('a choice under the second touch of Cancel, and one a tally contradicts, open nothing', async () => {
    const { view } = await opened(WON_OR_LOST);
    await wait();
    press(view, (actions) => actions.pick('draw'));
    await wait();
    press(view, (actions) => actions.cancel());
    await wait(100);
    press(view, (actions) => actions.pick('first'));
    expect(pad(view).sheet).toBeNull();
    const ahead = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START, scored('first', 2)] });
    const led = await opened(ahead);
    press(led.view, (actions) => actions.pick('second'));
    expect(pad(led.view).sheet).toBeNull();
    press(led.view, (actions) => actions.pick('first'));
    expect(stepOf(led.view)).toBe('scoring.generic.confirm.won');
  });

  it('a pick opens nothing on the score pad', async () => {
    const { view } = await opened();
    press(view, (actions) => actions.pick('first'));
    expect(pad(view).sheet).toBeNull();
  });
});

describe('Undo', () => {
  it('waits 3 s after one Undo, then takes the next', async () => {
    const { fakes, view } = await opened();
    await add(view, 'first', 3);
    await add(view, 'second', 2);
    await wait(1_000);
    const again = async () => {
      const { cooldown } = view.result.current;
      act(() => cooldown.run(pad(view).actions.undo));
      await flush();
    };
    await again();
    expect(view.result.current.cooldown.seconds).toBe(3);
    await wait(2_000);
    await again();
    expect(await sent(fakes)).toHaveLength(3);
    await wait(1_100);
    expect(view.result.current.cooldown.seconds).toBe(0);
    await again();
    await wait(1_000);
    expect((await sent(fakes)).slice(2)).toEqual([voided(5), voided(4)]);
    expect(scoreOf(view)).toEqual([24, 21]);
  });

  it('takes a typed result back to the tally that stood before it (345)', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    await wait();
    press(view, (actions) => actions.saveFinal('42', '38'));
    await wait(5_000);
    expect(pad(view).over).toBe(true);
    await undo(view);
    await wait(1_000);
    expect(pad(view).over).toBe(false);
    expect(scoreOf(view)).toEqual([24, 21]);
    expect((await sent(fakes)).at(-1)).toEqual(voided(4));
  });

  it('closes 45 s after the End that decided the match', async () => {
    const { fakes, view } = await opened();
    await end(view);
    expect(pad(view).view.card).toMatchObject({ kind: 'resultRecorded', undoLeft: 45 });
    await wait(44_000);
    expect(pad(view).view.lastTap?.undo).toBe(true);
    await wait(2_000);
    expect(pad(view).view.card).toMatchObject({ kind: 'resultRecorded', undoLeft: null });
    expect(pad(view).view.lastTap?.undo).toBe(false);
    act(() => void pad(view).actions.undo());
    await wait(1_000);
    expect(await sent(fakes)).toEqual([ENDED]);
  });
});

describe('what a render keeps', () => {
  it('the board and the actions while nothing changes, and new actions once the score has', async () => {
    const { view } = await opened();
    await wait();
    const before = pad(view);
    view.rerender();
    expect(pad(view).board).toBe(before.board);
    expect(pad(view).actions).toBe(before.actions);
    await add(view, 'first');
    expect(pad(view).actions).not.toBe(before.actions);
  });
});

it('no record line holds a name, an entrant id or the link’s token', async () => {
  const { fakes, view } = await opened(FRESH);
  press(view, (actions) => actions.start());
  await wait(1_000);
  await add(view, 'first', 5);
  await more(view, 'off.first');
  await more(view);
  await elsewhere(fakes, scored('second', 1));
  await undo(view);
  await more(view, 'final');
  await wait();
  press(view, (actions) => actions.saveFinal('42', '38'));
  await wait(2_000);
  expect(pad(view).over).toBe(true);
  const said = vi.mocked(fakes.ports.logger.warn).mock.calls;
  expect(said).toHaveLength(1);
  const record = JSON.stringify([readRecord(fakes.record), said]);
  const people = ['Northgate', 'Riverside', 'Asha', 'Finn'];
  for (const secret of [...people, HOME_ENTRANT, AWAY_ENTRANT, FAKE_SCORING_SECRET]) {
    expect(record).not.toContain(secret);
  }
});
