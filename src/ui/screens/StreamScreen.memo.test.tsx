import { act, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layout } from '@/ui/theme/tokens';
import { layOut } from '../../../test/layOut';
import { renderViewfinder } from '../../../test/renderViewfinder';

/** Renders of the memoised HUD parts, counted where each one draws its child. */
const renders = vi.hoisted(() => ({ stage: 0, action: 0, column: 0 }));

vi.mock('@/ui/components/StatusLine', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/components/StatusLine')>();
  const { createElement } = await import('react');
  return {
    ...actual,
    StatusLine: (props: ComponentProps<typeof actual.StatusLine>) => {
      renders.column += 1;
      return createElement(actual.StatusLine, props);
    },
  };
});

vi.mock('@/ui/components/PreviewBoundary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/components/PreviewBoundary')>();
  const { createElement } = await import('react');
  return {
    ...actual,
    PreviewBoundary: (props: ComponentProps<typeof actual.PreviewBoundary>) => {
      renders.stage += 1;
      return createElement(actual.PreviewBoundary, props);
    },
  };
});
vi.mock('@/ui/components/HoldAction', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/components/HoldAction')>();
  const { createElement } = await import('react');
  return {
    ...actual,
    HoldAction: (props: ComponentProps<typeof actual.HoldAction>) => {
      renders.action += 1;
      return createElement(actual.HoldAction, props);
    },
  };
});

const resetRenders = () => {
  renders.stage = 0;
  renders.action = 0;
  renders.column = 0;
};

/**
 * M7 (AGENTS §8): React.memo on the HUD is load-bearing, so it has to skip.
 * A change the stage and the action do not show re-renders the
 * status line (in the camera half's strip, under the box) and nothing of theirs:
 * `stage` counts the preview's boundary, drawn on every render of the camera
 * box, which the line never reaches.
 */
describe('the viewfinder re-renders only what changed', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('ticks the hold’s countdown without re-rendering the stage or Stop', async () => {
    const view = await renderViewfinder();
    act(() => view.engine.scene('holding'));
    const held = view.engine.getSnapshot().state;
    if (held.kind !== 'reconnecting') throw new Error('the holding scene is not a hold');
    const next = held.holdRemainingSeconds - 1;
    resetRenders();
    act(() => view.engine.forceState({ ...held, holdRemainingSeconds: next }));
    expect(
      screen.getByText(`Uplink lost — holding, ${next} s of ${held.holdWindowSeconds}`),
    ).toBeTruthy();
    expect(renders).toMatchObject({ stage: 0, action: 0 });
  });

  // The picture's size is a memo over the half and the label's height. Until both have been laid out it is null, and a
  // dependency added to that memo (the status line, say) recomputes a null to a null and shows nothing. Once the half
  // and the label are laid out the memo holds a size, a recompute on every tick is a new object, and the preview in the
  // box re-renders once a second: so the tick is proved here, with the picture sized, and not only before it.
  it('ticks the hold’s countdown without re-rendering the stage once the picture is sized', async () => {
    const view = await renderViewfinder();
    act(() => view.engine.scene('holding'));
    layOut(screen.getByTestId('camera-half'), { width: 494, height: 332 });
    layOut(screen.getByTestId('match-label'), { width: 494 - 2 * layout.stripPadH, height: 44 });
    // Sized: a two-line label (44) leaves the box 222 dp tall of the 332 (804 × 332, the ruling's): the strip is 66
    // and the label, 110. The unmeasured one would be 178 tall (the strip's worst case, 154: C2, D2 §4.4).
    expect(parseFloat(getComputedStyle(screen.getByTestId('camera-box')).height)).toBeCloseTo(
      222,
      2,
    );
    const held = view.engine.getSnapshot().state;
    if (held.kind !== 'reconnecting') throw new Error('the holding scene is not a hold');
    for (let tick = 1; tick <= 3; tick += 1) {
      const next = held.holdRemainingSeconds - tick;
      resetRenders();
      act(() => view.engine.forceState({ ...held, holdRemainingSeconds: next }));
      expect(
        screen.getByText(`Uplink lost — holding, ${next} s of ${held.holdWindowSeconds}`),
      ).toBeTruthy();
      expect(renders, `tick ${tick}`).toMatchObject({ stage: 0, action: 0 });
    }
  });

  // The box shows its size: a new size is a change the stage shows.
  it('counts at all with the picture sized: a change the stage shows re-renders it', async () => {
    await renderViewfinder();
    layOut(screen.getByTestId('camera-half'), { width: 494, height: 360 });
    layOut(screen.getByTestId('match-label'), { width: 494 - 2 * layout.stripPadH, height: 44 });
    resetRenders();
    layOut(screen.getByTestId('camera-half'), { width: 494, height: 332 });
    expect(renders.stage).toBeGreaterThan(0);
  });

  it('says Back’s line on air without re-rendering the stage or Stop', async () => {
    const view = await renderViewfinder();
    act(() => view.engine.scene('live'));
    resetRenders();
    act(() => void view.back.press());
    expect(screen.getByText('Stop the broadcast first — hold Stop.')).toBeTruthy();
    expect(renders).toMatchObject({ stage: 0, action: 0 });
  });

  // Nothing the viewfinder projects changed, so the column gets the same view
  // object and skips whole: the projection's memo, not only its parts'.
  it('moves the column to the other side without re-rendering it or the stage', async () => {
    const view = await renderViewfinder();
    act(() => view.engine.scene('holding'));
    resetRenders();
    await act(() => view.ports.streamSettings.set({ side: 'left' }));
    expect(renders).toEqual({ stage: 0, action: 0, column: 0 });
  });

  it('counts at all: a change they show re-renders them', async () => {
    // A quiet phone: an uncharged one says Not charging in the strip's one line, and the status line (counted here as
    // `column`) is then not drawn at all.
    const view = await renderViewfinder({}, { quiet: true });
    resetRenders();
    act(() => view.engine.scene('live'));
    expect(renders.action).toBeGreaterThan(0);
    expect(renders.column).toBeGreaterThan(0);
    layOut(screen.getByTestId('camera-half'), { width: 494, height: 332 });
    expect(renders.stage).toBeGreaterThan(0);
  });
});
