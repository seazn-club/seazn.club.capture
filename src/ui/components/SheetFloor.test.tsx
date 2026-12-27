import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetFloor } from '@/ui/components/SheetFloor';
import { SheetFrame } from '@/ui/components/SheetFrame';
import { ShellFrame } from '@/ui/components/ShellFrame';
import { colour } from '@/ui/theme/tokens';

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-safe-area-context', () => import('../../../test/safeArea'));

afterEach(() => cleanup());

const strip = () => screen.queryByTestId('sheet-floor');
const painted = () => getComputedStyle(screen.getByTestId('sheet-floor')).backgroundColor;
/** A token as the browser says it back. */
function shown(token: string): string {
  const probe = document.createElement('div');
  probe.style.backgroundColor = token;
  return probe.style.backgroundColor;
}

describe('the room below a sheet', () => {
  it('is not painted with no sheet up', () => {
    render(<ShellFrame>{null}</ShellFrame>);
    expect(strip()).toBeNull();
  });

  it('has the sheet’s colour while it is up, on the bottom inset, and goes with it', () => {
    const sheet = (
      <SheetFrame testID="sheet" dimTestID="dim" onDim={null}>
        {null}
      </SheetFrame>
    );
    const view = render(<ShellFrame>{sheet}</ShellFrame>);
    expect(painted()).toBe(shown(colour.surface2));
    expect(strip()?.querySelector('[data-edges="bottom"]')).toBeTruthy();
    view.rerender(<ShellFrame>{null}</ShellFrame>);
    expect(strip()).toBeNull();
  });

  it('follows the newest of two sheets, and falls back to the one that stays', () => {
    const under = <SheetFloor key="under" />;
    const over = <SheetFloor key="over" floor={colour.surface} />;
    const view = render(<ShellFrame>{[under, over]}</ShellFrame>);
    expect(painted()).toBe(shown(colour.surface));
    view.rerender(<ShellFrame>{[under]}</ShellFrame>);
    expect(painted()).toBe(shown(colour.surface2));
  });
});

/** A sheet added later that forgets its floor stops short of the edge again. */
describe('every sheet on the shared shape', () => {
  const ui = join(process.cwd(), 'src/ui');
  const sheets = readdirSync(ui, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .map((file) => [file, readFileSync(join(ui, file), 'utf8')] as const)
    .filter(([, text]) => /padSheet\.sheet|<SlideUpSheet /.test(text));

  it('is found', () => expect(sheets.length).toBeGreaterThanOrEqual(14));
  it.each(sheets)('%s draws its floor', (_, text) => expect(text).toContain('<SheetFloor'));
});
