import { cleanup, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it } from 'vitest';
import { SuspensionTag } from '@/ui/components/SuspensionTag';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import { linesAllowed } from '../../../test/linesAllowed';
import { fillOf } from '../../../test/pressState';
import { renderWithPorts } from '../../../test/renderWithPorts';

// A running suspension's mark (S2-8 design §6.2): what it draws of what it is handed. Its words are any words.
const draw = (over: Partial<ComponentProps<typeof SuspensionTag>> = {}) =>
  renderWithPorts(
    <SuspensionTag
      mark="advisory"
      word="2 min"
      label="#7"
      numbered
      left="1:55"
      said="Heard"
      {...over}
    />,
  );

describe('SuspensionTag', () => {
  it.each([
    ['advisory', colour.cardAdvisory],
    ['caution', colour.cardCaution],
    ['dismissal', colour.cardDismissal],
  ] as const)('%s is a card of its own colour, with no word', (mark, token) => {
    draw({ mark });
    expect(getComputedStyle(screen.getByTestId('suspension-card')).backgroundColor).toBe(
      fillOf(token),
    );
    expect(screen.queryByText('2 min')).toBeNull();
  });

  it('a class with no colour is its word in the card’s place', () => {
    draw({ mark: 'word' });
    expect(screen.queryByTestId('suspension-card')).toBeNull();
    expect(screen.getByTestId('suspension-tag').textContent).toBe('2 min#71:55');
  });

  it('is heard as one, in the caller’s words, its parts hidden', () => {
    draw();
    expect(screen.getByTestId('suspension-tag').getAttribute('aria-label')).toBe('Heard');
    for (const part of ['#7', '1:55'])
      expect(screen.getByText(part).getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing for nobody named and for no time', () => {
    draw({ label: '', numbered: false, left: null });
    expect(screen.getByTestId('suspension-tag').textContent).toBe('');
    expect(screen.getByTestId('suspension-tag').children).toHaveLength(1);
  });

  // The phone round's F1: “Wangedr.” lost the tail of its g on the numerals' line.
  it('a word, a name, a number and the time are all of the mark’s role', () => {
    draw({ mark: 'word', word: 'Wangedr.', label: 'Gijs', numbered: false });
    for (const part of ['Wangedr.', 'Gijs', '1:55'])
      expect(declaredStyle(screen.getByText(part), 'line-height'), part).toBe('18px');
    cleanup();
    draw({ mark: 'word' });
    expect(declaredStyle(screen.getByText('#7'), 'line-height')).toBe('18px');
  });

  it('a long name gives way and the time never does', () => {
    draw({ label: 'Alexandrina Wolstenholme-Fitzgerald', numbered: false });
    const name = screen.getByText(/Alexandrina/);
    expect(linesAllowed(name)).toBe(1);
    expect(declaredStyle(name, 'flex-shrink')).toBe('1');
    expect(declaredStyle(screen.getByText('1:55'), 'flex-shrink')).toBe('0');
  });

  // An organiser's class is drawn by its key, which can be any length.
  it('a long class gives way, never the shirt number or the time', () => {
    draw({ mark: 'word', word: 'obstruction_repeated' });
    const word = screen.getByText('obstruction_repeated');
    expect(linesAllowed(word)).toBe(1);
    const shrinks = [word, screen.getByText('#7'), screen.getByText('1:55')].map((part) =>
      declaredStyle(part, 'flex-shrink'),
    );
    expect(shrinks).toEqual(['1', '0', '0']);
  });

  it('beside a class’s word a name with no number still gives way', () => {
    draw({ mark: 'word', label: 'Okafor', numbered: false });
    expect(declaredStyle(screen.getByText('Okafor'), 'flex-shrink')).toBe('1');
  });

  // The mark says which it is: the tag never guesses it from how the label is written.
  it.each([
    ['a number, however it is written', 'No. 7', true, '0'],
    ['a name, even one written like a number', '#1', false, '1'],
  ])('%s', (_what, label, numbered, shrink) => {
    draw({ label, numbered });
    expect(declaredStyle(screen.getByText(label), 'flex-shrink')).toBe(shrink);
  });
});
