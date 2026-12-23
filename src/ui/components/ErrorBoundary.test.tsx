import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { Text as RNText, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReopenGate } from '@/hooks/useReopenGate';
import { ErrorBoundary } from '@/ui/components/ErrorBoundary';
import { createFakePorts } from '../../../test/fakePorts';
import { wrapperFor } from '../../../test/renderWithPorts';

function Boom(): ReactElement {
  throw new Error('render failed');
}

function Gate(): null {
  useReopenGate(true);
  return null;
}

describe('ErrorBoundary', () => {
  // React reports every caught render error on console.error; keep the run quiet.
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides the splash when a render error is caught, so the crash screen is visible (R15)', () => {
    const { splash } = createFakePorts();
    render(
      <ErrorBoundary onCatch={splash.hide}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Something broke')).toBeTruthy();
    expect(splash.hides).toBe(1);
  });

  // The owner met the raw error on a phone, 2026-12-23: a customer gets a heading, a line and a way back.
  it('says nothing of the error unless asked: the heading, the note and Try again are all there is', () => {
    const view = render(
      <ErrorBoundary label="It broke" note="A line." retryLabel="Try again">
        <Boom />
      </ErrorBoundary>,
    );
    expect(view.container.textContent).toBe('It brokeA line.Try again');
  });

  it('adds the message and the component stack with `details`', () => {
    const view = render(
      <ErrorBoundary label="It broke" note="A line." retryLabel="Try again" details>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByText('render failed')).toBeTruthy();
    expect(view.container.textContent).toMatch(/^It brokeA line\.Try againrender failed.*at Boom/s);
  });

  it('draws all of it in the frame it is given', () => {
    const Frame = ({ children }: { children: ReactNode }) => <View testID="frame">{children}</View>;
    const view = render(
      <ErrorBoundary frame={Frame} retryLabel="Try again" details>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('frame').textContent).toMatch(
      /^Something brokeTry againrender failed/,
    );
    expect(screen.getByTestId('frame').textContent).toBe(view.container.textContent);
  });

  it('shows the given fallback instead of the full-screen message', () => {
    const onCatch = vi.fn();
    const view = render(
      <ErrorBoundary fallback={null} onCatch={onCatch}>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.queryByText('Something broke')).toBeNull();
    expect(screen.queryByText('render failed')).toBeNull();
    expect(view.container.textContent).toBe('');
    expect(onCatch).toHaveBeenCalledTimes(1);
  });

  it('still shows its children when nothing threw, fallback or not', () => {
    render(
      <ErrorBoundary fallback={null}>
        <RNText>fine</RNText>
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeTruthy();
  });

  // M4 (final review): the root's way back after a crash.
  describe('Try again', () => {
    const crash = { on: true };
    function Flaky(): ReactElement {
      if (crash.on) throw new Error('render failed');
      return <RNText>fine</RNText>;
    }

    it('shows its note and Try again, and remounts the children on a press', () => {
      crash.on = true;
      const onCatch = vi.fn();
      render(
        <ErrorBoundary
          note="The broadcast may still be live."
          retryLabel="Try again"
          onCatch={onCatch}
        >
          <Flaky />
        </ErrorBoundary>,
      );
      expect(screen.getByText('The broadcast may still be live.')).toBeTruthy();
      crash.on = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByText('fine')).toBeTruthy();
      expect(screen.queryByText('The broadcast may still be live.')).toBeNull();
      expect(onCatch).toHaveBeenCalledTimes(1);
    });

    // A second call: the children crash again after Try again.
    it('catches again, and offers Try again again, when the children crash again', () => {
      crash.on = true;
      const onCatch = vi.fn();
      render(
        <ErrorBoundary retryLabel="Try again" onCatch={onCatch}>
          <Flaky />
        </ErrorBoundary>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByText('Something broke')).toBeTruthy();
      expect(onCatch).toHaveBeenCalledTimes(2);
      crash.on = false;
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByText('fine')).toBeTruthy();
    });

    it('is not offered unless asked for', () => {
      render(
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>,
      );
      expect(screen.getByText('Something broke')).toBeTruthy();
      expect(screen.queryByRole('button')).toBeNull();
    });
  });

  it('hides the splash when the reopen gate throws while deciding (R15)', async () => {
    const fakes = createFakePorts({
      navigation: {
        current: () => 'home',
        go: () => {
          throw new Error('navigator not mounted');
        },
        restart: () => undefined,
      },
    });
    render(
      <ErrorBoundary onCatch={fakes.splash.hide} details>
        <Gate />
      </ErrorBoundary>,
      { wrapper: wrapperFor(fakes) },
    );
    await screen.findByText('navigator not mounted');
    expect(fakes.splash.hides).toBe(1);
  });
});
