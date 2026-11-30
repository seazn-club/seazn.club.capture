import { afterEach, describe, expect, it } from 'vitest';
import { FakeNativeModule } from '@/engine/testing/FakeNativeModule';
import { vectorWire } from '@/engine/wire/vectorWire';
import {
  chooseEngine,
  protectWatchUrls,
  routedRecordFor,
  type WiredEngine,
} from '@/hooks/engineWiring';
import { createLogger, LINK_SECRETS } from '@/services/logger';
import { createRingRecord } from '@/services/sessionRecord';

const NOW = 1_790_000_000_000;
/** Made up (AGENTS §13): a watch URL whose path is a token, as a Seazn-hosted broadcast's is (web T7). */
const TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJtYWRlLXVwIn0.bWFkZS11cA';
const WATCH = `https://customer-x.cloudflarestream.com/${TOKEN}/manifest/video.m3u8`;
const quiet = { now: () => NOW, onRecordPins: () => undefined };

const live = () => {
  const wire = vectorWire('live-telemetry');
  return { ...wire, broadcast: { ...(wire.broadcast as object), playbackUrl: WATCH } };
};
const macrotask = () => new Promise((done) => setTimeout(done, 0));

const wiredHere: WiredEngine[] = [];
afterEach(() => {
  for (const wired of wiredHere.splice(0)) wired.native?.dispose();
});

/**
 * Stage A, Task 7, fix round 1 (carry 8 on the JS path): the watch URL native hands JS in the snapshot never reaches
 * a record line JS builds, in the ring (Send record) or handed to native's record. The real logger, ring and routing,
 * over the fake module. Native's own masking of what it is handed is BridgeCoreOverlayTest's.
 */
describe("the snapshot's watch URL in JS's record", () => {
  it('no JS line built while a snapshot carries it holds it, whichever record it goes to', async () => {
    const shared: { current?: unknown } = { current: live() };
    const native = new FakeNativeModule(shared);
    const ring = createRingRecord();
    const wired = chooseEngine({
      dev: false,
      fakeFlag: undefined,
      native,
      onRecordLine: ring.appendLine,
      ...quiet,
    });
    wiredHere.push(wired);
    // As `createNativePorts` wires them.
    const logger = createLogger({ record: routedRecordFor(ring, wired), now: () => NOW });
    protectWatchUrls(wired.engine, logger);
    logger.protect({ secrets: ['made-up-pairing-token'], streamIds: [] });
    native.emit('onSnapshot', live());
    await macrotask();
    expect(wired.engine.getSnapshot().broadcast?.playbackUrl).toBe(WATCH);

    // While native holds the broadcast: to native's record.
    logger.warn('player.failed', { message: `could not open ${WATCH}`, playbackUrl: WATCH });
    // Native has reset ahead of its queued snapshot (C4c): the same line goes to the ring.
    shared.current = vectorWire('idle');
    logger.warn('player.failed', { message: `could not open ${WATCH}` });

    expect(native.logged).toHaveLength(1);
    expect(ring.lines()).toHaveLength(1);
    const built = [...ring.lines(), ...native.logged.map((line) => JSON.stringify(line))];
    for (const line of built) {
      expect(line).not.toContain(WATCH);
      expect(line).not.toContain(TOKEN);
    }
  });

  it('protects the watch URL again at each snapshot, so one evicted from the link bucket is masked again', async () => {
    const shared: { current?: unknown } = { current: live() };
    const native = new FakeNativeModule(shared);
    const ring = createRingRecord();
    const wired = chooseEngine({
      dev: false,
      fakeFlag: undefined,
      native,
      onRecordLine: ring.appendLine,
      ...quiet,
    });
    wiredHere.push(wired);
    const logger = createLogger({ record: routedRecordFor(ring, wired), now: () => NOW });
    protectWatchUrls(wired.engine, logger);
    logger.protect({ secrets: ['made-up-pairing-token'], streamIds: [] });
    native.emit('onSnapshot', live());
    await macrotask();
    // A day of scoring links fills the bucket the watch URL is in (the newest LINK_SECRETS) and evicts it.
    for (let n = 0; n < LINK_SECRETS; n += 1) logger.protectLink(`dl_made-up-link-${n}`);
    // The next 1 Hz snapshot carries the same URL: it is protected again.
    native.emit('onSnapshot', { ...live(), reportedAtMs: NOW + 1_000 });
    await macrotask();
    shared.current = vectorWire('idle');
    logger.warn('player.failed', { message: `could not open ${WATCH}` });
    expect(ring.lines()).toHaveLength(1);
    expect(ring.lines()[0]).not.toContain(WATCH);
    expect(ring.lines()[0]).not.toContain(TOKEN);
  });
});
