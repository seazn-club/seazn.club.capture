import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCricketSetup } from '@/hooks/useCricketSetup';
import { createFakePorts } from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

// The toss's winner is the phone's own until Bat or Bowl records it, held by side: other entrants are other players
// (owner, 2026-12-08).

type Pad = NonNullable<Parameters<typeof useCricketSetup>[0]>;

// Only the stage, the pair and what the setup's model reads are looked at here.
const padFor = (pair: string): Pad =>
  ({
    pair,
    picks: {},
    display: { stage: 'toss', innings: null },
  }) as unknown as Pad;

vi.mock('@/domain/scoring/cricketSetup', async (original) => ({
  ...(await original<object>()),
  setupStep: () => 'toss',
  setupView: () => ({}),
}));
vi.mock('@/domain/scoring/cricketPad', async (original) => ({
  ...(await original<object>()),
  cricketBreakCard: () => null,
}));

const nothing = () => undefined;
const sender = {} as Parameters<typeof useCricketSetup>[1];
const taps = {
  opening: () => true,
  arm: nothing,
  secondTouch: () => false,
  choose: nothing,
};

function mount() {
  return renderHook(({ pair }) => useCricketSetup(padFor(pair), sender, taps, nothing), {
    initialProps: { pair: 'a|b' },
    wrapper: wrapperFor(createFakePorts()),
  });
}

describe('cricket’s toss winner, held', () => {
  it('stays through a redraw of the same pair', () => {
    const view = mount();
    act(() => view.result.current.actions.pickTossWinner('second'));
    view.rerender({ pair: 'a|b' });
    expect(view.result.current.model?.tossWinner).toBe('second');
  });

  it('is dropped when the entrants change', () => {
    const view = mount();
    act(() => view.result.current.actions.pickTossWinner('second'));
    view.rerender({ pair: 'c|d' });
    expect(view.result.current.model?.tossWinner).toBeNull();
  });
});
