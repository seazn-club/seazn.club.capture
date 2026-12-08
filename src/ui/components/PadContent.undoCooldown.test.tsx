import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { badmintonPad, type BadmintonDisplay } from '@/domain/scoring/badmintonPad';
import type { PadView } from '@/domain/scoring/padView';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import type { MessageKey } from '@/i18n/messages';
import nl from '@/i18n/nl.json';
import { PadContent, type PadContentModel } from '@/ui/components/PadContent';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The kit's Undo waits 3 s after one Undo (owner, 2026-12-08), every set-based pad's, saying how long. The grey of a
// disabled button and the digits standing still are the device check's.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LIVE: BadmintonDisplay = {
  sides: { first: { players: ['A. Sharma'] }, second: { players: ['L. Chen'] } },
  context: {
    competition: 'Spring Open 2026',
    division: 'U15 Boys Singles',
    round: 'Round 1',
    match: 'Match 4',
    sides: ['A. Sharma', 'L. Chen'],
  },
  points: { first: 1, second: 0 },
  finished: [],
  server: 'first',
  court: 'right',
  game: 1,
  rules: {
    bestOf: 3,
    points: 21,
    decidingPoints: 21,
    winBy: 2,
    cap: 30,
    intervalPoint: 11,
    decidingIntervalPoint: 11,
  },
  phase: 'live',
  sanctions: [],
  lastTap: null,
  undoable: true,
  awaitingEnding: false,
  serverPicked: true,
};

const view = (undo: boolean): PadView<MessageKey> => ({
  ...badmintonPad(LIVE),
  lastTap: { text: null, undo },
});

const modelOf = (undo: () => boolean, offered = true): PadContentModel => ({
  view: view(offered),
  line: null,
  cardNote: null,
  flash: null,
  toss: null,
  actions: {
    home: vi.fn(),
    tapHalf: vi.fn(),
    undo,
    tool: vi.fn(),
    cancel: vi.fn(),
    dismiss: vi.fn(),
    update: vi.fn(),
    browser: vi.fn(),
    details: vi.fn(),
    history: vi.fn(),
    pickServer: vi.fn(),
    start: vi.fn(),
  },
});

const button = (name: string = en['scoring.pad.undo']) => screen.getByRole('button', { name });
const off = (name?: string) => button(name).getAttribute('aria-disabled') === 'true';
const press = (name?: string) => act(() => fireEvent.click(button(name)));
const seconds = (count: number) => act(() => vi.advanceTimersByTime(count * 1000));

describe('the kit’s Undo after one Undo', () => {
  it('counts down on the button, disabled, then is Undo again', () => {
    const undo = vi.fn(() => true);
    renderWithPorts(<PadContent model={modelOf(undo)} covered={false} />);
    expect([button().textContent, off()]).toEqual(['Undo', false]);
    press();
    expect([button().textContent, off()]).toEqual(['UndoUNDO (3s)', true]);
    seconds(1);
    expect(button().textContent).toBe('UndoUNDO (2s)');
    seconds(1);
    expect([button().textContent, off()]).toEqual(['UndoUNDO (1s)', true]);
    seconds(1);
    expect([button().textContent, off()]).toEqual(['Undo', false]);
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('a second press, in the same tick or a second on, makes no second Undo', () => {
    const undo = vi.fn(() => true);
    renderWithPorts(<PadContent model={modelOf(undo)} covered={false} />);
    act(() => {
      fireEvent.click(button());
      fireEvent.click(button());
    });
    seconds(1);
    press();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('after the wait it stays disabled when Undo is no longer offered', () => {
    const undo = vi.fn(() => true);
    const { rerender } = renderWithPorts(<PadContent model={modelOf(undo)} covered={false} />);
    press();
    rerender(<PadContent model={modelOf(undo, false)} covered={false} />);
    expect([button().textContent, off()]).toEqual(['UndoUNDO (3s)', true]);
    seconds(3);
    expect([button().textContent, off()]).toEqual(['Undo', true]);
  });

  it('an Undo that is not offered is plain and disabled, with no countdown', () => {
    renderWithPorts(<PadContent model={modelOf(() => true, false)} covered={false} />);
    expect([button().textContent, off()]).toEqual(['Undo', true]);
  });

  it('a screen reader’s name is Undo all through, and the countdown is hidden from it', () => {
    renderWithPorts(<PadContent model={modelOf(() => true)} covered={false} />);
    press();
    expect(button().getAttribute('aria-label')).toBe(en['scoring.pad.undo']);
    expect(screen.getByTestId('undo-countdown').getAttribute('aria-hidden')).toBe('true');
  });

  it('a screen with an Undo of its own hands its wait in: the line counts it and presses through it', () => {
    const run = vi.fn<(undo: () => boolean) => void>();
    const model = modelOf(() => true);
    const { rerender } = renderWithPorts(
      <PadContent model={model} covered={false} undoCooldown={{ seconds: 0, run }} />,
    );
    press();
    expect(run.mock.calls).toEqual([[model.actions.undo]]);
    rerender(<PadContent model={model} covered={false} undoCooldown={{ seconds: 2, run }} />);
    expect([button().textContent, off()]).toEqual(['UndoUNDO (2s)', true]);
  });

  it.each([
    ['es', es, 'DESHACER (3s)'],
    ['fr', fr, 'ANNULER (3s)'],
    ['nl', nl, 'ONGEDAAN MAKEN (3s)'],
  ] as const)('%s: the countdown is in the operator’s language', (language, words, shown) => {
    renderWithPorts(<PadContent model={modelOf(() => true)} covered={false} />, {
      deviceLanguages: [language],
    });
    press(words['scoring.pad.undo']);
    expect(screen.getByTestId('undo-countdown').textContent).toBe(shown);
  });
});
