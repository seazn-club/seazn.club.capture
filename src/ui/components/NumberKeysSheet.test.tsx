import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NumberKeysSheet } from '@/ui/components/NumberKeysSheet';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import { edgeOf } from '../../../test/pressState';
import { renderWithPorts } from '../../../test/renderWithPorts';

// A number picked from a grid of keys (S2-9 design §8, change 2): the caller's title, line and numbers, no sport named.

const upTo = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, at) => first + at);

function renderKeys(numbers: readonly number[]) {
  const onChoose = vi.fn();
  const onCancel = vi.fn();
  const sheet = (title: string, shown: readonly number[]) => (
    <NumberKeysSheet
      title={title}
      line="How many are left?"
      numbers={shown}
      cancelLabel="Cancel"
      onChoose={onChoose}
      onCancel={onCancel}
    />
  );
  const { rerender } = renderWithPorts(sheet('Pick a number', numbers));
  return { onChoose, onCancel, redraw: (title: string) => rerender(sheet(title, numbers)) };
}

const grid = () => screen.getByTestId('number-keys');
const keys = () => within(grid()).queryAllByRole('button');
const names = () => keys().map((key) => key.textContent);
const rows = () => [...grid().firstElementChild!.children] as HTMLElement[];

describe('NumberKeysSheet', () => {
  it('shows the title, the line, and a button for each number, in order, five to a row', () => {
    renderKeys(upTo(0, 9));
    expect(screen.getByText('Pick a number')).toBeTruthy();
    expect(screen.getByText('How many are left?')).toBeTruthy();
    expect(names()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(rows().map((row) => row.textContent)).toEqual(['01234', '56789']);
  });

  it('hands the number back as text, once a tap', () => {
    const { onChoose, onCancel } = renderKeys(upTo(0, 9));
    act(() => fireEvent.click(screen.getByRole('button', { name: '4' })));
    expect(onChoose.mock.calls).toEqual([['4']]);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('Cancel and the dim close it and choose nothing; a screen reader has Cancel, not the dim', () => {
    const { onChoose, onCancel } = renderKeys(upTo(0, 9));
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(onCancel).toHaveBeenCalledTimes(1);
    const dim = screen.getByTestId('number-keys-sheet').previousElementSibling as HTMLElement;
    expect(dim.getAttribute('aria-hidden')).toBe('true');
    act(() => fireEvent.click(dim));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('is modal to a screen reader (the web’s half: native reads accessibilityViewIsModal, a device check)', () => {
    renderKeys(upTo(0, 9));
    expect(screen.getByTestId('number-keys-sheet').getAttribute('aria-modal')).toBe('true');
  });

  // Four 60 dp rows, their gaps and half a fifth: 304. Cancel is outside the scroll, so it never leaves the screen.
  it('holds 29 numbers, scrolling, with Cancel staying put', () => {
    renderKeys(upTo(1, 29));
    expect(names()).toEqual(upTo(1, 29).map(String));
    expect(declaredStyle(grid(), 'max-height')).toBe('304px');
    expect(grid().contains(screen.getByRole('button', { name: 'Cancel' }))).toBe(false);
  });

  // 320 dp less the sheet's padding (16 a side) is 288; less four gaps of 8 it is 256, a fifth of which is 51.2.
  it('a key is at least 48 wide at 320 dp and 60 tall, the mockup’s height', () => {
    renderKeys(upTo(0, 9));
    const pad = Number.parseFloat(
      declaredStyle(screen.getByTestId('number-keys-sheet'), 'padding-left'),
    );
    const row = rows()[0]!;
    const gap = Number.parseFloat(declaredStyle(row, 'column-gap') || declaredStyle(row, 'gap'));
    expect(declaredStyle(row, 'flex-direction')).toBe('row');
    expect((320 - 2 * pad - 4 * gap) / 5).toBeCloseTo(51.2);
    for (const key of keys()) {
      expect(declaredStyle(key, 'flex-grow')).toBe('1');
      expect(declaredStyle(key, 'min-width')).toBe('48px');
      expect(declaredStyle(key, 'min-height')).toBe('60px');
    }
  });

  it('a short last row keeps the width of a key: its empty places are held, and are no buttons', () => {
    renderKeys(upTo(1, 7));
    expect(rows().map((row) => row.children.length)).toEqual([5, 5]);
    expect(names()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    const spare = rows()[1]!.children[4] as HTMLElement;
    expect(declaredStyle(spare, 'flex-grow')).toBe('1');
    expect(declaredStyle(spare, 'min-width')).toBe('48px');
  });

  it('a key is edged lime, as every sheet’s row that takes a tap', () => {
    renderKeys(upTo(0, 9));
    expect(getComputedStyle(keys()[0]!).borderTopColor).toBe(edgeOf(colour.lime));
    expect(getComputedStyle(keys()[0]!.firstElementChild!).color).toBe(edgeOf(colour.ink));
  });

  it('with no numbers there are no keys, and Cancel still closes it', () => {
    const { onCancel } = renderKeys([]);
    expect(keys()).toEqual([]);
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('another question opens at its top; the same one keeps its place', () => {
    const { redraw } = renderKeys(upTo(1, 29));
    grid().scrollTop = 90;
    redraw('Pick a number');
    expect(grid().scrollTop).toBe(90);
    redraw('Pick another');
    expect(grid().scrollTop).toBe(0);
  });
});
