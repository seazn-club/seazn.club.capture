import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { EngineSnapshot } from '@/engine/CaptureEnginePort';
import { FakeNativeModule } from '@/engine/testing/FakeNativeModule';
import { vectorWire } from '@/engine/wire/vectorWire';
import { chooseEngine, type WiredEngine } from '@/hooks/engineWiring';
import { EngineProvider, useEngineSelector } from '@/hooks/useCaptureEngine';

const quiet = {
  now: () => 1_790_000_000_000,
  onRecordLine: () => undefined,
  onRecordPins: () => undefined,
};
const overlayWord = (snapshot: EngineSnapshot) => snapshot.pairing?.overlay;

const wiredHere: WiredEngine[] = [];
afterEach(() => {
  for (const wired of wiredHere.splice(0)) wired.native?.dispose();
});

/**
 * Stage A, Task 7, carry 10 (c): the inert-seam check (AGENTS §13, class 1). The word native's overlay policy puts in
 * the snapshot reaches a screen through the same path a release build wires: `chooseEngine` (what `createNativePorts`
 * calls) over the native module, then `useEngineSelector` (`useSyncExternalStore`). Native's half is
 * BridgeCoreOverlayTest; the wire's is the shared vectors.
 */
describe("the score overlay's word, from native to a screen", () => {
  it('a native stale word reaches a selector, and moves when native moves', async () => {
    const native = new FakeNativeModule();
    const wired = chooseEngine({ dev: false, fakeFlag: undefined, native, ...quiet });
    wiredHere.push(wired);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <EngineProvider engine={wired.engine}>{children}</EngineProvider>
    );
    const hook = renderHook(() => useEngineSelector(overlayWord), { wrapper });
    expect(hook.result.current).toBeUndefined();

    native.emit('onSnapshot', vectorWire('paired-overlay-stale'));
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(hook.result.current).toBe('stale');

    native.emit('onSnapshot', vectorWire('paired-overlay-ready'));
    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(hook.result.current).toBe('ready');
  });
});
