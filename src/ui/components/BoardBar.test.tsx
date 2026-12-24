import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BoardBar } from '@/ui/components/BoardBar';
import { BOARD_BAR_HEIGHT } from '@/ui/theme/columnBoard';
import { colour } from '@/ui/theme/tokens';
import { linesAllowed } from '../../../test/linesAllowed';
import { edgeOf } from '../../../test/pressState';
import { renderWithPorts } from '../../../test/renderWithPorts';

// The kit's bar over a board (S2-10 plan P9): it was one sport's, and takes any words now.
describe('BoardBar', () => {
  it('is heard as one, the title and then the line, under the caller’s own testID', () => {
    renderWithPorts(<BoardBar title="In play" line="Running score" testID="any-bar" />);
    const bar = screen.getByTestId('any-bar');
    expect(bar.getAttribute('aria-label')).toBe('In play, Running score');
    expect(within(bar).queryAllByRole('button')).toEqual([]);
  });

  it('draws the title in the LED lime over the line in lilac, each on one line', () => {
    renderWithPorts(<BoardBar title="In play" line="Running score" testID="any-bar" />);
    const title = screen.getByText('In play');
    const line = screen.getByText('Running score');
    expect(getComputedStyle(title).color).toBe(edgeOf(colour.lime));
    expect(getComputedStyle(line).color).toBe(edgeOf(colour.ink3));
    expect([linesAllowed(title), linesAllowed(line)]).toEqual([1, 1]);
  });

  it('pads its words by 8 dp on every side, over a 2 dp lime hairline', () => {
    renderWithPorts(<BoardBar title="In play" line="Running score" testID="any-bar" />);
    const style = getComputedStyle(screen.getByTestId('any-bar'));
    expect([style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]).toEqual([
      '8px',
      '8px',
      '8px',
      '8px',
    ]);
    expect(style.borderBottomWidth).toBe('2px');
    expect(style.borderBottomColor).toBe(edgeOf(colour.lime));
  });

  // 8 + 24 + 16 + 8 and the 2 dp hairline.
  it('is 58 dp tall', () => {
    expect(BOARD_BAR_HEIGHT).toBe(58);
  });
});
