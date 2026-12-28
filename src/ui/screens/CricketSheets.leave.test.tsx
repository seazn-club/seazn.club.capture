import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CricketStep } from '@/domain/scoring/cricketTypes';
import en from '@/i18n/en.json';
import { CricketStandingSheet } from '@/ui/screens/CricketSheets';
import { TEST_NOW } from '../../../test/fakePorts';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The over-end sheet covers the pad's top bar, its dim takes no tap and it has no Cancel, so it carries its own way
// back (iPhone design §5.5a): an iPhone has no system Back.

const STEP: CricketStep = {
  name: 'nextBowler',
  title: { key: 'scoring.cricket.players.in' },
  body: null,
  options: [],
};

describe('the over-end sheet', () => {
  it.each([
    ['with an Undo', true, 1],
    ['without an Undo', false, 0],
  ] as const)('has a way back that records nothing, %s', (_, undo, undoButtons) => {
    let now = TEST_NOW.getTime();
    const calls = { leave: vi.fn(), choose: vi.fn(), undo: vi.fn() };
    renderWithPorts(
      <CricketStandingSheet
        step={STEP}
        undo={undo}
        more={false}
        onChoose={calls.choose}
        onUndo={calls.undo}
        onPlayers={vi.fn()}
        onMore={vi.fn()}
        onLeave={calls.leave}
      />,
      { clock: () => new Date(now) },
    );
    expect(screen.queryAllByRole('button', { name: en['scoring.pad.undo'] })).toHaveLength(
      undoButtons,
    );
    now += 1_000;
    act(() => fireEvent.click(screen.getByRole('button', { name: en['stream.home'] })));
    expect(calls.leave).toHaveBeenCalledTimes(1);
    expect(calls.choose).not.toHaveBeenCalled();
    expect(calls.undo).not.toHaveBeenCalled();
  });
});
