import { describe, expect, it } from 'vitest';
import { genericSport } from '@/domain/scoring/genericSport';
import type { GenericTap, GenericTypes } from '@/domain/scoring/genericTypes';
import type { MatchQueue } from '@/domain/scoring/queue';
import { openMatch, step } from '@/domain/scoring/scoringMatch';
import { askOf } from '@/domain/scoring/scoringMatchAsk';
import type { MatchEffect, MatchEvent, MatchStep } from '@/domain/scoring/scoringMatchState';
import { viewOf } from '@/domain/scoring/scoringMatchView';
import type { Bootstrap } from '@/domain/scoring/wire';
import { SCORE_NO_DRAWS_CFG } from '@/services/fakeGenericPad';
import {
  TEAMS,
  judgedLedgerOf,
  ledgerOf,
  points,
  settle,
  start,
  withCfg,
  type Spec,
} from '../../../test/genericLedger';
import { NOW, queueOf, savesOf, sendsOf } from '../../../test/scoringMatchFixtures';

// Ruling 346 end to end (S2-10 plan Task 7; Task 5's review): the real `genericSport` in the match runtime, the pad's own
// fold judging. The phone taps at 10:30; what another scorer writes lands a minute later. Literal numbers throughout.

const AT = '2026-12-23T10:30:00.000Z';
const AFTER = '2026-12-23T10:31:00.000Z';
/** 24–21: seq 1 to 3. */
const PLAYED: readonly Spec[] = [start(), points('H', 24), points('A', 21)];
const END: GenericTap = { kind: 'end', at: { first: 24, second: 21 } };
const HOLD_AGAIN = { kind: 'refusal', key: 'scoring.generic.refusal.scoreChanged' };

const openOn = (bootstrap: Bootstrap, queue: MatchQueue) =>
  openMatch<GenericTypes>(
    {
      sport: genericSport,
      queue,
      ledger: judgedLedgerOf(bootstrap, PLAYED),
      bootstrap,
      toss: null,
      judge: 'fold',
      foreground: true,
      rulesVersion: 1,
      decidedAt: null,
    },
    NOW,
  ).state;

const EMPTY = queueOf({ fixtureId: TEAMS.fixtureId });

/** The queue file with a fresh End in it: held, saved, and the app closed before it was ever sent. */
function endOnDisk(bootstrap = TEAMS): MatchQueue {
  const tapped = step(
    openOn(bootstrap, EMPTY),
    { kind: 'tap', tap: END, key: 'k-end', at: AT },
    NOW,
  );
  expect(tapped.outcome).toEqual({ ok: true });
  expect(tapped.state.sync.queue.pending.map((queued) => queued.attempts)).toEqual([0]);
  return tapped.state.sync.queue;
}

/** The runner with a disk that always writes: every save lands, and what each event came to is kept. */
function match(bootstrap = TEAMS, queue = EMPTY) {
  let state = openOn(bootstrap, queue);
  const run = (event: MatchEvent<GenericTypes>, at = NOW): MatchStep<GenericTypes> => {
    const made = step(state, event, at);
    state = made.state;
    const effects: MatchEffect[] = [...made.effects];
    for (const save of savesOf(made.effects))
      effects.push(...run({ kind: 'saved', n: save.n }, at).effects);
    return { ...made, state, effects };
  };
  return {
    run,
    tap: (tap: GenericTap, key: string) => run({ kind: 'tap', tap, key, at: AT }),
    /** What another scorer wrote after 24–21, as the next read brings it. */
    fetched: (specs: readonly Spec[]) =>
      run({ kind: 'fetched', events: ledgerOf([...PLAYED, ...specs], AFTER).slice(3) }),
    now: () => state,
    keys: () => state.sync.queue.pending.map((queued) => queued.key),
    phase: () => {
      const view = viewOf(state);
      return view.kind === 'pad' ? view.display.phase : view.kind;
    },
  };
}

const RECORDED = {
  kind: 'withdrawn',
  line: { event: 'scoring.generic.result-withdrawn', fields: { reason: 'score-moved' } },
};

describe('an End match held at a score that has moved (ruling 346)', () => {
  it.each([
    ['never sent', () => match(TEAMS, endOnDisk())],
    [
      'tried with no network',
      () => {
        const pad = match();
        const [first] = sendsOf(pad.tap(END, 'k-end').effects);
        if (first === undefined) throw new Error('the End was not sent');
        pad.run({ kind: 'answered', sent: first.sent, answer: { kind: 'offline' } });
        return pad;
      },
    ],
  ])('%s, then a co-scorer’s point: Send withdraws it, and the pad is in play', (_name, open) => {
    const pad = open();
    expect(pad.keys()).toEqual(['k-end']);
    expect(pad.phase()).toBe('decided');

    const read = pad.fetched([points('A', 1)]);
    expect(askOf(pad.now())).toEqual({ foreign: 1, queued: 1 });
    expect(sendsOf(read.effects)).toEqual([]);

    const answered = pad.run({ kind: 'answerAsk', answer: 'send' });
    // A minute on, past the wait a dead network left.
    const later = pad.run({ kind: 'tick' }, NOW + 60_000);
    const effects = [...answered.effects, ...later.effects];
    expect(sendsOf(effects)).toEqual([]);
    expect(effects).toContainEqual(RECORDED);
    expect(pad.keys()).toEqual([]);
    expect(pad.now().line).toEqual(HOLD_AGAIN);
    expect(pad.phase()).toBe('live');
  });

  it('sent into a conflict, then a co-scorer’s point: withdrawn, never sent again', () => {
    const pad = match();
    pad.run({ kind: 'fetched', events: [] });
    const [first] = sendsOf(pad.tap(END, 'k-end').effects);
    expect(first?.body).toMatchObject({ type: 'generic.result', payload: {}, expected_seq: 3 });
    if (first === undefined) return;
    const conflict = pad.run({
      kind: 'answered',
      sent: first.sent,
      answer: { kind: 'seqConflict', currentSeq: 4 },
    });
    expect(conflict.effects).toContainEqual({ kind: 'fetch', since: 3 });
    const read = pad.fetched([points('A', 1)]);
    const answered = pad.run({ kind: 'answerAsk', answer: 'send' });
    const effects = [...conflict.effects, ...read.effects, ...answered.effects];
    expect(sendsOf(effects)).toEqual([]);
    expect(effects).toContainEqual(RECORDED);
    expect(pad.keys()).toEqual([]);
    expect(pad.now().line).toEqual(HOLD_AGAIN);
    expect(pad.phase()).toBe('live');
  });

  it('goes when the score is the one it was held at, on top of this phone’s own queued point', () => {
    const pad = match();
    const [three] = sendsOf(pad.tap({ kind: 'points', side: 'first', points: 3 }, 'k-3').effects);
    pad.tap({ kind: 'end', at: { first: 27, second: 21 } }, 'k-end');
    if (three === undefined) throw new Error('the point was not sent');
    const answer = { kind: 'accepted', seq: 4, eventId: 'srv-4', rulesVersion: 1 } as const;
    const after = pad.run({ kind: 'answered', sent: three.sent, answer });
    expect(sendsOf(after.effects).map((send) => send.body)).toMatchObject([
      { idempotency_key: 'k-end', type: 'generic.result', payload: {}, expected_seq: 4 },
    ]);
    expect(pad.now().line).toBeNull();
  });
});

describe('an End match that comes too late', () => {
  it('says the score changed when it moved under the finger, and queues nothing', () => {
    const pad = match();
    pad.fetched([points('A', 1)]);
    expect(pad.tap(END, 'k-end').outcome).toEqual({ ok: false, refusal: 'scoreChanged' });
    expect(pad.keys()).toEqual([]);
  });

  it('says not now when another scorer has ended the match, at the same score or another', () => {
    for (const specs of [[settle()], [points('A', 1), settle()]]) {
      const pad = match();
      pad.fetched(specs);
      expect(pad.tap(END, 'k-end').outcome).toEqual({ ok: false, refusal: 'notNow' });
      expect(pad.keys()).toEqual([]);
    }
  });

  // Plan ruling P6: the engine itself no longer takes it, so the shared words are said, not "hold again".
  it('is dropped with the shared words when the point made it level where no draw is allowed', () => {
    const noDraws = withCfg(TEAMS, SCORE_NO_DRAWS_CFG);
    const pad = match(noDraws, endOnDisk(noDraws));
    const read = pad.fetched([points('A', 3)]);
    expect(sendsOf(read.effects)).toEqual([]);
    expect(pad.keys()).toEqual([]);
    expect(pad.now().line).toEqual({ kind: 'refusal', key: 'scoring.refusal.notCounted' });
    expect(pad.phase()).toBe('live');
  });
});

describe('a second hold and an Undo', () => {
  it('takes one End of two', () => {
    const pad = match();
    expect(pad.tap(END, 'k1').outcome).toEqual({ ok: true });
    expect(pad.tap(END, 'k2').outcome).toEqual({ ok: false, refusal: 'notNow' });
    expect(pad.keys()).toEqual(['k1']);
  });

  // The engine refuses to take back a point a later −1 leans on. Undo goes newest first, so it is never asked to.
  it('takes back a point off, then the point it was taken from', () => {
    const pad = match();
    pad.tap({ kind: 'points', side: 'first', points: 1 }, 'k1');
    pad.tap({ kind: 'points', side: 'first', points: -1 }, 'k2');
    expect(pad.run({ kind: 'undo', key: 'u1', at: AT }).outcome).toEqual({ ok: true });
    expect(pad.keys()).toEqual(['k1']);
    // k1 is on its way by now, so its Undo waits behind it for the answer.
    expect(pad.run({ kind: 'undo', key: 'u2', at: AT }).outcome).toEqual({ ok: true });
    expect(pad.keys()).toEqual(['k1', 'u2']);
  });
});
