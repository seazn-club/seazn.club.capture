import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUndoCooldown } from '@/hooks/useUndoCooldown';

// Owner, 2026-12-08: after one Undo, Undo waits 3 s, counting down, so a second tap cannot take back a second thing.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const second = () => act(() => vi.advanceTimersByTime(1000));

function mount() {
  return renderHook(() => useUndoCooldown());
}

describe('useUndoCooldown', () => {
  it('counts 3, 2, 1 and is over after 3 s', () => {
    const view = mount();
    expect(view.result.current.seconds).toBe(0);
    act(() => view.result.current.run(() => true));
    expect(view.result.current.seconds).toBe(3);
    second();
    expect(view.result.current.seconds).toBe(2);
    second();
    expect(view.result.current.seconds).toBe(1);
    second();
    expect(view.result.current.seconds).toBe(0);
  });

  it('a second press in the same tick makes no second Undo', () => {
    const view = mount();
    const undo = vi.fn(() => true);
    act(() => {
      view.result.current.run(undo);
      view.result.current.run(undo);
    });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('a press during the wait does nothing, up to the last millisecond; after it, Undo is made again', () => {
    const view = mount();
    const undo = vi.fn(() => true);
    act(() => view.result.current.run(undo));
    second();
    second();
    act(() => vi.advanceTimersByTime(999));
    act(() => view.result.current.run(undo));
    expect(undo).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1));
    act(() => view.result.current.run(undo));
    expect(undo).toHaveBeenCalledTimes(2);
    expect(view.result.current.seconds).toBe(3);
  });

  it('an Undo that was not made (refused, or counted once) starts no wait', () => {
    const view = mount();
    const refused = vi.fn(() => false);
    act(() => view.result.current.run(refused));
    expect(view.result.current.seconds).toBe(0);
    act(() => view.result.current.run(refused));
    expect(refused).toHaveBeenCalledTimes(2);
  });

  it('unmounting in the wait leaves no timer', () => {
    const view = mount();
    act(() => view.result.current.run(() => true));
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a new pad starts with no wait', () => {
    const first = mount();
    act(() => first.result.current.run(() => true));
    first.unmount();
    expect(mount().result.current.seconds).toBe(0);
  });
});
