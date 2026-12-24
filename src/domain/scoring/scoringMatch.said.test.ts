import { describe, expect, it } from 'vitest';
import { badmintonSport, type BadmintonTypes } from '@/domain/scoring/badmintonSport';
import { noteLine, type PadLineKey } from '@/domain/scoring/padLine';
import { step } from '@/domain/scoring/scoringMatch';
import { withSync } from '@/domain/scoring/scoringMatchAnswers';
import type { MatchEffect, MatchEvent, MatchState } from '@/domain/scoring/scoringMatchState';
import { withdrawal, type ScoringSport } from '@/domain/scoring/scoringSport';
import type { SyncEffect } from '@/domain/scoring/sync';
import { parseAppendAnswer } from '@/domain/scoring/wire';
import { queuedOf, rally } from '../../../test/badmintonLedger';
import {
  AT,
  NOW,
  opened,
  ready,
  savesOf,
  sendsOf,
  sentOnce,
  tapped,
} from '../../../test/scoringMatchFixtures';

// What the last-tap line says of a tap that left the queue without counting (S2-10 plan Task 1): dropped on the server's
// answer, by its word, or withdrawn by its sport at the send, with the sport's words or with none. Every expected value is
// written out, never computed by the code under test.

type State = MatchState<BadmintonTypes>;

/** `event` stepped, every save it asked for landed: the state, and every effect on the way. */
function run(from: State, event: MatchEvent<BadmintonTypes>) {
  const made = step(from, event, NOW);
  let state = made.state;
  const effects: MatchEffect[] = [...made.effects];
  const owed = savesOf(made.effects);
  for (let save = owed.shift(); save !== undefined; save = owed.shift()) {
    const landed = step(state, { kind: 'saved', n: save.n }, NOW);
    state = landed.state;
    effects.push(...landed.effects);
    owed.push(...savesOf(landed.effects));
  }
  return { state, effects };
}

const keysOf = (state: State) => state.sync.queue.pending.map((tap) => tap.key);
const sentKeys = (effects: readonly MatchEffect[]) =>
  sendsOf(effects).map((send) => send.body.idempotency_key);
const droppedOf = (effects: readonly MatchEffect[]) =>
  effects.filter((effect) => effect.kind === 'dropped');
const withdrawnOf = (effects: readonly MatchEffect[]) =>
  effects.filter((effect) => effect.kind === 'withdrawn');

describe('a tap the server refused, on the line', () => {
  /** The server's 409, read as the phone reads it off the wire. */
  const conflict = (code: string) =>
    parseAppendAnswer(409, { ok: false, error: { code, message: 'refused' } });

  it.each([
    ['LEVEL_RESULT_IN_BRACKET', 'scoring.refusal.needsWinner'],
    ['FIXTURE_PLAYERS_CHANGED', 'scoring.refusal.playersChanged'],
    ['WRONG_PHASE', 'scoring.refusal.notCounted'],
  ])('409 %s drops it, says %s, and the record gets the word once', (code, key) => {
    const { state, sent } = sentOnce();
    const after = run(state, { kind: 'answered', sent, answer: conflict(code) });
    expect(keysOf(after.state)).toEqual([]);
    expect(after.state.line).toEqual({ kind: 'refusal', key });
    expect(droppedOf(after.effects)).toEqual([{ kind: 'dropped', code, count: 1 }]);
  });

  it('an Undo waiting on a level result the bracket refused goes with it: nothing is sent', () => {
    const { state, sent } = sentOnce();
    const undone = run(state, { kind: 'undo', key: 'k-undo', at: AT });
    expect(undone.state.sync.queue.pending.map((tap) => [tap.key, tap.voidsKey])).toEqual([
      ['k1', undefined],
      ['k-undo', 'k1'],
    ]);
    const answer = conflict('LEVEL_RESULT_IN_BRACKET');
    const after = run(undone.state, { kind: 'answered', sent, answer });
    const read = run(after.state, { kind: 'fetched', events: [] });
    expect(keysOf(read.state)).toEqual([]);
    expect(sendsOf([...after.effects, ...read.effects])).toEqual([]);
    expect(read.state.line).toEqual({ kind: 'refusal', key: 'scoring.refusal.needsWinner' });
  });

  it('the next tap clears the words', () => {
    const { state, sent } = sentOnce();
    const answer = conflict('LEVEL_RESULT_IN_BRACKET');
    const after = run(state, { kind: 'answered', sent, answer });
    const next = run(after.state, {
      kind: 'tap',
      tap: { kind: 'rally', side: 'second' },
      key: 'k2',
      at: AT,
    });
    expect(next.state.line).toBeNull();
  });

  it('says the players changed first, when one step drops taps for that and for a level result', () => {
    const state = ready();
    const effects: readonly SyncEffect[] = [
      { kind: 'refused', key: 'k1', code: 'LEVEL_RESULT_IN_BRACKET' },
      { kind: 'refused', key: 'k2', code: 'FIXTURE_PLAYERS_CHANGED' },
      { kind: 'refused', key: 'k3', code: 'WRONG_PHASE' },
    ];
    const say = (dropped: readonly SyncEffect[]) =>
      withSync(state, { state: state.sync, effects: dropped }).state.line;
    expect(say(effects)).toEqual({ kind: 'refusal', key: 'scoring.refusal.playersChanged' });
    expect(say([effects[2]!, effects[0]!])).toEqual({
      kind: 'refusal',
      key: 'scoring.refusal.needsWinner',
    });
  });
});

describe('a tap its sport withdrew at the send, on the line', () => {
  const RECORDED = { event: 'scoring.test.withdrawn', fields: { reason: 'moved' } } as const;

  /** A sport that withdraws the tap `k1` at its send, saying `said`, and sends every other as it is. */
  const withdrawer = (said?: PadLineKey): ScoringSport<BadmintonTypes> => ({
    ...badmintonSport,
    payloadForSend: (queued) => (queued.key === 'k1' ? withdrawal(RECORDED, said) : queued.payload),
  });

  const queue = [queuedOf('k1', rally('H')), queuedOf('k2', rally('A'))];
  const NOTE = noteLine('scoring.pad.countedOnce');

  /** `k1` and `k2` wait, `NOTE` is on the line, and the first read lands: the head's send is due. */
  function due(said?: PadLineKey, pending = queue) {
    const state = opened({ ...tapped(pending), sport: withdrawer(said) });
    const noted = run(state, { kind: 'say', words: NOTE }).state;
    expect(noted.line).toEqual({ kind: 'note', key: 'scoring.pad.countedOnce' });
    return run(noted, { kind: 'fetched', events: [] });
  }

  it('with words: it leaves unsent, the line says them, the record its own line, and the next tap goes', () => {
    const after = due('scoring.generic.refusal.scoreChanged');
    expect(after.state.line).toEqual({
      kind: 'refusal',
      key: 'scoring.generic.refusal.scoreChanged',
    });
    expect(withdrawnOf(after.effects)).toEqual([
      {
        kind: 'withdrawn',
        line: { event: 'scoring.test.withdrawn', fields: { reason: 'moved' } },
      },
    ]);
    expect(droppedOf(after.effects)).toEqual([]);
    expect(sentKeys(after.effects)).toEqual(['k2']);
    expect(keysOf(after.state)).toEqual(['k2']);
  });

  it('without words: the same, and the line stays exactly as it was', () => {
    const after = due();
    expect(after.state.line).toEqual({ kind: 'note', key: 'scoring.pad.countedOnce' });
    expect(withdrawnOf(after.effects)).toEqual([
      {
        kind: 'withdrawn',
        line: { event: 'scoring.test.withdrawn', fields: { reason: 'moved' } },
      },
    ]);
    expect(droppedOf(after.effects)).toEqual([]);
    expect(sentKeys(after.effects)).toEqual(['k2']);
    expect(keysOf(after.state)).toEqual(['k2']);
  });

  it('with an Undo waiting on it: both go, and nothing is sent', () => {
    const undo = { ...queuedOf('k-undo', { type: 'core.void', payload: {} }), voidsKey: 'k1' };
    const after = due('scoring.generic.refusal.scoreChanged', [queue[0]!, undo]);
    expect(keysOf(after.state)).toEqual([]);
    expect(sendsOf(after.effects)).toEqual([]);
    expect(after.state.line).toEqual({
      kind: 'refusal',
      key: 'scoring.generic.refusal.scoreChanged',
    });
  });
});
