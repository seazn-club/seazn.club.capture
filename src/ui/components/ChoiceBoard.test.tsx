import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type BoardChoice, ChoiceBoard } from '@/ui/components/ChoiceBoard';
import { colour, layout } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import { edgeOf, fillOf } from '../../../test/pressState';
import { renderWithPorts } from '../../../test/renderWithPorts';

// A board of two or three choices (S2-10 plan P10): any words, no sport.
const choice = (id: string, label: string, extra: Partial<BoardChoice> = {}): BoardChoice => ({
  id,
  label,
  tone: 'plate',
  enabled: true,
  note: null,
  ...extra,
});
const HOME = choice('first', 'Northgate Raiders won');
const AWAY = choice('second', 'Riverside Bulls won');
const DRAW = choice('draw', 'Draw', { tone: 'outline' });
const OFF = { enabled: false, note: 'The score is 2–0' } as const;

function renderBoard(choices: readonly BoardChoice[]) {
  const onChoose = vi.fn();
  renderWithPorts(<ChoiceBoard choices={choices} onChoose={onChoose} />);
  return onChoose;
}
const button = (name: string) => screen.getByRole('button', { name });
const names = () =>
  within(screen.getByTestId('choice-board'))
    .getAllByRole('button')
    .map((each) => each.getAttribute('aria-label'));

describe('ChoiceBoard', () => {
  it('draws the choices it is given, in order', () => {
    renderBoard([HOME, AWAY, DRAW]);
    expect(names()).toEqual(['Northgate Raiders won', 'Riverside Bulls won', 'Draw']);
  });

  it('draws two with nothing in the third’s place', () => {
    renderBoard([HOME, AWAY]);
    expect(names()).toEqual(['Northgate Raiders won', 'Riverside Bulls won']);
    expect(screen.getByTestId('choice-board').children).toHaveLength(2);
  });

  it('hands a tapped choice’s id back once', () => {
    const onChoose = renderBoard([HOME, AWAY, DRAW]);
    act(() => fireEvent.click(button('Riverside Bulls won')));
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('second');
  });

  it('greys an off choice, says why on it and in its name, and takes no tap', () => {
    const onChoose = renderBoard([HOME, { ...AWAY, ...OFF }, { ...DRAW, ...OFF }]);
    const away = button('Riverside Bulls won, The score is 2–0');
    const draw = button('Draw, The score is 2–0');
    for (const off of [away, draw]) {
      const why = within(off).getByText('The score is 2–0');
      expect(declaredStyle(why, '-webkit-line-clamp')).toBe('2');
      expect(off.getAttribute('aria-disabled')).toBe('true');
      act(() => fireEvent.click(off));
    }
    expect(onChoose).not.toHaveBeenCalled();
    expect(getComputedStyle(away).backgroundColor).toBe(fillOf(colour.surface2));
    expect(getComputedStyle(draw).borderTopColor).toBe(edgeOf(colour.rule));
    expect(getComputedStyle(draw).backgroundColor).toBe(fillOf(colour.surface));
    expect(getComputedStyle(within(away).getByText('Riverside Bulls won')).color).toBe(
      edgeOf(colour.ink3),
    );
  });

  it('keeps a note to an off choice: one that is on is its label alone', () => {
    renderBoard([{ ...HOME, note: 'The score is 2–0' }, AWAY]);
    expect(names()).toEqual(['Northgate Raiders won', 'Riverside Bulls won']);
    expect(screen.queryByText('The score is 2–0')).toBeNull();
  });

  // jsdom lays nothing out: the shares are read as declared, the heights are a phone's.
  it('fills the board: a side is a lime plate with night ink, the outline 0.6 of its height', () => {
    renderBoard([HOME, AWAY, DRAW]);
    const home = button('Northgate Raiders won');
    const draw = button('Draw');
    expect(declaredStyle(screen.getByTestId('choice-board'), 'flex-grow')).toBe('1');
    expect(getComputedStyle(home).backgroundColor).toBe(fillOf(colour.lime));
    expect(getComputedStyle(within(home).getByText('Northgate Raiders won')).color).toBe(
      edgeOf(colour.ground),
    );
    expect(getComputedStyle(draw).borderTopColor).toBe(edgeOf(colour.ink3));
    expect(getComputedStyle(draw).backgroundColor).toBe(fillOf(colour.surface));
    expect(getComputedStyle(within(draw).getByText('Draw')).color).toBe(edgeOf(colour.ink));
    expect([home, draw].map((each) => declaredStyle(each, 'flex-grow'))).toEqual(['1', '0.6']);
    expect(declaredStyle(draw, 'min-height')).toBe(`${layout.touch}px`);
  });
});
