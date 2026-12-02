import { screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { TurnCardProvider } from '@/hooks/useTurnCard';
import { HoldAction } from '@/ui/components/HoldAction';
import { renderWithPorts } from '../../../test/renderWithPorts';

/**
 * Found on the phone (2026-10-05): "React has detected a change in the order
 * of Hooks called by HoldAction". useHold read the turn card behind `&&`, so a
 * disabled control skipped that hook; the press-and-hold peek's hook did the
 * same off air, and `react-hooks/rules-of-hooks` (now on, at error) names both.
 * The peek's hook went with that view (owner, 2026-12-02). React warns once per component name in a module's life, so
 * this test lives in a file of its own: no earlier render can have spent the warning.
 */
let errors: MockInstance<typeof console.error>;
beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => errors.mockRestore());

const reorders = () =>
  errors.mock.calls.filter((args) =>
    args.some((arg) => String(arg).includes('change in the order of Hooks')),
  ).length;

it('HoldAction reads the turn card on every render, so its hook order holds as disabled toggles', () => {
  const onHeld = vi.fn();
  const at = (disabled: boolean) => (
    <TurnCardProvider showing={false}>
      <HoldAction label="Go live" tone="go" disabled={disabled} reason={null} onHeld={onHeld} />
    </TurnCardProvider>
  );
  const view = renderWithPorts(at(false));
  const toggles = [true, false, true, false];
  for (const disabled of toggles) view.rerender(at(disabled));
  expect(screen.getAllByRole('button', { name: /Press and hold/ })).toHaveLength(1);
  expect({ toggles: toggles.length, reorders: reorders() }).toEqual({ toggles: 4, reorders: 0 });
});
