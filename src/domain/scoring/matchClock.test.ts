import { describe, expect, it } from 'vitest';
import {
  anchorOf,
  correctionsIn,
  overtaken,
  periodStarted,
  reading,
  restampAt,
  type AnchorEvent,
  type MatchClockFacts,
} from '@/domain/scoring/matchClock';
import { NO_RESYNC, resyncStep } from '@/domain/scoring/matchClockResync';
import type { MatchState } from '@/domain/scoring/scoringMatchState';
import type { LedgerEvent } from '@/domain/scoring/wire';

/** A clock of no sport: its own event types and phases, so a sport's name left in the shared code is seen. */
const FACTS: MatchClockFacts = { clockType: 'x.clock', periodType: 'x.period' };
const ORDER: readonly string[] = ['pre', 'A', 'B'];
const LINK = 'link-phone';
const OTHER_LINK = 'link-other';

const event = (type: string, payload: unknown, atMs = 1000): AnchorEvent => ({
  type,
  payload,
  atMs,
  base: 'server',
  standing: true,
});
const running = (period: string, elapsed: number) => ({ running: true, at: { period, elapsed } });
const paused = (period: string, elapsed: number) => ({ running: false, at: { period, elapsed } });
const NOW = { deviceMs: 11_000, offsetMs: 0 };

describe('the shared match clock', () => {
  it('reads on from the clock event of the type it is given', () => {
    const events = [event('x.clock', running('A', 30))];
    expect(reading(anchorOf(events, 'A', FACTS), NOW)).toBe(40);
  });

  it('takes no notice of another sport’s clock event', () => {
    const events = [
      event('x.clock', running('A', 30)),
      event('football.clock', paused('A', 500), 2000),
    ];
    expect(reading(anchorOf(events, 'A', FACTS), NOW)).toBe(40);
  });

  it('has no anchor and no Start after its period event', () => {
    const events = [event('x.clock', running('A', 30)), event('x.period', {})];
    expect(anchorOf(events, 'A', FACTS)).toBeNull();
    expect(periodStarted(events, 'A', FACTS)).toBe(false);
    expect(periodStarted(events.slice(0, 1), 'A', FACTS)).toBe(true);
  });

  it('says nothing of an empty stream', () => {
    expect(anchorOf([], 'A', FACTS)).toBeNull();
    expect(periodStarted([], 'A', FACTS)).toBe(false);
    expect(correctionsIn([], FACTS).size).toBe(0);
  });

  it('finds a correction by the types it is given, with a period event between ending it', () => {
    const run = event('x.clock', running('A', 30));
    const again = event('x.clock', running('A', 50), 2000);
    expect([...correctionsIn([run, again], FACTS)]).toEqual([1]);
    expect([...correctionsIn([run, event('x.period', {}), again], FACTS)]).toEqual([]);
  });
});

describe('restampAt', () => {
  const tap = { at: { period: 'A', elapsed: 5 } };
  const floor = { period: 'A', elapsed: 9 };

  it('raises a stamp below the floor of its period', () => {
    expect(restampAt(tap, floor, 'A', ORDER)).toEqual({ at: { period: 'A', elapsed: 9 } });
  });

  it('drops a stamp of a period the phase has left', () => {
    expect(restampAt(tap, floor, 'B', ORDER)).toEqual({});
  });

  it('leaves a stamp at or past the floor, with no floor, or with no stamp at all', () => {
    const later = { at: { period: 'A', elapsed: 12 } };
    expect(restampAt(later, floor, 'A', ORDER)).toBe(later);
    expect(restampAt(tap, null, 'A', ORDER)).toBe(tap);
    expect(restampAt(tap, { period: 'B', elapsed: 9 }, 'A', ORDER)).toBe(tap);
    expect(restampAt({}, floor, 'A', ORDER)).toEqual({});
  });

  it('leaves a period the order does not hold', () => {
    const unknown = { at: { period: 'Z', elapsed: 5 } };
    expect(restampAt(unknown, floor, 'B', ORDER)).toBe(unknown);
  });
});

const ledgerEvent = (
  id: string,
  seq: number,
  payload: unknown,
  deviceLinkId: string | null,
  type = 'x.clock',
): LedgerEvent => ({
  id,
  seq,
  type,
  payload,
  recordedAt: new Date(seq * 1000).toISOString(),
  voids: null,
  deviceLinkId,
});

describe('overtaken', () => {
  const tap = { type: 'x.clock', payload: running('A', 5), base: 1 };

  it('is overtaken by another screen’s later clock event in its period', () => {
    const theirs = ledgerEvent('e2', 2, paused('A', 7), OTHER_LINK);
    expect(overtaken(tap, [theirs], LINK, [], FACTS)).toBe(true);
  });

  it('is overtaken by another screen’s period event, and by no other type', () => {
    const at = { at: { period: 'A', elapsed: 7 } };
    const marker = ledgerEvent('e2', 2, at, OTHER_LINK, 'x.period');
    const foreign = ledgerEvent('e2', 2, at, OTHER_LINK, 'football.period');
    expect(overtaken(tap, [marker], LINK, [], FACTS)).toBe(true);
    expect(overtaken(tap, [foreign], LINK, [], FACTS)).toBe(false);
    expect(overtaken({ ...tap, type: 'football.clock' }, [marker], LINK, [], FACTS)).toBe(false);
  });

  it('is not overtaken by an event it was tapped over, nor by one in another period', () => {
    const before = ledgerEvent('e1', 1, paused('A', 4), OTHER_LINK);
    const elsewhere = ledgerEvent('e2', 2, paused('B', 0), OTHER_LINK);
    expect(overtaken(tap, [before, elsewhere], LINK, [], FACTS)).toBe(false);
  });

  it('is not overtaken by this phone’s own', () => {
    const mine = ledgerEvent('e2', 2, paused('A', 7), LINK);
    const standIn = ledgerEvent('e3', 3, paused('A', 8), null);
    expect(overtaken(tap, [mine, standIn], LINK, ['e3'], FACTS)).toBe(false);
  });
});

describe('resyncStep', () => {
  const start = {
    key: 'k1',
    type: 'x.clock',
    payload: running('A', 0),
    rulesVersion: 1,
    createdAt: new Date(1000).toISOString(),
    attempts: 0,
  };
  const state = (pending: unknown[], ledger: LedgerEvent[], ownEventIds: string[]) =>
    ({
      bootstrap: null,
      sent: null,
      sync: { ledger, queue: { pending, ownEventIds, dead: null }, inFlight: null },
    }) as unknown as MatchState;

  it('asks for one resync when a late Start of its clock type lands', () => {
    const now = { deviceMs: 11_000, offsetMs: null };
    const queued = resyncStep(NO_RESYNC, state([start], [], []), now, FACTS);
    expect(queued.taps).toEqual([]);
    const landed = state([], [ledgerEvent('e1', 1, start.payload, null)], ['e1']);
    const stepped = resyncStep(queued.memory, landed, now, FACTS);
    expect(stepped.taps).toEqual([{ kind: 'clock', running: true, elapsed: 10 }]);
    expect(resyncStep(stepped.memory, landed, now, FACTS).taps).toEqual([]);
  });

  it('asks for none when a period event of its type stands after the Start', () => {
    const now = { deviceMs: 11_000, offsetMs: null };
    const queued = resyncStep(NO_RESYNC, state([start], [], []), now, FACTS);
    const events = [
      ledgerEvent('e1', 1, start.payload, null),
      ledgerEvent('e2', 2, {}, OTHER_LINK, 'x.period'),
    ];
    expect(resyncStep(queued.memory, state([], events, ['e1']), now, FACTS).taps).toEqual([]);
  });

  it('takes a running clock tap for a Start only on a stopped clock', () => {
    const now = { deviceMs: 11_000, offsetMs: null };
    const already = ledgerEvent('e1', 1, running('A', 0), OTHER_LINK);
    const marker = ledgerEvent('e2', 2, {}, OTHER_LINK, 'x.period');
    const waits = (ledger: LedgerEvent[]) =>
      resyncStep(NO_RESYNC, state([start], ledger, []), now, FACTS).memory.waiting.has('k1');
    expect(waits([already])).toBe(false);
    expect(waits([already, marker])).toBe(true);
  });
});
