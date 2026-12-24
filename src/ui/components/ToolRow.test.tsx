import { act, fireEvent, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS } from '@/hooks/useHold';
import { pressIn, pressOut } from '../../../test/press';
import type { PadTool } from '@/domain/scoring/padView';
import en from '@/i18n/en.json';
import type { MessageKey } from '@/i18n/messages';
import { ToolRow } from '@/ui/components/ToolRow';
import { colour, layout } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import { linesAllowed } from '../../../test/linesAllowed';
import { edgeOf } from '../../../test/pressState';
import { renderWithPorts } from '../../../test/renderWithPorts';

const sanction = (side: string, detail: string): PadTool<MessageKey> => ({
  id: `sanction:${side}`,
  label: { key: 'scoring.badminton.tool.sanction' },
  detail,
  kind: 'destructive',
  enabled: true,
});
const setScore: PadTool<MessageKey> = {
  id: 'setScore',
  label: { key: 'scoring.badminton.tool.setScore' },
  detail: null,
  kind: 'standard',
  enabled: true,
};
const tools = [sanction('first', 'A. Sharma'), sanction('second', 'L. Chen'), setScore];
const word = en['scoring.badminton.tool.sanction'];

describe('ToolRow', () => {
  it('names each tool, with a per-side tool’s side as typed', () => {
    renderWithPorts(<ToolRow tools={tools} onTool={vi.fn()} />);
    const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      `${word}, A. Sharma`,
      `${word}, L. Chen`,
      en['scoring.badminton.tool.setScore'],
    ]);
    expect(screen.getByText('L. Chen')).toBeTruthy();
  });

  it('hands the tapped tool’s id back', () => {
    const onTool = vi.fn();
    renderWithPorts(<ToolRow tools={tools} onTool={onTool} />);
    act(() => fireEvent.click(screen.getByRole('button', { name: `${word}, L. Chen` })));
    expect(onTool).toHaveBeenCalledExactlyOnceWith('sanction:second');
  });

  it('keeps a disabled tool in its place and takes no tap on it', () => {
    const onTool = vi.fn();
    renderWithPorts(<ToolRow tools={[{ ...setScore, enabled: false }]} onTool={onTool} />);
    const button = screen.getByRole('button', { name: en['scoring.badminton.tool.setScore'] });
    act(() => fireEvent.click(button));
    expect(onTool).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('draws a destructive tool in caution, never red, and a standard one in lilac', () => {
    renderWithPorts(<ToolRow tools={tools} onTool={vi.fn()} />);
    const edge = (name: string) =>
      getComputedStyle(screen.getByRole('button', { name })).borderTopColor;
    expect(edge(`${word}, A. Sharma`)).toBe(edgeOf(colour.caution));
    expect(edge(`${word}, A. Sharma`)).not.toBe(edgeOf(colour.live));
    expect(edge(en['scoring.badminton.tool.setScore'])).toBe(edgeOf(colour.ink3));
  });

  // The phone round's F3: a label on two lines ("FIN DE LA PROLONGATION") hung from its left edge.
  it('centres every label, on one line or two, held or tapped, live or off', () => {
    const kinds = ['primary', 'standard', 'destructive'] as const;
    const all = kinds.flatMap((kind) => [
      { ...setScore, id: kind, kind },
      { ...setScore, id: `${kind}-off`, kind, enabled: false },
    ]);
    for (const props of [{}, { brightInk: true }, { holdTool: 'standard' }]) {
      const { unmount } = renderWithPorts(<ToolRow tools={all} onTool={vi.fn()} {...props} />);
      const labels = screen.getAllByText(en['scoring.badminton.tool.setScore']);
      expect(labels.map((label) => getComputedStyle(label).textAlign)).toEqual(
        Array.from({ length: 6 }, () => 'center'),
      );
      unmount();
    }
  });

  it('lets a label take its reserved lines and the side one line', () => {
    renderWithPorts(<ToolRow tools={tools} onTool={vi.fn()} />);
    expect(linesAllowed(screen.getByText(en['scoring.badminton.tool.setScore']))).toBe(
      layout.padToolLines,
    );
    expect(linesAllowed(screen.getByText('A. Sharma'))).toBe(1);
  });

  it('draws nothing when there are no tools: a card is up', () => {
    renderWithPorts(<ToolRow tools={[]} onTool={vi.fn()} />);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

// F3 (volleyball's device exit bar): a sport that keeps its slots fixed leaves the slot of a tool it stops offering empty, so
// the others keep their place and width. jsdom cannot measure a width: these assert the row's STRUCTURE (one flex cell per
// slot, the empty one last and silent); the widths themselves are `flex: 1` cells in an unchanged count, a device claim.
describe('ToolRow with fixed slots', () => {
  const cell = (id: string): PadTool<MessageKey> => ({
    ...setScore,
    id,
    label: { key: 'scoring.badminton.tool.setScore' },
  });
  const three = [cell('a'), cell('b'), cell('c')];
  const four = [...three, cell('d')];

  it('keeps one cell per slot: the same count with a tool offered or gone, the empty slot last', () => {
    const { rerender } = renderWithPorts(<ToolRow tools={four} slots={4} onTool={vi.fn()} />);
    const row = screen.getByTestId('tool-row');
    expect(row.children).toHaveLength(4);
    expect(screen.getAllByRole('button')).toHaveLength(4);
    rerender(<ToolRow tools={three} slots={4} onTool={vi.fn()} />);
    expect(screen.getByTestId('tool-row').children).toHaveLength(4);
    expect(screen.getAllByRole('button')).toHaveLength(3);
    // the three that stay are in the first three cells, in order, and the fourth cell holds no button
    expect(
      [...screen.getByTestId('tool-row').children].map(
        (child) => child.querySelector('[role="button"]') !== null,
      ),
    ).toEqual([true, true, true, false]);
  });

  // Device recheck, build 1098: a button's padding and border counted in its flex share, so the bare empty slot was
  // narrower and the buttons moved up to 27 px. Every cell of a fixed row is now the same bare slot, the button inside it.
  it('draws every cell, a tool’s and the empty one, as the same bare slot', () => {
    renderWithPorts(<ToolRow tools={three} slots={4} onTool={vi.fn()} />);
    const cells = [...screen.getByTestId('tool-row').children];
    expect(cells.map((one) => one.getAttribute('role'))).toEqual([null, null, null, null]);
    expect(new Set(cells.map((one) => one.className)).size).toBe(1);
    expect(cells.slice(0, 3).map((one) => one.getAttribute('data-testid'))).toEqual([
      'tool-slot-a',
      'tool-slot-b',
      'tool-slot-c',
    ]);
  });

  it('without slots the row is only the tools offered, as every other sport’s', () => {
    renderWithPorts(<ToolRow tools={three} onTool={vi.fn()} />);
    expect(screen.getByTestId('tool-row').children).toHaveLength(3);
  });

  it('draws no empty slots when there are no tools: a card is up', () => {
    renderWithPorts(<ToolRow tools={[]} slots={4} onTool={vi.fn()} />);
    expect(screen.getByTestId('tool-row').children).toHaveLength(0);
  });
});

// Owner ruling 160: one tool is held 3 s, not tapped; every other tool in the row stays a tap.
describe('ToolRow with a held tool', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const period: PadTool<MessageKey> = {
    id: 'period',
    label: { key: 'scoring.football.end.HT' },
    detail: null,
    kind: 'standard',
    enabled: true,
  };
  const heldName = `Hold for ${en['scoring.football.end.HT']}`;

  it('sends nothing for a tap or an early release, and once for HOLD_MS', () => {
    const onTool = vi.fn();
    renderWithPorts(<ToolRow tools={[period]} onTool={onTool} holdTool="period" />);
    const button = screen.getByRole('button', { name: heldName });
    act(() => fireEvent.click(button));
    pressIn(button);
    act(() => vi.advanceTimersByTime(HOLD_MS - 1));
    pressOut(button);
    act(() => vi.advanceTimersByTime(HOLD_MS));
    expect(onTool).not.toHaveBeenCalled();
    pressIn(button);
    act(() => vi.advanceTimersByTime(HOLD_MS));
    expect(onTool).not.toHaveBeenCalled();
    pressOut(button);
    expect(onTool).toHaveBeenCalledExactlyOnceWith('period');
  });

  it('says the held tool in the sport’s own words when it is given them', () => {
    renderWithPorts(
      <ToolRow
        tools={[period]}
        onTool={vi.fn()}
        holdTool="period"
        holdName="scoring.sheet.cancel"
      />,
    );
    expect(screen.getByRole('button', { name: en['scoring.sheet.cancel'] })).toBeTruthy();
    expect(screen.queryByRole('button', { name: heldName })).toBeNull();
  });

  it('abandons a hold in progress when the tool goes off, with nothing sent', () => {
    const onTool = vi.fn();
    const view = renderWithPorts(<ToolRow tools={[period]} onTool={onTool} holdTool="period" />);
    pressIn(screen.getByRole('button', { name: heldName }));
    act(() => vi.advanceTimersByTime(HOLD_MS - 1));
    view.rerender(
      <ToolRow tools={[{ ...period, enabled: false }]} onTool={onTool} holdTool="period" />,
    );
    act(() => vi.advanceTimersByTime(HOLD_MS));
    pressOut(screen.getByRole('button', { name: heldName }));
    expect(onTool).not.toHaveBeenCalled();
  });

  it('leaves every tool a tap when no tool is named, as badminton’s row is', () => {
    const onTool = vi.fn();
    renderWithPorts(<ToolRow tools={[period]} onTool={onTool} />);
    act(() => fireEvent.click(screen.getByRole('button', { name: en['scoring.football.end.HT'] })));
    expect(onTool).toHaveBeenCalledExactlyOnceWith('period');
  });
});

// S2-10 plan P7: one line under the row, for a held tool that must say how, or why it is off. Any real key's words do.
describe('ToolRow with a note', () => {
  const NOTE = en['scoring.sheet.cancel'];
  const LABEL = en['scoring.football.end.HT'];
  const plain: PadTool<MessageKey> = {
    id: 'end',
    label: { key: 'scoring.football.end.HT' },
    detail: null,
    kind: 'standard',
    enabled: true,
  };
  const held: PadTool<MessageKey> = { ...plain, note: { key: 'scoring.sheet.cancel' } };
  const row = (...tools: PadTool<MessageKey>[]) => (
    <ToolRow tools={tools} onTool={vi.fn()} holdTool="end" />
  );
  const names = () =>
    screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));

  it('draws the words on one line of fixed height under the row', () => {
    renderWithPorts(row(held, setScore));
    const note = screen.getByTestId('tool-note');
    expect(note.textContent).toBe(NOTE);
    expect(linesAllowed(note)).toBe(1);
    expect(declaredStyle(note, 'height')).toBe('16px');
    expect(note.previousElementSibling).toBe(screen.getByTestId('tool-row'));
    expect(declaredStyle(note.parentElement!, 'gap')).toBe('4px');
    // The tool's name carries it; the line itself is not read again.
    expect(note.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws the first one found, whichever tool has it', () => {
    renderWithPorts(
      row(setScore, held, { ...setScore, id: 'other', note: { key: 'scoring.football.end.HT' } }),
    );
    expect(screen.getAllByTestId('tool-note').map((note) => note.textContent)).toEqual([NOTE]);
  });

  it('a held tool says its note only while it is off', () => {
    const view = renderWithPorts(row(held));
    expect(names()).toEqual([`Hold for ${LABEL}`]);
    view.rerender(row({ ...held, enabled: false }));
    expect(names()).toEqual([`Hold for ${LABEL}, ${NOTE}`]);
    expect(screen.getByTestId('tool-note').textContent).toBe(NOTE);
  });

  // The line is hidden from a screen reader, so a tapped tool's name has to carry its note as well.
  it('a tapped tool says its note only while it is off, after its side', () => {
    const tapped = { ...held, id: 'tap', detail: 'L. Chen' };
    const view = renderWithPorts(row(tapped));
    expect(names()).toEqual([`${LABEL}, L. Chen`]);
    view.rerender(row({ ...tapped, enabled: false }));
    expect(names()).toEqual([`${LABEL}, L. Chen, ${NOTE}`]);
  });

  it('a held tool with no note is named as before, on and off', () => {
    const view = renderWithPorts(row(plain));
    expect(names()).toEqual([`Hold for ${LABEL}`]);
    view.rerender(row({ ...plain, enabled: false }));
    expect(names()).toEqual([`Hold for ${LABEL}`]);
  });

  it('with no note the row is the root, as it was', () => {
    renderWithPorts(<View testID="around">{row(plain, setScore)}</View>);
    const around = screen.getByTestId('around');
    expect(around.children).toHaveLength(1);
    expect(around.firstElementChild).toBe(screen.getByTestId('tool-row'));
    expect(screen.queryByTestId('tool-note')).toBeNull();
  });
});
