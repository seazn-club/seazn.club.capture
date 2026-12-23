import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FULL_TIME,
  LIVE,
  Q1,
  SHOOTOUT_CFG,
  advance,
  away,
  home,
  opened,
  sent,
} from '@/hooks/useHockeyMatch.testkit';
import {
  LINK,
  P,
  T0,
  column,
  elsewhere,
  flush,
  lines,
  more,
  openCorrect,
  pad,
  pick,
  press,
  stepOf,
  wait,
  type Match,
} from '@/hooks/usePeriodMatch.testkit';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';

// The field hockey match hook (S2-8 plan Task 7): the sheets over the pad, and what closes them, over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges with the engine alone. Copy is keys here (the screen draws the
// words); every expectation is a literal from the design (§6) and the plan's rulings.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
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

// Opening Card reads the team sheet again; on a slow network the answer can come after the player was picked.
it('a player dropped from the team sheet before the reason is chosen: nothing is sent and the line says so', async () => {
  const { fakes, view } = await opened();
  await wait(16_000);
  const { home: side } = LIVE.sides;
  fakes.scoring.setSide('home', {
    ...side,
    members: side.members.filter(({ personId }) => personId !== home(7)),
    lineup: side.lineup.filter(({ personId }) => personId !== home(7)),
  });
  const read = fakes.scoring.bootstrap;
  let arrive = (): void => undefined;
  const slow = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  vi.spyOn(fakes.scoring, 'bootstrap').mockImplementationOnce(async (...asked) => {
    await slow;
    return read(...asked);
  });
  await column(view, 'suspension.first');
  await pick(view, 'class.green');
  await pick(view, P(home(7)));
  expect(stepOf(view)?.ids).toContain('noReason');
  arrive();
  await flush();
  expect(pad(view).display.sides.first.players.map(({ personId }) => personId)).not.toContain(
    home(7),
  );
  await pick(view, 'noReason');
  expect(pad(view).line).toEqual({ kind: 'refusal', key: 'scoring.refusal.notNow' });
  await wait(2_000);
  expect(await sent(fakes)).toEqual([]);
});
