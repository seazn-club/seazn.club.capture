import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  add,
  choose,
  elsewhere,
  flush,
  lines,
  LIVE,
  more,
  online,
  opened,
  pad,
  press,
  queued,
  scored,
  scoreOf,
  sent,
  START,
  stepOf,
  T0,
  told,
  undo,
  voided,
  wait,
  type Match,
} from '@/hooks/useGenericMatch.testkit';
import { teamsSeed, WIN_LOSS_CFG } from '@/services/fakeGenericPad';
import type { FakePorts } from '../../test/fakePorts';

// Generic's open sheets when the match moves on, a card comes or the app leaves (S2-10 plan Task 8, ruling 344).

const NOT_COUNTED = { kind: 'refusal', key: 'scoring.refusal.notCounted' };
const AWAY_POINT = scored('second', 1);
/** A win/loss match with a web pad's 1–0 on its ledger: seq 2 is the point another link can take back. */
const WON_OR_LOST = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START, scored('first', 1)] });

/** The `kind` a dropped sheet's line names, from the record as it is written: the scrub masks no field of it. */
const dropped = (fakes: FakePorts) =>
  lines(fakes, 'scoring.sheet-dropped').map(({ fields }) => fields);

async function pickHome(view: Match) {
  await wait();
  press(view, (actions) => actions.pick('first'));
}

/** Each step open: what `stepOf` calls it, and what the pressing that would record does. */
const STEPS = [
  {
    step: 'more',
    seed: LIVE,
    named: 'scoring.generic.sheet.more',
    open: (view: Match) => more(view),
    act: (view: Match) => pad(view).actions.choose,
    id: 'off.first',
  },
  {
    step: 'final',
    seed: LIVE,
    named: 'final',
    open: (view: Match) => more(view, 'final'),
    act: (view: Match) => {
      const { saveFinal } = pad(view).actions;
      return () => saveFinal('42', '38');
    },
    id: '',
  },
  {
    step: 'confirm',
    seed: WON_OR_LOST,
    named: 'scoring.generic.confirm.won',
    open: pickHome,
    act: (view: Match) => pad(view).actions.choose,
    id: 'record',
  },
] as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the match moves on under an open sheet (ruling 344)', () => {
  const moves = [
    ['another link’s point', AWAY_POINT],
    ['another link’s Undo', voided(2)],
  ] as const;
  const cases = STEPS.flatMap((step) => moves.map(([name, event]) => ({ ...step, name, event })));

  it.each(cases)('$name closes the $step sheet: nothing sent, said once', async (one) => {
    const { fakes, view } = await opened(one.seed);
    await one.open(view);
    expect(stepOf(view)).toBe(one.named);
    await wait();
    const stale = one.act(view);
    await elsewhere(fakes, one.event);
    act(() => stale(one.id));
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toEqual(NOT_COUNTED);
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', kind: one.step }]);
    await wait(16_000);
    expect(await sent(fakes, one.seed)).toEqual([{ ...one.event }]);
    expect(queued(fakes, one.seed)).toEqual([]);
  });

  it('a queued point of this phone’s that the server refuses closes the sheet, with no other scorer’s event', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await add(view, 'first', 3);
    await more(view, 'final');
    vi.spyOn(fakes.scoring, 'append').mockResolvedValueOnce({
      kind: 'refused',
      status: 422,
      code: 'INVALID_EVENT',
    });
    await online(fakes);
    expect(pad(view).sheet).toBeNull();
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', kind: 'final' }]);
    expect(await sent(fakes)).toEqual([]);
  });

  // The console's Undo comes in as the −1 it makes illegal goes out of the queue: a bare count of the events is the same.
  it('a move that drops a queued tap of this phone’s in the same breath closes it too', async () => {
    const seed = teamsSeed({ events: [START, scored('first', 1)] });
    const { fakes, view } = await opened(seed);
    fakes.scoring.goOffline(true);
    await more(view, 'off.first');
    expect(queued(fakes, seed)).toEqual([scored('first', -1)]);
    await more(view);
    fakes.scoring.addConsoleEvent(voided(2).type, voided(2).payload);
    await online(fakes);
    expect(pad(view).sheet).toBeNull();
    expect(dropped(fakes)).toEqual([{ reason: 'moved-on', kind: 'more' }]);
    expect(await sent(fakes, seed)).toEqual([voided(2)]);
  });

  it('this phone’s own point accepted leaves it open, and its Save records', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await add(view, 'second', 2);
    await more(view, 'final');
    await online(fakes);
    expect(queued(fakes)).toEqual([]);
    expect(stepOf(view)).toBe('final');
    press(view, (actions) => actions.saveFinal('42', '38'));
    await wait(1_000);
    expect(await sent(fakes)).toEqual([
      scored('second', 2),
      { type: 'generic.result', payload: { p1Score: 42, p2Score: 38 } },
    ]);
    expect(dropped(fakes)).toEqual([]);
  });

  // While its answer is out, the point and the Undo waiting on it are left out of the fold; the answer brings both in.
  it('this phone’s own Undo of a point whose answer was lost leaves it open, and its row records', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.dropNextAnswer();
    await add(view, 'second', 2);
    await undo(view);
    await more(view);
    expect(await sent(fakes)).toEqual([scored('second', 2)]);
    await wait(16_000);
    expect(queued(fakes)).toEqual([]);
    expect(stepOf(view)).toBe('scoring.generic.sheet.more');
    await choose(view, 'off.first');
    await wait(1_000);
    expect(await sent(fakes)).toEqual([scored('second', 2), voided(4), scored('first', -1)]);
    expect(dropped(fakes)).toEqual([]);
  });

  it('History and Match details stay open', async () => {
    const { fakes, view } = await opened();
    press(view, (actions) => actions.history());
    await elsewhere(fakes, AWAY_POINT);
    const { sheet } = pad(view);
    expect(sheet?.kind === 'history' && sheet.groups.flatMap((group) => group.rows)).toHaveLength(
      4,
    );
    await wait();
    press(view, (actions) => actions.dismiss());
    press(view, (actions) => actions.details());
    await elsewhere(fakes, scored('first', 1));
    expect(pad(view).sheet?.kind).toBe('details');
    expect(dropped(fakes)).toEqual([]);
  });
});

describe('a sheet’s own way out', () => {
  it('Back goes from the typed score to More, and closes from the others, recording nothing', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    act(() => void fakes.back.press());
    expect(stepOf(view)).toBe('scoring.generic.sheet.more');
    act(() => void fakes.back.press());
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([]);
  });

  it('a touch on the dim as it appears leaves it; a later one closes it, and the next touch scores nothing', async () => {
    const { fakes, view } = await opened();
    await more(view);
    await wait(100);
    press(view, (actions) => actions.cancel());
    expect(stepOf(view)).toBe('scoring.generic.sheet.more');
    await wait();
    press(view, (actions) => actions.cancel());
    expect(pad(view).sheet).toBeNull();
    await wait(100);
    press(view, (actions) => actions.key('first', 3));
    press(view, (actions) => actions.tool('more'));
    await wait(1_000);
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([]);
  });

  it('two rows touched before the first has closed the sheet: the first counts, and nothing opens', async () => {
    const { fakes, view } = await opened();
    await more(view);
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('off.first');
      actions.choose('final');
    });
    await wait(1_000);
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([scored('first', -1)]);
  });

  it('two choices touched before the confirm is drawn: it asks about the first', async () => {
    const seed = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START] });
    const { fakes, view } = await opened(seed);
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.pick('first');
      actions.pick('draw');
    });
    expect(stepOf(view)).toBe('scoring.generic.confirm.won');
    expect(queued(fakes, seed)).toEqual([]);
  });

  it('More as it was drawn before another link took the start back opens nothing over the Start screen', async () => {
    const seed = teamsSeed({ events: [START] });
    const { fakes, view } = await opened(seed);
    const drawn = pad(view).actions.tool;
    await elsewhere(fakes, voided(1));
    act(() => drawn('more'));
    await flush();
    expect(pad(view).view.start).not.toBeNull();
    expect(pad(view).sheet).toBeNull();
  });

  it('two touches on Enter final score before it is drawn open it once', async () => {
    const { view } = await opened();
    await more(view);
    await wait();
    const { actions } = pad(view);
    act(() => {
      actions.choose('final');
      actions.choose('final');
    });
    expect(stepOf(view)).toBe('final');
  });
});

/** The organiser finalized it with nothing decided on the ledger: only the bootstrap's status says so. */
function finalizedInPlay({ scoring }: FakePorts) {
  const { bootstrap } = scoring;
  scoring.bootstrap = async (...asked) => {
    const answer = await bootstrap(...asked);
    if (answer.kind !== 'ok') return answer;
    return { kind: 'ok', bootstrap: { ...answer.bootstrap, status: 'finalized' } };
  };
}

describe('what closes a sheet silently, with no event', () => {
  const cards = [
    ['a view-only', 'viewOnly', finalizedInPlay],
    ['a dead link’s', 'linkInvalid', (fakes: FakePorts) => fakes.scoring.revoke()],
  ] as const;

  it.each(cards)('%s card, under which no key, tool or End records', async (_name, card, put) => {
    const { fakes, view } = await opened();
    await wait(16_000);
    await more(view, 'final');
    const before = pad(view).actions;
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
    act(() => before.tool('end'));
    await wait();
    press(view, (actions) => actions.key('first', 2));
    await more(view);
    expect(pad(view).sheet).toBeNull();
    expect(queued(fakes)).toEqual([]);
    expect(dropped(fakes)).toEqual([]);
  });

  it('the app going to the background', async () => {
    const { fakes, view } = await opened();
    await more(view, 'final');
    act(() => fakes.foreground.leave());
    act(() => fakes.foreground.fire());
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(pad(view).line).toBeNull();
    expect(await sent(fakes)).toEqual([]);
  });

  it('changed entrants', async () => {
    const seed = teamsSeed({ events: [START] });
    const { fakes, view } = await opened(seed);
    await wait(16_000);
    await more(view, 'final');
    expect(stepOf(view)).toBe('final');
    fakes.scoring.setSide('home', { ...seed.sides.home, entrantId: 'ent-new' });
    act(() => fakes.foreground.fire());
    await flush();
    expect(pad(view).sheet).toBeNull();
    expect(dropped(fakes)).toEqual([]);
    expect(await sent(fakes, seed)).toEqual([]);
  });
});

describe('the reconnect question over a sheet', () => {
  it('closes what it covers: History does not come back after the answer', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await add(view, 'first', 2);
    press(view, (actions) => actions.history());
    await wait(5_000);
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    await online(fakes);
    expect(pad(view).sheet?.kind).toBe('ask');
    press(view, (actions) => actions.sendTaps());
    await wait(16_000);
    expect(pad(view).sheet).toBeNull();
    expect(await sent(fakes)).toEqual([AWAY_POINT, scored('first', 2)]);
  });

  it('takes its place, and a touch as it appears is no answer', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await add(view, 'first', 2);
    press(view, (actions) => actions.history());
    await wait(5_000);
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    fakes.scoring.goOffline(false);
    await told(fakes);
    press(view, (actions) => actions.askDiscard());
    press(view, (actions) => actions.sendTaps());
    expect(pad(view).sheet?.kind).toBe('ask');
    await wait(16_000);
    expect(await sent(fakes)).toEqual([AWAY_POINT]);
    press(view, (actions) => actions.askDiscard());
    expect(pad(view).sheet?.kind).toBe('discard');
    await wait();
    press(view, (actions) => actions.confirmDiscard());
    await wait(16_000);
    expect(pad(view).sheet).toBeNull();
    expect(queued(fakes)).toEqual([]);
    expect(scoreOf(view)).toEqual([24, 22]);
  });
});

it('Send my taps counts once for two touches, clears an older refusal, and the next touch scores nothing', async () => {
  const { fakes, view } = await opened();
  const pressed = pad(view).actions.tool;
  fakes.scoring.goOffline(true);
  await add(view, 'first', 2);
  await wait();
  act(() => pressed('end'));
  expect(pad(view).line).toEqual({
    kind: 'refusal',
    key: 'scoring.generic.refusal.scoreChanged',
  });
  await wait(5_000);
  fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
  await online(fakes);
  expect(pad(view).sheet?.kind).toBe('ask');
  press(view, (actions) => actions.sendTaps());
  await flush();
  expect(pad(view).line).toBeNull();
  await wait(100);
  press(view, (actions) => actions.sendTaps());
  await flush();
  expect(pad(view).line).toEqual({ kind: 'note', key: 'scoring.pad.countedOnce' });
  press(view, (actions) => actions.tapHalf('first'));
  await wait(16_000);
  expect(await sent(fakes)).toEqual([AWAY_POINT, scored('first', 2)]);
});

it('History goes with a dead link', async () => {
  const { fakes, view } = await opened();
  press(view, (actions) => actions.history());
  expect(pad(view).sheet?.kind).toBe('history');
  fakes.scoring.revoke();
  await told(fakes);
  expect(pad(view).view.card?.kind).toBe('linkInvalid');
  expect(pad(view).sheet).toBeNull();
});

it('nothing of a pad that has gone still listens: its Back and its sheet went with it', async () => {
  const { fakes, view } = await opened();
  await more(view, 'final');
  const { tapHalf, choose: chosen } = pad(view).actions;
  view.unmount();
  await wait(1_000);
  expect(fakes.back.press()).toBe(false);
  fakes.foreground.leave();
  tapHalf('first');
  chosen('off.first');
  await flush();
  expect(queued(fakes)).toEqual([]);
  expect(await sent(fakes)).toEqual([]);
});
