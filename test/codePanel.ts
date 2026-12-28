import { screen } from '@testing-library/react';

/**
 * Home's code panel has two ways to close under one name: the dim, drawn first, under the sheet, and the sheet's own
 * Close (iPhone design §5.5a). A panel with no Close of its own (checking, a question) has the dim alone.
 */
const closers = (name: string): HTMLElement[] => {
  const found = screen.getAllByRole('button', { name });
  if (found.length !== 2)
    throw new Error(`${found.length} buttons named ${name}, not the dim and Close`);
  return found;
};
export const panelDim = (name = 'Close'): HTMLElement => closers(name)[0] as HTMLElement;
export const panelClose = (name = 'Close'): HTMLElement => closers(name)[1] as HTMLElement;
