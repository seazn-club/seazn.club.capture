import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoringHubOf } from '@/hooks/scoringHub';
import {
  add,
  choose,
  end,
  ENDED,
  killed,
  lines,
  LIVE,
  mount,
  online,
  opened,
  pad,
  playedTo,
  press,
  queued,
  say,
  scored,
  scoreOf,
  sendMine,
  sent,
  START,
  T0,
  told,
  undo,
  voided,
  wait,
  type Match,
} from '@/hooks/useGenericMatch.testkit';
import {
  HOME_ENTRANT,
  SCORE_NO_DRAWS_CFG,
  teamsSeed,
  WIN_LOSS_CFG,
} from '@/services/fakeGenericPad';
import type { FakePorts } from '../../test/fakePorts';

// A result in trouble (S2-10 plan Task 8): ruling 346 through the hook, the queue file and the fake server, a point of its own
// refused, the background sender, and a stage that takes no level result. Every claim reads the ledger, the file or the record.

const AWAY_POINT = scored('second', 1);
const HOLD_AGAIN = { kind: 'refusal', key: 'scoring.generic.refusal.scoreChanged' };
const NOT_COUNTED = { kind: 'refusal', key: 'scoring.refusal.notCounted' };
const NEEDS_WINNER = { kind: 'refusal', key: 'scoring.refusal.needsWinner' };

const withdrawn = (fakes: FakePorts) =>
  lines(fakes, 'scoring.generic.result-withdrawn').map(({ fields }) => fields);

/** The result withdrawn whole: none on the ledger, in play, said, one record line, and no Undo of a result left open. */
async function expectWithdrawn(fakes: FakePorts, view: Match) {
  expect(await sent(fakes)).toEqual([AWAY_POINT]);
  expect(queued(fakes)).toEqual([]);
  expect(pad(view).over).toBe(false);
  expect(scoreOf(view)).toEqual([24, 22]);
  expect(pad(view).line).toEqual(HOLD_AGAIN);
  expect(pad(view).view.card).toBeNull();
  expect(pad(view).view.lastTap?.undo).toBe(false);
  expect(withdrawn(fakes)).toEqual([{ reason: 'score-moved' }]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('an End match whose score moved before it was sent (ruling 346)', () => {
  it('offline: the question stands first, and Send withdraws it; held again it ends at 24–22', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await end(view);
    expect(queued(fakes)).toEqual([ENDED]);
    expect(pad(view).over).toBe(true);
    await wait(5_000);
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    await online(fakes);
    expect(pad(view).sheet?.kind).toBe('ask');
    expect(await sent(fakes)).toEqual([AWAY_POINT]);
    expect(queued(fakes)).toEqual([ENDED]);
    await sendMine(view);
    await expectWithdrawn(fakes, view);
    await end(view);
    await wait(1_000);
    expect(await sent(fakes)).toEqual([AWAY_POINT, ENDED]);
  });

  it('killed offline and opened again: the End on the disk is withdrawn the same way', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await end(view);
    await wait(5_000);
    const next = await killed(fakes, view);
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    fakes.scoring.goOffline(false);
    const again = await mount(next, LIVE);
    expect(pad(again).sheet?.kind).toBe('ask');
    await sendMine(again);
    await expectWithdrawn(next, again);
  });

  it('online: the send meets a conflict, reads the point, and withdraws it', async () => {
    const { fakes, view } = await opened();
    // The point is written and this phone is not told: its End goes out on the old tip.
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    await end(view);
    await wait(16_000);
    expect(pad(view).sheet?.kind).toBe('ask');
    expect(await sent(fakes)).toEqual([AWAY_POINT]);
    await sendMine(view);
    await expectWithdrawn(fakes, view);
  });

  it('its answer lost, the score then moved: the result the server took stands, and nothing says hold again', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.dropNextAnswer();
    await end(view);
    expect(queued(fakes)).toEqual([ENDED]);
    // The console takes back the 21, and this phone reads that before it asks again: the tally is 24–0, not the End's 24–21.
    fakes.scoring.addConsoleEvent(voided(3).type, voided(3).payload);
    await told(fakes);
    await wait(16_000);
    expect(await sent(fakes)).toEqual([ENDED, voided(3)]);
    expect(queued(fakes)).toEqual([]);
    expect(pad(view).over).toBe(true);
    expect(scoreOf(view)).toEqual([24, 0]);
    expect(pad(view).line).toBeNull();
    expect(withdrawn(fakes)).toEqual([]);
  });

  it('this phone’s own +3 refused by the server: the End held on top of it never lands', async () => {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await add(view, 'first', 3);
    await end(view);
    expect(queued(fakes)).toEqual([scored('first', 3), ENDED]);
    vi.spyOn(fakes.scoring, 'append').mockResolvedValueOnce({
      kind: 'refused',
      status: 422,
      code: 'INVALID_EVENT',
    });
    await online(fakes);
    expect(await sent(fakes)).toEqual([]);
    expect(queued(fakes)).toEqual([]);
    expect(pad(view).over).toBe(false);
    expect(scoreOf(view)).toEqual([24, 21]);
    expect(withdrawn(fakes)).toEqual([{ reason: 'score-moved' }]);
  });
});

describe('killed, and left to the background sender', () => {
  /** The End on the disk, the pad gone, and the app started again on Home: no screen holds the match. */
  async function leftBehind() {
    const { fakes, view } = await opened();
    fakes.scoring.goOffline(true);
    await end(view);
    await wait(5_000);
    const next = await killed(fakes, view);
    const resume = async () => {
      next.scoring.goOffline(false);
      await act(() => scoringHubOf(next.ports).resume());
      await wait(30_000);
    };
    return { fakes: next, resume };
  }

  it('sends the End once when the score has not moved', async () => {
    const { fakes, resume } = await leftBehind();
    await resume();
    await resume();
    expect(await sent(fakes)).toEqual([ENDED]);
  });

  it('records no result when it has', async () => {
    const { fakes, resume } = await leftBehind();
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    await resume();
    expect(await sent(fakes)).toEqual([AWAY_POINT]);
  });
});

describe('a result the engine itself no longer takes (plan ruling P6)', () => {
  it('level with no draws: End cannot be made', async () => {
    const seed = playedTo(24, 24, SCORE_NO_DRAWS_CFG);
    const { fakes, view } = await opened(seed);
    fakes.scoring.goOffline(true);
    await end(view);
    expect(queued(fakes, seed)).toEqual([]);
  });

  /** The away point that levels it lands, the phone comes back, and the question is answered Send my taps. */
  async function madeLevel(fakes: FakePorts, view: Match) {
    fakes.scoring.addOtherScorerEvent(AWAY_POINT.type, AWAY_POINT.payload);
    await online(fakes);
    expect(pad(view).sheet?.kind).toBe('ask');
    await sendMine(view);
    expect(scoreOf(view)).toEqual([25, 25]);
    expect(pad(view).over).toBe(false);
    expect(say(pad(view).view.tools[0]?.note)).toBe('Level · score the deciding point');
  }

  it('an End waiting behind this phone’s own point, made level: dropped, with the shared words', async () => {
    const seed = playedTo(24, 24, SCORE_NO_DRAWS_CFG);
    const { fakes, view } = await opened(seed);
    fakes.scoring.goOffline(true);
    await add(view, 'first');
    await end(view);
    expect(queued(fakes, seed)).toEqual([scored('first', 1), ENDED]);
    await madeLevel(fakes, view);
    expect(await sent(fakes, seed)).toEqual([AWAY_POINT, scored('first', 1)]);
    expect(queued(fakes, seed)).toEqual([]);
    expect(pad(view).line).toEqual(NOT_COUNTED);
  });

  // The oldest tap was tried and got no answer, so the send judges it, not the pad: the score's own words come first.
  it('an End that was tried with no network, made level: withdrawn, with the score’s own words', async () => {
    const seed = playedTo(25, 24, SCORE_NO_DRAWS_CFG);
    const { fakes, view } = await opened(seed);
    fakes.scoring.goOffline(true);
    await end(view);
    expect(queued(fakes, seed)).toEqual([ENDED]);
    await madeLevel(fakes, view);
    expect(await sent(fakes, seed)).toEqual([AWAY_POINT]);
    expect(queued(fakes, seed)).toEqual([]);
    expect(pad(view).line).toEqual(HOLD_AGAIN);
  });
});

describe('a stage that must have a winner (ruling 330)', () => {
  const LEVEL = playedTo(30, 30);
  const WON_OR_LOST = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START] });

  const open = async (seed: typeof LEVEL) => {
    const at = await opened(seed);
    at.fakes.scoring.bracket(true);
    return at;
  };

  it('a level End undone before it is sent: the ledger ends at the last point, in play', async () => {
    const { fakes, view } = await open(LEVEL);
    fakes.scoring.goOffline(true);
    await end(view);
    expect(pad(view).over).toBe(true);
    await undo(view);
    await online(fakes);
    expect(await sent(fakes, LEVEL)).toEqual([]);
    expect(queued(fakes, LEVEL)).toEqual([]);
    expect(pad(view).over).toBe(false);
    expect(scoreOf(view)).toEqual([30, 30]);
  });

  it('a level End says a winner is needed; a point and End then record 31–30', async () => {
    const { fakes, view } = await open(LEVEL);
    await end(view);
    await wait(2_000);
    expect(await sent(fakes, LEVEL)).toEqual([]);
    expect(queued(fakes, LEVEL)).toEqual([]);
    expect(pad(view).line).toEqual(NEEDS_WINNER);
    expect(pad(view).over).toBe(false);
    await add(view, 'first');
    await end(view);
    await wait(1_000);
    expect(await sent(fakes, LEVEL)).toEqual([scored('first', 1), ENDED]);
    expect(scoreOf(view)).toEqual([31, 30]);
  });

  it('a draw says a winner is needed; the winner then records', async () => {
    const { fakes, view } = await open(WON_OR_LOST);
    await wait();
    press(view, (actions) => actions.pick('draw'));
    await choose(view, 'record');
    await wait(2_000);
    expect(await sent(fakes, WON_OR_LOST)).toEqual([]);
    expect(pad(view).line).toEqual(NEEDS_WINNER);
    press(view, (actions) => actions.pick('first'));
    await choose(view, 'record');
    await wait(1_000);
    expect(await sent(fakes, WON_OR_LOST)).toEqual([
      { type: 'generic.result', payload: { winnerId: HOME_ENTRANT } },
    ]);
    expect(pad(view).over).toBe(true);
  });
});

it('five points offline, killed and opened again, are sent once each, in order', async () => {
  const { fakes, view } = await opened();
  fakes.scoring.goOffline(true);
  const made = [
    ['first', 1],
    ['second', 2],
    ['first', 3],
    ['second', 5],
    ['first', 1],
  ] as const;
  for (const [side, points] of made) await add(view, side, points);
  const next = await killed(fakes, view);
  expect(queued(next)).toHaveLength(5);
  const again = await mount(next, LIVE);
  await online(next);
  expect(await sent(fakes)).toEqual(made.map(([side, points]) => scored(side, points)));
  expect(queued(next)).toEqual([]);
  expect(scoreOf(again)).toEqual([29, 28]);
});
