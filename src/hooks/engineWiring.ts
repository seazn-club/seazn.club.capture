import type { CaptureEnginePort } from '@/engine/CaptureEnginePort';
import { createAbsentCaptureEngine } from '@/engine/absentCaptureEngine';
import { createFakeCaptureEngine, type FakeCaptureEngine } from '@/engine/FakeCaptureEngine';
import { createNativeCaptureEngine, type NativeCaptureEngine } from '@/engine/nativeCaptureEngine';
import type { CaptureEngineNative } from '@/engine/nativeModule';
import { viewersLatchOf } from '@/hooks/viewersLatch';
import type { Logger } from '@/services/logger';
import {
  createRoutedRecord,
  recordGoesNative,
  type RingRecord,
  type SessionRecord,
} from '@/services/sessionRecord';

export type WiredEngine = {
  readonly engine: CaptureEnginePort;
  /** The fake's extra controls, for the development-only buttons. */
  readonly devEngine: FakeCaptureEngine | null;
  /** The bridge, for the dev probe's `settled()` and the routed record's `forward`. */
  readonly native: NativeCaptureEngine | null;
  /** False only for the absent engine: this phone cannot stream (iPhone design §5.1). */
  readonly liveStream: boolean;
};

/**
 * CD24: a release build always wires native when the module loads. A
 * development build wires the fake only on `EXPO_PUBLIC_FAKE_ENGINE=1`, so
 * the fake can never ship by accident. No module (iOS in S1, web) wires the
 * absent engine, which ends any pair fatal-error and named (CD23).
 */
export function chooseEngine(input: {
  dev: boolean;
  fakeFlag: string | undefined;
  native: CaptureEngineNative | null;
  now: () => number;
  onRecordLine: (line: string) => void;
  /** N38: native's pinned lines, for the ring to adopt ahead of its lines (`RingRecord.adoptPins`). */
  onRecordPins: (pins: readonly string[]) => void;
}): WiredEngine {
  const wired = wiredEngine(input);
  // Owner, 2026-11-26: the viewers' picture latch is born with the engine, so it sees every snapshot from the first,
  // whatever screen is drawn (PR #78 review).
  viewersLatchOf(wired.engine);
  return wired;
}

function wiredEngine(input: Parameters<typeof chooseEngine>[0]): WiredEngine {
  if (input.dev && input.fakeFlag === '1') {
    const fake = createFakeCaptureEngine(input.now);
    return { engine: fake, devEngine: fake, native: null, liveStream: true };
  }
  if (input.native === null) {
    const engine = createAbsentCaptureEngine(input.now);
    return { engine, devEngine: null, native: null, liveStream: false };
  }
  const native = createNativeCaptureEngine(input.native, {
    onRecordLine: input.onRecordLine,
    onRecordPins: input.onRecordPins,
    now: input.now,
  });
  return { engine: native, devEngine: null, native, liveStream: true };
}

/**
 * The session record as wired (CD7, M16): a JS line goes to native's record
 * while native holds a pairing, and to the ring otherwise; native's lines come
 * back to the ring (`onRecordLine`), so the ring stays the one view. C4c carry
 * (b): the kind is the one native reports when the line is written, read at
 * once from the bridge (`currentKind`), never the JS snapshot's, which may lag
 * it by up to a tick while Expo delivers the event.
 */
export function routedRecordFor(ring: RingRecord, wired: WiredEngine): SessionRecord {
  const { native } = wired;
  return createRoutedRecord(ring, {
    active: () =>
      recordGoesNative(
        native !== null,
        native?.currentKind() ?? wired.engine.getSnapshot().state.kind,
      ),
    forward: (entry) => native?.forward(entry),
  });
}

/**
 * Stage A, Task 7, fix round 1 (carry 8 on the JS path): a broadcast's watch URL, whose path can be a token (a
 * Seazn-hosted broadcast's, web T7), never reaches a line JS builds, whether it goes to the ring or to native's record.
 * Each new one the engine reports is masked from the moment JS has it, in the logger's link bucket (no session put in
 * hand, N7). Fix round 2: protected again at every snapshot (one call a second), so a URL evicted from that capped
 * bucket by newer links is masked again within a second. Returns the unsubscribe.
 */
export function protectWatchUrls(
  engine: CaptureEnginePort,
  logger: Pick<Logger, 'protectLink'>,
): () => void {
  const read = (): void => {
    logger.protectLink(engine.getSnapshot().broadcast?.playbackUrl ?? ''); // '' is ignored by protectLink
  };
  read();
  return engine.subscribe(read);
}
