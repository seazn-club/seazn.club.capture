import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BadmintonTap } from '@/domain/scoring/badmintonPad';
import type { MatchEvent } from '@/domain/scoring/scoringMatchState';
import { watchDeadLink } from '@/hooks/scoringDeadLink';
import { createScoringRunner, type ScoringRunner } from '@/hooks/scoringRunner';
import { SINGLES_SEED, createFakeScoringPort } from '@/services/fakeScoringPort';
import { saveScoringLink } from '@/services/scoringLinkStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import { createFakePorts, readRecord, timerClock, type FakePorts } from '../../test/fakePorts';
import { linkKey } from '../../test/scoringHomeFixtures';

// Web PR #1377: the server refuses a tap whose players are no longer the match's (409 FIXTURE_PLAYERS_CHANGED), and
// answers the same for every call on a match its scoring link was moved off. Driven over the runner and the fake server.

const FIXTURE = SINGLES_SEED.fixtureId;
const HOST = 'stg.seaznsports.com';
const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
const START: BadmintonTap = { kind: 'start', server: 'first' };
const RALLY: BadmintonTap = { kind: 'rally', side: 'first' };
const NEWCOMER = {
  entrantId: 'ent-new',
  name: 'P. New',
  kind: 'individual',
  members: [{ personId: 'ent-new-p1', fullName: 'P. New' }],
  lineup: [{ personId: 'ent-new-p1', pairOrder: null }],
};

async function flush(): Promise<void> {
  for (let i = 0; i < 400; i += 1) await Promise.resolve();
}

async function wait(seconds: number): Promise<void> {
  for (let s = 0; s < seconds; s += 1) {
    await vi.advanceTimersByTimeAsync(1000);
    await flush();
  }
}

const tap = (made: BadmintonTap, key: string): MatchEvent => ({
  kind: 'tap',
  tap: made,
  key,
  at: new Date(Date.now()).toISOString(),
});

const stateOf = (runner: ScoringRunner) => {
  const snapshot = runner.snapshot();
  if (snapshot.kind !== 'ready') throw new Error(`not ready: ${snapshot.kind}`);
  return snapshot.state;
};

/** The match is on and the server holds the start. */
async function started(fakes: FakePorts): Promise<ScoringRunner> {
  await saveScoringLink(fakes.kv, FIXTURE, LINK, HOST, 'badminton');
  const runner = createScoringRunner(fakes.ports, { fixtureId: FIXTURE, mode: 'focused' });
  await runner.start();
  await flush();
  runner.dispatch(tap(START, 'k-start'));
  await wait(2);
  return runner;
}

const ledger = async (fakes: FakePorts) => {
  const read = await fakes.scoring.events(LINK, FIXTURE, 0);
  return 'kind' in read ? read : read.map((event) => event.type);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T09:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the players change under the pad', () => {
  it('drops the taps made under the old ones, says so, and shows the new names', async () => {
    const fakes = createFakePorts({ clock: timerClock });
    const runner = await started(fakes);
    fakes.scoring.setSide('away', NEWCOMER);
    runner.dispatch(tap(RALLY, 'k-r1'));
    runner.dispatch(tap(RALLY, 'k-r2'));
    await wait(20);

    const state = stateOf(runner);
    expect(state.sync.queue.pending).toEqual([]);
    expect(state.line).toEqual({ kind: 'refusal', key: 'scoring.refusal.playersChanged' });
    expect(state.bootstrap?.sides.away?.name).toBe('P. New');
    expect(await ledger(fakes)).toEqual(['core.start']);
    const said = readRecord(fakes.record).filter((line) => line.event === 'scoring.dropped');
    expect(said.map((line) => line.fields)).toEqual([
      expect.objectContaining({ reason: 'FIXTURE_PLAYERS_CHANGED', count: 2 }),
    ]);

    // The next tap is made under the new players, and counts.
    runner.dispatch(tap(RALLY, 'k-r3'));
    await wait(5);
    expect(await ledger(fakes)).toEqual(['core.start', 'badminton.rally']);
  });

  it('closes a match whose link moved on: nothing of the new one is shown or scored', async () => {
    const fakes = createFakePorts({ clock: timerClock });
    const runner = await started(fakes);
    fakes.scoring.moveLink('fake-redrawn');
    runner.dispatch(tap(RALLY, 'k-r1'));
    await wait(20);

    const state = stateOf(runner);
    expect(state.bootstrap?.fixtureId).toBe(FIXTURE);
    expect(state.closed).toBe('moved');
    expect(state.sync.queue.pending).toEqual([]);
    runner.dispatch(tap(RALLY, 'k-r2'));
    await wait(5);
    expect(stateOf(runner).sync.queue.pending).toEqual([]);
  });

  it('forgets the old match’s saved link, so Home does not offer it again', async () => {
    const fakes = createFakePorts({ clock: timerClock });
    const runner = await started(fakes);
    watchDeadLink(fakes.ports, runner);
    expect(fakes.kv.entries.has(linkKey(FIXTURE))).toBe(true);
    fakes.scoring.moveLink('fake-redrawn');
    runner.dispatch(tap(RALLY, 'k-r1'));
    await wait(20);
    expect(fakes.kv.entries.has(linkKey(FIXTURE))).toBe(false);
  });
});

describe('the fake server’s sides check', () => {
  const body = {
    expected_seq: 0,
    type: 'core.start',
    payload: {},
    idempotency_key: 'k-1',
    engine_epoch: 3,
    rules_version: 0,
  };
  const send = (sides?: { home: string; away: string }) =>
    createFakeScoringPort(SINGLES_SEED).append(
      LINK,
      FIXTURE,
      sides === undefined ? body : { ...body, sides },
    );
  const refused = { kind: 'refused', status: 409, code: 'FIXTURE_PLAYERS_CHANGED' };

  it('takes the match’s own two, home then away, and a body that names none', async () => {
    expect(await send({ home: 'ent-home', away: 'ent-away' })).toMatchObject({ kind: 'accepted' });
    expect(await send()).toMatchObject({ kind: 'accepted' });
  });

  it('refuses either seat moved, and the two swapped', async () => {
    expect(await send({ home: 'ent-new', away: 'ent-away' })).toEqual(refused);
    expect(await send({ home: 'ent-home', away: 'ent-new' })).toEqual(refused);
    expect(await send({ home: 'ent-away', away: 'ent-home' })).toEqual(refused);
  });

  it('answers a moved match’s reads the same, and names the new one in the bootstrap', async () => {
    const server = createFakeScoringPort(SINGLES_SEED);
    server.moveLink('fake-redrawn');
    expect(await server.events(LINK, FIXTURE, 0)).toEqual(refused);
    expect(await server.rules(LINK, FIXTURE)).toEqual(refused);
    expect(await server.append(LINK, FIXTURE, body)).toEqual(refused);
    expect(await server.bootstrap(LINK)).toMatchObject({
      bootstrap: { fixtureId: 'fake-redrawn' },
    });
  });
});
