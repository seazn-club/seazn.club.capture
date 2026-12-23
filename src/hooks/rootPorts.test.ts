import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSavedCode } from '@/domain/mode/savedCode';
import type { BadmintonTap } from '@/domain/scoring/badmintonPad';
import { scoringHubOf, type FocusHandle } from '@/hooks/scoringHub';
import { portsForRoots } from '@/hooks/rootPorts';
import type { Ports } from '@/hooks/usePorts';
import { SINGLES_SEED, createFakeScoringPort } from '@/services/fakeScoringPort';
import { createMemoryKeyValueStore } from '@/services/KeyValueStore';
import { createLogger } from '@/services/logger';
import { createMatchDayStore } from '@/services/matchDayStore';
import { createModeStore } from '@/services/modeStore';
import { readScoringLink, saveScoringLink } from '@/services/scoringLinkStore';
import { createRingRecord } from '@/services/sessionRecord';
import { createTapQueueStore } from '@/services/tapQueueStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import { createFakePorts, createFakeRootPorts, timerClock } from '../../test/fakePorts';
import { createMemoryQueueFiles } from '../../test/memoryQueueFiles';
import { savedMatch } from '../../test/scoringHomeFixtures';

const FIXTURE = SINGLES_SEED.fixtureId;
const HOST = 'stg.seaznsports.com';
const LINK = { origin: `https://${HOST}`, token: FAKE_SCORING_SECRET };
const NOW = '2026-12-23T10:00:00.000Z';
const START: BadmintonTap = { kind: 'start', server: 'first' };
const RALLY: BadmintonTap = { kind: 'rally', side: 'first' };

async function flush(): Promise<void> {
  for (let i = 0; i < 400; i += 1) await Promise.resolve();
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const quiet = () => createLogger({ record: createRingRecord(), now: () => 0 });

type Append = Ports['scoring']['append'];

/** `one` is the app's wiring; `each` gives every root a set of its own, as it was: the cause, pinned. */
type Wiring = 'one' | 'each';

/**
 * One phone: its disk and the server it scores to, which outlive every root and the process. `root` makes a root's
 * ports, as its layout does.
 */
async function phone(sets: Wiring = 'one') {
  const files = createMemoryQueueFiles();
  const dayFiles = createMemoryQueueFiles();
  const kv = createMemoryKeyValueStore();
  const server = createFakeScoringPort(SINGLES_SEED, { stamp: () => Date.now() });
  const sockets: ReturnType<typeof createFakePorts>['realtime'][] = [];
  await saveScoringLink(kv, FIXTURE, LINK, HOST, 'badminton');

  /** Every tap's key as it was sent, in order, and the answers a slow server is still holding. */
  const sent: string[] = [];
  const held: (() => void)[] = [];
  let slow = false;
  const append: Append = async (link, fixtureId, body) => {
    sent.push(body.idempotency_key);
    const answer = await server.append(link, fixtureId, body);
    if (slow) await new Promise<void>((resolve) => held.push(resolve));
    return answer;
  };
  const set = (): Ports => {
    const logger = quiet();
    const made = createFakePorts({
      clock: timerClock,
      kv,
      scoring: { ...server, append },
      tapQueue: createTapQueueStore({ files, logger }),
      modeStore: createModeStore(kv),
      matchDayStore: createMatchDayStore({ kv, files: dayFiles, logger }),
    });
    sockets.push(made.realtime);
    return made.ports;
  };
  const shared = portsForRoots<void>({ process: set, root: createFakeRootPorts });
  const root = (): Ports => (sets === 'one' ? shared() : set());
  return {
    root,
    kv,
    server,
    /** The Realtime subscriptions open on the phone, whichever set of ports has them. */
    open: () => sockets.flatMap((one) => one.subscriptions).filter((one) => one.open).length,
    channels: (move: 'restore' | 'drop') => sockets.forEach((one) => one[move]()),
    sent,
    slow: (on: boolean) => {
      slow = on;
    },
    /** The held answers land, in the order they were asked for. */
    answer: async () => {
      for (const land of held.splice(0)) {
        land();
        await flush();
      }
    },
    /** What a new process finds queued for the match. */
    onDisk: async () =>
      (await createTapQueueStore({ files, logger: quiet() }).load(FIXTURE))?.pending.map(
        (tap) => tap.key,
      ) ?? [],
  };
}

type Phone = Awaited<ReturnType<typeof phone>>;

/** The match's pad on a root's screen. */
async function pad(ports: Ports): Promise<FocusHandle> {
  const handle = scoringHubOf(ports).focus(FIXTURE);
  await flush();
  return handle;
}
const tap = (handle: FocusHandle, what: BadmintonTap, key: string) =>
  handle.runner.dispatch({ kind: 'tap', tap: what, key, at: NOW });

/** The pad scored one tap with no signal, and Android relaunches the activity: the old root goes in the order named. */
type OldGoes = 'first' | 'between' | 'last';
async function relaunchedMidMatch(on: Phone, goes: OldGoes): Promise<FocusHandle> {
  const old = await pad(on.root());
  on.server.goOffline(true);
  tap(old, START, 'k1');
  await flush();
  if (goes === 'first') old.release();
  const next = scoringHubOf(on.root()).focus(FIXTURE);
  if (goes === 'between') old.release();
  await flush();
  if (goes === 'last') old.release();
  await flush();
  return next;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Android relaunches the activity (a font size, a display size, a language): a second React root starts in the same JS
 * process, over the same files, and the old one goes a moment before or after (`test/rootRelaunch.test.tsx`).
 */
describe('a match scored across a relaunch', () => {
  it('loses a tap the pad had shown when each root has its own set of ports (the cause, pinned)', async () => {
    const on = await phone('each');
    const next = await relaunchedMidMatch(on, 'between');
    on.sent.length = 0;
    on.slow(true);
    on.server.goOffline(false);
    await wait(20_000);
    expect(tap(next, RALLY, 'k2')).toEqual({ ok: true });
    await flush();
    expect(await on.onDisk()).toEqual(['k1', 'k2']);
    await on.answer();
    // Two senders sent the first tap, and the old root's wrote its own queue over the pad's when its answer came.
    expect(on.sent.filter((key) => key === 'k1')).toHaveLength(2);
    expect(await on.onDisk()).toEqual([]);
  });

  const ORDERS = ['first', 'between', 'last'] as const;

  it.each(ORDERS)('loses no tap and sends none twice, the old root going %s', async (goes) => {
    const on = await phone();
    const next = await relaunchedMidMatch(on, goes);
    on.sent.length = 0;
    on.slow(true);
    on.server.goOffline(false);
    // Both wait out the backoff of the send that failed: whoever sends, sends now, and hears nothing yet.
    await wait(20_000);
    expect(on.sent).toEqual(['k1']);
    // The scorer plays on. The answer to the first tap comes only after the second is on the disk.
    expect(tap(next, RALLY, 'k2')).toEqual({ ok: true });
    await flush();
    await on.answer();
    // The app dies here: what the pad had shown is on the server or on the disk.
    expect(await on.onDisk()).toEqual(['k2']);
    await wait(1_000);
    await on.answer();
    expect(on.sent).toEqual(['k1', 'k2']);
    expect(await on.onDisk()).toEqual([]);
    const ledger = await on.server.events(LINK, FIXTURE, 0);
    expect(Array.isArray(ledger) && ledger.map((event) => event.type)).toEqual([
      'core.start',
      'badminton.rally',
    ]);
  });

  it('has one Realtime subscription and one poll, while both roots show the pad and after', async () => {
    const on = await phone();
    const reads = vi.spyOn(on.server, 'events');
    const old = await pad(on.root());
    const next = await pad(on.root());
    expect(on.open()).toBe(1);
    on.channels('restore');
    await flush();
    on.channels('drop');
    // Short of the wait that joins the channel again: the poll alone reads, every 15 s.
    const readsIn = async (ms: number) => {
      reads.mockClear();
      await wait(ms);
      return reads.mock.calls.length;
    };
    expect(await readsIn(14_000)).toBe(0);
    old.release();
    await flush();
    expect(await readsIn(2_000)).toBe(1);
    await wait(60_000);
    expect(on.open()).toBe(1);
    expect(next.runner.snapshot().kind).toBe('ready');
  });

  it('keeps the match the new root has just saved, when the old root’s sweep runs after it', async () => {
    const on = await phone();
    const old = on.root();
    await old.modeStore.load();
    const sweep = scoringHubOf(old);
    const next = on.root();
    await next.modeStore.load();
    const code = decodeSavedCode(savedMatch(FIXTURE));
    if (code === null) throw new Error('the fixture is a saved code');
    await next.modeStore.open(code);
    const played = await pad(next);
    played.release();
    await next.tapQueue.save({
      fixtureId: FIXTURE,
      label: '',
      pending: [],
      ownEventIds: [],
      dead: null,
    });
    await sweep.resume();
    await flush();
    expect((await readScoringLink(on.kv, FIXTURE, HOST)).kind).toBe('link');
  });
});

describe('the hub, which outlives the root that asked for it first', () => {
  it('keeps nothing of that root: it goes on when the root’s ports are gone', async () => {
    const root = Proxy.revocable(createFakePorts().ports, {});
    const hub = scoringHubOf(root.proxy);
    root.revoke();
    await expect(hub.resume()).resolves.toBeUndefined();
    const handle = hub.focus(FIXTURE);
    await flush();
    expect(handle.runner.snapshot()).toEqual({ kind: 'noLink' });
    handle.release();
  });
});

describe('Match Day across a relaunch', () => {
  it('keeps both matches when each root opens one at once', async () => {
    const on = await phone();
    const [old, next] = [on.root(), on.root()];
    await Promise.all([old.matchDayStore.addOpened('m-1'), next.matchDayStore.addOpened('m-2')]);
    expect(await next.matchDayStore.opened()).toEqual(['m-1', 'm-2']);
  });
});
