import { describe, expect, it } from 'vitest';
import type { MatchQueue, QueuedEvent } from '@/domain/scoring/queue';
import { createLogger } from '@/services/logger';
import { createRingRecord } from '@/services/sessionRecord';
import { createTapQueueStore } from '@/services/tapQueueStore';
import { createMemoryQueueFiles } from '../../test/memoryQueueFiles';

// Web PR #1377: a tap carries the entrants the screen showed when it was made, and keeps them through a kill. A tap
// stored without them (an older build's) reads back without them.

const FIXTURE = '6f0c5a52-3d1e-4a0b-8f55-0c2f6d7b9e10';
const SIDES = { home: 'ent-home', away: 'ent-away' };

const tap = (overrides: Partial<QueuedEvent> = {}): QueuedEvent => ({
  key: 'a2f4c3d1-7a60-4d5e-9b0c-1e2f3a4b5c6d',
  type: 'badminton.rally',
  payload: { wonBy: 'ent-home' },
  rulesVersion: 2,
  createdAt: '2026-12-08T09:27:44.000Z',
  attempts: 0,
  ...overrides,
});

const queue = (pending: readonly QueuedEvent[]): MatchQueue => ({
  fixtureId: FIXTURE,
  label: 'Match 4',
  pending,
  ownEventIds: [],
  dead: null,
});

function storeOver(files = createMemoryQueueFiles()) {
  const logger = createLogger({ record: createRingRecord(), now: () => 0 });
  return { store: createTapQueueStore({ files, logger }), files };
}

const loadRaw = async (stored: unknown) => {
  const files = createMemoryQueueFiles();
  files.files.set(
    `${FIXTURE}.json`,
    JSON.stringify({ v: 1, ...queue([]), pending: [{ ...tap(), sides: stored }] }),
  );
  return (await storeOver(files).store.load(FIXTURE))?.pending;
};

describe('a tap’s sides in the queue file', () => {
  it('round-trip, home and away each in its own place', async () => {
    const { store } = storeOver();
    await store.save(queue([tap({ sides: SIDES })]));
    expect((await store.load(FIXTURE))?.pending).toEqual([tap({ sides: SIDES })]);
  });

  it('are not made up for a tap stored without them', async () => {
    const { store, files } = storeOver();
    await store.save(queue([tap()]));
    expect((await store.load(FIXTURE))?.pending[0]).not.toHaveProperty('sides');
    expect(files.files.get(`${FIXTURE}.json`)).not.toContain('sides');
  });

  it.each([null, 'ent-home', {}, { home: 'ent-home' }, { away: 'ent-away' }, { home: 1, away: 2 }])(
    'read %j as none, and keep the tap',
    async (garbled) => {
      expect(await loadRaw(garbled)).toEqual([tap()]);
    },
  );
});
