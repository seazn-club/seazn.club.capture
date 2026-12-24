import { act, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEEP_AFTER_DROP_MS } from '@/domain/credentials/uploadCredential';
import { encodeSavedCode, type SavedCode } from '@/domain/mode/savedCode';
import { useEngineFollow } from '@/hooks/useEngineFollow';
import { useReopenGate } from '@/hooks/useReopenGate';
import { STORE_KEYS } from '@/services/modeStore';
import { createUploadCredentialStore } from '@/services/uploadCredentialStore';
import { panelClose } from '../../test/codePanel';
import { createFakePorts, readRecord, type FakePorts } from '../../test/fakePorts';
import { savedCourtCode, savedStreamCode } from '../../test/fixtures/savedStream';
import { captureRaw, FIXTURE_TOKEN } from '../../test/fixtures/wire';
import { pairCode } from '../../test/pairCode';
import { flush as flushApp, launchApp, scanFromHome, type LaunchedApp } from '../../test/routedApp';
import { wrapperFor } from '../../test/renderWithPorts';

const code = savedStreamCode();
/** Another camera position of the same match: another code to the identity rules (C7). */
const other = savedStreamCode({
  raw: captureRaw({ slot: 2, tok: 'tok-other-000000000000' }),
  slot: 2,
});
const inStream = (saved: SavedCode = code) => ({
  [STORE_KEYS.active]: 'stream',
  [STORE_KEYS.code('stream')]: encodeSavedCode(saved),
});

/** Shell's two hooks, in its order, over fake ports whose engine already holds `paired`. */
async function shell(options: { saved?: SavedCode | null; paired?: SavedCode | null } = {}) {
  const saved = options.saved === undefined ? code : options.saved;
  const paired = options.paired === undefined ? saved : options.paired;
  const fakes = createFakePorts(saved === null ? {} : { kvSeed: inStream(saved) });
  if (paired !== null) pairCode(fakes.engine, paired);
  const view = renderHook(
    () => {
      useReopenGate(true);
      useEngineFollow();
    },
    { wrapper: wrapperFor(fakes) },
  );
  await flush();
  return { ...fakes, view };
}

const flush = (ms = 10) => act(() => vi.advanceTimersByTimeAsync(ms));
const savedOf = (fakes: FakePorts) => {
  const snapshot = fakes.ports.modeStore.getSnapshot();
  return snapshot.status === 'ready' ? snapshot.saved.codes.stream : 'loading';
};

/**
 * The amendment's _The engine port_ and _Process death and reopen_: JS applies
 * native's word to the saved code on every snapshot, and shows /stream while
 * a broadcast is held.
 */
describe('useEngineFollow: native’s word on the saved code', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('forgets the code an unasked unpair names, and goes Home, once', async () => {
    const fakes = await shell();
    expect(fakes.navigation.current()).toBe('stream');
    const forget = vi.spyOn(fakes.ports.modeStore, 'forget');
    // M-5: the phone is slow to delete, so the code is still saved while
    // native's 1 Hz reports keep re-emitting the snapshot that names it.
    const remove = fakes.kv.delete;
    let release = () => undefined as void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(fakes.kv, 'delete').mockImplementation(async (key) => {
      await slow;
      return remove(key);
    });
    act(() => fakes.engine.hear({ word: 'replaced' }));
    await flush(3_000);
    expect(fakes.engine.getSnapshot().unpaired).toMatchObject({ slot: 1 });
    expect(savedOf(fakes)).toBeDefined();
    // Three reports, each still naming the code it is forgetting: no second write.
    expect(forget).toHaveBeenCalledTimes(1);
    act(() => release());
    await flush();
    expect(savedOf(fakes)).toBeUndefined();
    expect(fakes.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
    expect(fakes.navigation.current()).toBe('home');
    await flush(3_000);
    expect(forget).toHaveBeenCalledTimes(1);
  });

  it('forgets the saved code and goes Home on the notification’s Forget (R6)', async () => {
    const fakes = await shell();
    act(() => fakes.engine.notificationForget());
    await flush();
    expect(fakes.engine.getSnapshot().unpaired).toMatchObject({ reason: 'forgotten', slot: 1 });
    expect(savedOf(fakes)).toBeUndefined();
    expect(fakes.navigation.current()).toBe('home');
  });

  // Spec §9 and §7 (R4): the notification's Forget drops the code like Home's, so the upload credential's 24 h start
  // then, on the real credential store over the ports' own key-value and mode stores.
  it('starts the upload credential’s 24 h on the notification’s Forget (R4)', async () => {
    const fakes = await shell();
    const credentials = createUploadCredentialStore({
      kv: fakes.kv,
      modeStore: fakes.ports.modeStore,
      clock: fakes.ports.clock,
      logger: fakes.ports.logger,
      enabled: true,
    });
    await flush();
    expect(await credentials.current()).toMatchObject({ token: FIXTURE_TOKEN, expiresAtMs: null });
    act(() => fakes.engine.notificationForget());
    await flush();
    expect(fakes.engine.getSnapshot().unpaired).toMatchObject({ reason: 'forgotten' });
    expect(await credentials.current()).toMatchObject({
      token: FIXTURE_TOKEN,
      expiresAtMs: fakes.ports.clock().getTime() + KEEP_AFTER_DROP_MS,
    });
  });

  it('ignores the notification’s Forget while a broadcast is held (a late tap)', async () => {
    const fakes = await shell();
    act(() => fakes.engine.send({ kind: 'start' }));
    await flush(5_000);
    act(() => fakes.engine.notificationForget());
    await flush();
    expect(fakes.engine.getSnapshot().unpaired).toBeNull();
    expect(savedOf(fakes)).toEqual(code);
  });

  it('keeps the saved code when the unpair names another code', async () => {
    const fakes = await shell({ paired: other });
    act(() => fakes.engine.hear({ word: 'replaced' }));
    await flush();
    expect(fakes.engine.getSnapshot().unpaired).toMatchObject({ slot: 2 });
    expect(savedOf(fakes)).toEqual(code);
  });

  // Spec §5: the leave for Home is StreamScreen's (useEndedToHome), not the follow's, and no viewfinder is mounted here.
  it('forgets the code on the operator’s Stop, and does not move the route itself', async () => {
    const fakes = await shell();
    act(() => fakes.engine.send({ kind: 'start' }));
    await flush(5_000);
    act(() => fakes.engine.send({ kind: 'stop' }));
    await flush();
    expect(fakes.engine.getSnapshot().state).toMatchObject({
      kind: 'ended',
      reason: 'operator-stopped',
    });
    expect(savedOf(fakes)).toBeUndefined();
    expect(fakes.navigation.current()).toBe('stream');
  });

  // Court stream (spec 2026-11-14 §6.3, O5): a court's Stop ends the match, not the pairing, so the forget rule never
  // fires and the code stays saved for the court's next match. Its twin is the test above, on a fixture's code.
  it('keeps a court code on the operator’s Stop: native stays paired, the forget rule does not fire', async () => {
    const court = savedCourtCode();
    const fakes = await shell({ saved: court });
    expect(fakes.engine.getSnapshot().pairing?.court).toBe('Court 2');
    const forget = vi.spyOn(fakes.ports.modeStore, 'forget');
    act(() => fakes.engine.send({ kind: 'start' }));
    await flush(5_000);
    expect(fakes.engine.getSnapshot().state.kind).toBe('publishing');
    act(() => fakes.engine.send({ kind: 'stop' }));
    await flush();
    expect(fakes.engine.getSnapshot().state).toEqual({ kind: 'paired' });
    expect(fakes.engine.getSnapshot().lastEnd).toBe('stopped');
    // Four questions (1): native's 1 Hz reports re-run the follow; a second Stop holds nothing to stop.
    act(() => fakes.engine.send({ kind: 'stop' }));
    await flush(3_000);
    expect(savedOf(fakes)).toEqual(court);
    expect(forget).not.toHaveBeenCalled();
    expect(fakes.navigation.current()).toBe('stream');
  });

  // Review Focus 1: the organiser withdrew the court link mid-match (a 401 held), then the Stop: the code is dead.
  it('forgets a court code stopped after a held 401', async () => {
    const court = savedCourtCode();
    const fakes = await shell({ saved: court });
    act(() => fakes.engine.send({ kind: 'start' }));
    await flush(5_000);
    act(() => fakes.engine.hear({ word: 'code-ended' }));
    act(() => fakes.engine.send({ kind: 'stop' }));
    await flush();
    expect(fakes.engine.getSnapshot().state).toMatchObject({
      kind: 'ended',
      reason: 'operator-stopped',
    });
    expect(savedOf(fakes)).toBeUndefined();
  });

  it('marks a permanent failure tapToPair and keeps the code; pairing it again clears the mark', async () => {
    const fakes = await shell();
    const tap = () => {
      const saved = savedOf(fakes);
      return typeof saved === 'object' ? saved.stream?.tapToPair : saved;
    };
    act(() => fakes.engine.scene('fatal'));
    await flush();
    expect(fakes.engine.getSnapshot().state).toMatchObject({
      kind: 'ended',
      reason: 'fatal-error',
    });
    expect(tap()).toBe(true);
    expect(fakes.navigation.current()).toBe('stream');
    // The mark is on disk too, for the next cold start.
    const stored = fakes.kv.entries.get(STORE_KEYS.code('stream')) ?? '';
    expect(JSON.parse(stored)).toMatchObject({ stream: { tapToPair: true } });
    act(() => fakes.engine.send({ kind: 'reset' }));
    await flush();
    expect(tap()).toBe(true);
    act(() => pairCode(fakes.engine, code));
    await flush();
    expect(tap()).toBe(false);
  });

  // Ruling M-5: a fatal end over a code the server has ended (codeEndedPending) is as dead as the one the operator's
  // Stop leaves, so the code is forgotten, not kept and marked tapToPair; its positive pair is the test above,
  // where a fatal end WITHOUT the flag keeps the code and marks it.
  it('forgets the code a fatal end over a 401 names, and marks nothing', async () => {
    const fakes = await shell();
    act(() => fakes.engine.send({ kind: 'start' }));
    await flush(5_000);
    act(() => fakes.engine.hear({ word: 'code-ended' }));
    expect(fakes.engine.getSnapshot().codeEndedPending).toBe(true);
    act(() =>
      fakes.engine.forceState({ kind: 'ended', reason: 'fatal-error', durationMs: 754_000 }),
    );
    await flush();
    expect(fakes.engine.getSnapshot().state).toMatchObject({
      kind: 'ended',
      reason: 'fatal-error',
    });
    expect(savedOf(fakes)).toBeUndefined();
    expect(fakes.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
  });

  it('leaves another code’s failure alone', async () => {
    const fakes = await shell({ saved: code, paired: other });
    act(() => fakes.engine.scene('fatal'));
    await flush();
    expect(savedOf(fakes)).toEqual(code);
  });

  it('changes nothing in the store with nothing saved, whatever native says', async () => {
    const fakes = await shell({ saved: null, paired: code });
    const forget = vi.spyOn(fakes.ports.modeStore, 'forget');
    const mark = vi.spyOn(fakes.ports.modeStore, 'markTapToPair');
    for (const say of [{ word: 'replaced' }, { word: 'taken' }] as const) {
      act(() => fakes.engine.hear(say));
      await flush();
    }
    act(() => fakes.engine.scene('fatal'));
    await flush();
    expect([forget.mock.calls.length, mark.mock.calls.length]).toEqual([0, 0]);
    expect(fakes.kv.entries.size).toBe(0);
  });

  it('acts on nothing for a saved code it cannot read', async () => {
    const unreadable = savedStreamCode({ raw: '{}' });
    const fakes = await shell({ saved: unreadable, paired: code });
    const forget = vi.spyOn(fakes.ports.modeStore, 'forget');
    act(() => fakes.engine.hear({ word: 'replaced' }));
    await flush();
    expect(forget).not.toHaveBeenCalled();
    expect(savedOf(fakes)).toEqual(unreadable);
  });

  it('records a refused write, and does not retry it for the same saved code', async () => {
    const fakes = await shell();
    vi.spyOn(fakes.kv, 'delete').mockRejectedValue(new Error('keystore locked'));
    act(() => fakes.engine.hear({ word: 'replaced' }));
    await flush(3_000);
    const refused = readRecord(fakes.record).filter(
      (entry) => entry.event === 'store.write-refused',
    );
    expect(refused.map((entry) => entry.fields)).toEqual([{ action: 'forget' }]);
  });
});

describe('useEngineFollow: the route follows a broadcast', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('moves Home to /stream when a broadcast becomes held', async () => {
    const fakes = await shell();
    fakes.navigation.go('home');
    act(() => fakes.engine.hear({ word: 'go-live', cause: 'organiser' }));
    await flush();
    expect(fakes.navigation.current()).toBe('stream');
  });

  it.each(['streamSettings'] as const)(
    'leaves %s where it is: it is inside Live Stream already (M22)',
    async (route) => {
      const fakes = await shell();
      fakes.navigation.go(route);
      act(() => fakes.engine.hear({ word: 'go-live', cause: 'organiser' }));
      await flush();
      expect(fakes.navigation.current()).toBe(route);
    },
  );

  it('never moves Home to /stream for a pairing that is not on air', async () => {
    const fakes = await shell();
    fakes.navigation.go('home');
    await flush(3_000);
    expect(fakes.navigation.current()).toBe('home');
  });
});

/**
 * The sequence after the rule (TEST-STRATEGY: a second call): the code native
 * ended is scanned again from Home. Its fresh save is not the code native
 * named, though the snapshot still names that identity until native pairs it
 * again (native's `unpaired` lives as long as Idle does; Projection.kt).
 */
describe('useEngineFollow: the same code scanned again', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const launchPaired = () =>
    launchApp({ kvSeed: inStream(), prepare: (fakes) => pairCode(fakes.engine, code) });
  const expectPairedOnStream = (app: LaunchedApp) => {
    expect(app.nav.current()).toBe('stream');
    expect(app.engine.getSnapshot().state.kind).toBe('paired');
    expect(app.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
  };

  it('keeps the fresh save after an unasked unpair named the same code', async () => {
    const app = await launchPaired();
    act(() => app.engine.hear({ word: 'replaced' }));
    await flushApp();
    expect(app.nav.current()).toBe('home');
    expect(app.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
    // Task 29: Home says why first; the operator closes it to reach the tiles.
    act(() => panelClose().click());
    await scanFromHome(app, code.raw);
    await flushApp(3_000);
    expectPairedOnStream(app);
  });

  it('keeps the fresh save after the operator’s Stop named the same code', async () => {
    const app = await launchPaired();
    act(() => app.engine.send({ kind: 'start' }));
    await flushApp(5_000);
    act(() => app.engine.send({ kind: 'stop' }));
    await flushApp();
    expect(app.kv.entries.has(STORE_KEYS.code('stream'))).toBe(false);
    // Spec §5: the Stop leaves the viewfinder for Home by itself (no Home button to press on an Ended).
    expect(app.nav.current()).toBe('home');
    await scanFromHome(app, code.raw);
    await flushApp(3_000);
    expectPairedOnStream(app);
    expect(app.engine.intents.map((intent) => intent.kind).slice(-2)).toEqual(['reset', 'pair']);
  });
});

/**
 * C4b-I2, the reviewer's probe P3: X is paired, Y is scanned from Home, and
 * the phone is slow to save Y. Native's `replaced` for X lands while Y's save
 * is still out, so the follow asks to forget X behind it. By the time that
 * write runs Y is saved: Y stays, and the app follows Y to /stream.
 */
describe('useEngineFollow: an ending that lands while another code is saved (C4b-I2)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps the code saved behind it, and does not go Home', async () => {
    const app = await launchApp({
      kvSeed: inStream(),
      prepare: (fakes) => pairCode(fakes.engine, code),
    });
    act(() => screen.getByRole('button', { name: 'Home' }).click());
    await flushApp();
    expect(app.nav.current()).toBe('home');
    const store = app.kv.set;
    let release = () => undefined as void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(app.kv, 'set').mockImplementation(async (key, value) => {
      await slow;
      return store(key, value);
    });
    await scanFromHome(app, other.raw);
    expect(app.code.calls).toHaveLength(1);
    act(() => app.engine.hear({ word: 'replaced' }));
    await flushApp();
    act(() => release());
    await flushApp(3_000);
    const saved = app.ports.modeStore.getSnapshot();
    expect(saved.status === 'ready' && saved.saved.codes.stream?.slot).toBe(2);
    expect(app.kv.entries.has(STORE_KEYS.code('stream'))).toBe(true);
    expect(app.nav.current()).toBe('stream');
    expect(app.engine.getSnapshot()).toMatchObject({
      state: { kind: 'paired' },
      pairing: { slot: 2 },
    });
  });
});
