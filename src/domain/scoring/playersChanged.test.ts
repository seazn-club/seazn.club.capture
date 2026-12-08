import { describe, expect, it } from 'vitest';
import { cardPlacement, matchKnown } from '@/domain/scoring/padView';
import { step } from '@/domain/scoring/scoringMatch';
import { viewOf } from '@/domain/scoring/scoringMatchView';
import {
  nextSend,
  onAnswer,
  onBootstrapStatus,
  onLedger,
  onReadFailed,
} from '@/domain/scoring/sync';
import type { Bootstrap } from '@/domain/scoring/wire';
import { SINGLES, queuedOf, rally, start } from '../../../test/badmintonLedger';
import {
  ACCEPTED,
  AT,
  NOW,
  drive,
  opened,
  ready,
  sendsOf,
  sentOnce,
  tapped,
} from '../../../test/scoringMatchFixtures';
import { answer, queueOf, refusal, restingOf, stateOf, tap } from './sync.testkit';

// Web PR #1377: every append names the match's two entrants, home then away, as the screen showed them at the tap. The
// server answers 409 FIXTURE_PLAYERS_CHANGED when they no longer are: the taps made under that pair are stale. A tap
// that names none is never checked. A scoring link a mexicano redraw moved answers the same, and its bootstrap names
// another fixture.

const SIDES = { home: 'ent-home', away: 'ent-away' };
const OTHERS = { home: 'ent-away', away: 'ent-home' };
const CHANGED = refusal('FIXTURE_PLAYERS_CHANGED', 409);
const FAILURE = { kind: 'refused', status: 409, code: 'FIXTURE_PLAYERS_CHANGED' } as const;
const LATER = NOW + 60_000;
const OLD_A = tap('key-a', { sides: SIDES });
const OLD_B = tap('key-b', { sides: SIDES });
const NEW_C = tap('key-c', { sides: OTHERS });
const BARE = tap('key-d');

const keys = (pending: readonly { readonly key: string }[]) => pending.map((one) => one.key);
const tapOn = (key: string) =>
  ({ kind: 'tap', tap: { kind: 'rally', side: 'first' }, key, at: AT }) as const;

describe('the sides a tap was made under', () => {
  const rallyTap = tapOn('k1');

  it('are stamped on the queued tap and go with its send', () => {
    const { state, steps } = drive(ready(), [rallyTap, { kind: 'saved', n: 1 }]);
    expect(state.sync.queue.pending[0]?.sides).toEqual(SIDES);
    expect(sendsOf(steps.flatMap((one) => one.effects))[0]?.body.sides).toEqual(SIDES);
  });

  it('stay the ones tapped under when the bootstrap names others before the send', () => {
    const tappedOnce = step(ready(), rallyTap, NOW).state;
    const swapped: Bootstrap = {
      ...SINGLES,
      sides: { home: SINGLES.sides.away, away: SINGLES.sides.home },
    };
    const reread = step(tappedOnce, { kind: 'bootstrapRead', bootstrap: swapped }, NOW).state;
    expect(reread.sync.queue.pending[0]?.sides).toEqual(SIDES);
  });

  it('are not made up for a stored tap that has none', () => {
    const send = sentOnce().sent;
    expect(send.sides).toBeUndefined();
    const effects = step(
      opened(tapped([queuedOf('k1', rally('H'))])),
      { kind: 'fetched', events: [] },
      NOW,
    ).effects;
    expect(sendsOf(effects)[0]?.body).not.toHaveProperty('sides');
  });

  it('are kept on an Undo that waited for its tap to be answered', () => {
    const sent = drive(ready(), [rallyTap, { kind: 'saved', n: 1 }]);
    const mine = sendsOf(sent.steps.flatMap((one) => one.effects))[0]!.sent;
    const { state } = drive(sent.state, [
      { kind: 'undo', key: 'k2', at: AT },
      { kind: 'answered', sent: mine, answer: ACCEPTED },
    ]);
    expect(state.sync.queue.pending).toMatchObject([
      { key: 'k2', payload: { event_id: 'srv-1' }, sides: SIDES },
    ]);
  });
});

describe('409 FIXTURE_PLAYERS_CHANGED, in the queue', () => {
  it('takes out the taps made under the refused pair, says each, saves and reads the match again', () => {
    const state = stateOf({ queue: queueOf([OLD_A, OLD_B, NEW_C, BARE]) });
    const after = answer(state, OLD_A, CHANGED);
    expect(keys(after.state.queue.pending)).toEqual(['key-c', 'key-d']);
    expect(after.state.queue.dead).toBeNull();
    expect(after.effects).toEqual([
      { kind: 'refused', key: 'key-a', code: 'FIXTURE_PLAYERS_CHANGED' },
      { kind: 'refused', key: 'key-b', code: 'FIXTURE_PLAYERS_CHANGED' },
      { kind: 'reloadBootstrap' },
      { kind: 'fetchSince', seq: 4 },
      { kind: 'persist' },
    ]);
  });

  it('takes only itself when the refused tap names nobody: no other can be matched to it', () => {
    const after = answer(stateOf({ queue: queueOf([BARE, OLD_B]) }), BARE, CHANGED);
    expect(keys(after.state.queue.pending)).toEqual(['key-b']);
  });

  it('sends nothing until the match has been read again: no ledger or rules answer lets it go', () => {
    const state = stateOf({ queue: queueOf([OLD_A, NEW_C]) });
    const held = answer(state, OLD_A, CHANGED).state;
    expect(nextSend(held, LATER)).toBeNull();
    expect(nextSend(onLedger(held, []).state, LATER)).toBeNull();
    const read = onBootstrapStatus(held, 'in_play').state;
    expect(read.hold).toBe('revalidate');
  });

  it('lets go of a question, a status probe and a run of refusals with an emptied queue', () => {
    const state = stateOf({
      hold: 'status',
      decidedProbe: 'key-a',
      revalidateOwed: true,
      refusedRun: { by: 'conflict', count: 3 },
      queue: queueOf([OLD_A, OLD_B], { askedAbout: ['ev-9'], answeredSend: ['key-b'] }),
    });
    const after = onAnswer(state, OLD_A, CHANGED, NOW).state;
    expect(after).toMatchObject({ decidedProbe: null, revalidateOwed: false, refusedRun: null });
    expect(after.queue.askedAbout).toBeUndefined();
    expect(after.queue.answeredSend).toBeUndefined();
  });

  it('said by a read, which names no tap, takes every tap that names a pair, once', () => {
    const state = restingOf({ queue: queueOf([OLD_A, NEW_C, BARE]) });
    const first = onReadFailed(state, FAILURE, NOW);
    expect(keys(first.state.queue.pending)).toEqual(['key-d']);
    expect(first.effects.map((effect) => effect.kind)).toEqual([
      'refused',
      'refused',
      'reloadBootstrap',
      'persist',
    ]);
    expect(onReadFailed(first.state, FAILURE, NOW).effects).toEqual([{ kind: 'reloadBootstrap' }]);
  });

  it('is only this code: another 409 drops the one tap, as it did', () => {
    const after = answer(stateOf(), stateOf().queue.pending[0]!, refusal('SOMETHING_ELSE', 409));
    expect(keys(after.state.queue.pending)).toEqual(['key-b']);
  });
});

describe('409 FIXTURE_PLAYERS_CHANGED, on the pad', () => {
  const refusedAnswer = { kind: 'refused', status: 409, code: FAILURE.code } as const;
  const SWAPPED: Bootstrap = {
    ...SINGLES,
    sides: { home: SINGLES.sides.away, away: SINGLES.sides.home },
  };

  /** Every queue save the runner still owes lands: a send waits for them all. */
  const landSaves = (from: Parameters<typeof step>[0], now: number) => {
    const owed = Array.from({ length: from.saving }, () => ({ kind: 'saved', n: 99 }) as const);
    const { state, steps } = drive(from, owed, now);
    return { state, effects: steps.flatMap((one) => one.effects) };
  };

  /** Tap A is on its way and the server says the players changed. */
  const refusedA = () => {
    const { state, steps } = drive(ready(), [tapOn('a'), { kind: 'saved', n: 1 }]);
    const mine = sendsOf(steps.flatMap((one) => one.effects))[0]!.sent;
    return step(state, { kind: 'answered', sent: mine, answer: refusedAnswer }, NOW);
  };

  it('says the players changed, and reads the match again', () => {
    const answered = refusedA();
    expect(answered.state.sync.queue.pending).toEqual([]);
    expect(answered.state.line).toEqual({ kind: 'refusal', key: 'scoring.refusal.playersChanged' });
    expect(answered.effects.map((effect) => effect.kind)).toContain('loadBootstrap');
  });

  it('keeps a tap made under the new players when an older one is refused after it', () => {
    // t1 is tapped before the reload lands, under the old pair: it is held, not sent.
    const t1 = drive(refusedA().state, [tapOn('t1'), { kind: 'saved', n: 2 }]);
    expect(sendsOf(t1.steps.flatMap((one) => one.effects))).toEqual([]);
    // The reload lands; t2 is tapped under the new pair, behind t1.
    const after = drive(t1.state, [{ kind: 'bootstrapRead', bootstrap: SWAPPED }, tapOn('t2')]);
    expect(after.state.sync.queue.pending.map((one) => [one.key, one.sides])).toEqual([
      ['t1', SIDES],
      ['t2', OTHERS],
    ]);
    const landed = landSaves(after.state, NOW);
    const sent = sendsOf([...after.steps.flatMap((one) => one.effects), ...landed.effects])[0]!
      .sent;
    expect(sent.key).toBe('t1');
    const again = step(landed.state, { kind: 'answered', sent, answer: refusedAnswer }, NOW);
    expect(keys(again.state.sync.queue.pending)).toEqual(['t2']);
  });

  it('tries again when the reload fails, rather than holding for ever', () => {
    const t1 = drive(refusedA().state, [tapOn('t1'), { kind: 'saved', n: 2 }]);
    const failed = step(
      t1.state,
      { kind: 'bootstrapFailed', failure: { kind: 'offline' } },
      NOW,
    ).state;
    const later = step(failed, { kind: 'tick' }, LATER);
    const landed = landSaves(later.state, LATER);
    const sends = sendsOf([...later.effects, ...landed.effects]);
    expect(sends.map((one) => one.sent.key)).toEqual(['t1']);
  });

  const MOVED: Bootstrap = { ...SWAPPED, fixtureId: 'fx-2', lastSeq: 0 };
  const moved = (state: Parameters<typeof step>[0]) =>
    step(state, { kind: 'bootstrapRead', bootstrap: MOVED }, NOW);

  it('closes the old match on a card of its own, with no line under it, and takes no tap', () => {
    const after = moved(refusedA().state);
    expect(after.state.bootstrap?.fixtureId).toBe('fx-1');
    const view = viewOf(after.state);
    expect(view).toMatchObject({ kind: 'pad', view: { card: { kind: 'moved' } }, line: null });
    expect(cardPlacement({ kind: 'moved' })).toBe('instead');
    expect(matchKnown({ kind: 'moved' })).toBe(false);
    const taken = step(after.state, tapOn('k3'), NOW);
    expect(taken.state.sync.queue.pending).toEqual([]);
    expect(taken.outcome).toEqual({ ok: false, refusal: 'notNow' });
  });

  it('drops the stale taps of a moved match, and keeps one that names nobody, never to be sent', () => {
    const before = ready(tapped([queuedOf('k1', rally('H')), OLD_A]));
    const after = moved(before).state;
    expect(keys(after.sync.queue.pending)).toEqual(['k1']);
    expect(after.sync.queue.dead).toBe('moved');
    expect(nextSend(after.sync, LATER)).toBeNull();
  });

  it('reads nothing more once moved: not the ledger, not the bootstrap, not after a late answer', () => {
    const closed = moved(ready()).state;
    for (const event of [
      { kind: 'read' },
      { kind: 'fetchFailed', failure: FAILURE },
      { kind: 'tick' },
    ] as const) {
      expect(step(closed, event, LATER).effects).toEqual([]);
    }
  });

  it('closes it however far behind the new match is, and however often it is read', () => {
    const behind = ready({ bootstrap: { ...SINGLES, lastSeq: 7 } }, [start()]);
    const twice = moved(moved(behind).state).state;
    expect(twice.closed).toBe('moved');
    expect(twice.bootstrap?.fixtureId).toBe('fx-1');
  });

  it('says it moved for a match opened with no copy of its own', () => {
    const after = moved(opened({ bootstrap: null, ledger: [] })).state;
    expect(after.bootstrap).toBeNull();
    expect(viewOf(after).kind).toBe('moved');
  });

  it('opens the same match as before when the bootstrap still names it', () => {
    const after = step(ready(), { kind: 'bootstrapRead', bootstrap: SINGLES }, NOW).state;
    expect(after.closed).toBeNull();
  });
});
