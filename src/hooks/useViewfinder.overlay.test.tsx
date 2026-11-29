import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_SILENT_MS } from '@/hooks/engineSilence';
import { useViewfinder } from '@/hooks/useViewfinder';
import { createFakePorts, TEST_NOW } from '../../test/fakePorts';
import { savedStreamCode } from '../../test/fixtures/savedStream';
import { pairCode } from '../../test/pairCode';
import { wrapperFor } from '../../test/renderWithPorts';

/** Stage A task 4: a score line is the strip's line until something that matters more says itself. */
describe('the score line in the viewfinder', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('engine silent beats a score line', () => {
    const fakes = createFakePorts();
    pairCode(fakes.engine, savedStreamCode());
    fakes.engine.forceState({ kind: 'publishing', transport: 'srt', sinceEpochMs: 1 });
    act(() => fakes.engine.setOverlay('stale'));
    const view = renderHook(() => useViewfinder(), { wrapper: wrapperFor(fakes) });
    expect(view.result.current.statusKey).toBe('stream.status.scoreStale');
    act(() => fakes.engine.suspend());
    act(() => {
      fakes.setNow(new Date(TEST_NOW.getTime() + ENGINE_SILENT_MS + 1));
      vi.advanceTimersByTime(1_000);
    });
    expect(view.result.current.statusKey).toBe('stream.status.engineSilent');
  });
});
