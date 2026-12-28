import { act, cleanup, render, screen } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import { useReopenGate } from '@/hooks/useReopenGate';
import { STORE_KEYS } from '@/services/modeStore';
import {
  createExpoRouterNavigation,
  type Path,
  type RouterMoves,
} from '@/services/native/expoRouterNavigation';
import StreamLayout from '../app/stream/_layout';
import { createFakePorts, TEST_NOW, type FakePortsOverrides } from './fakePorts';
import { savedStreamCode } from './fixtures/savedStream';
import { wrapperFor } from './renderWithPorts';

/**
 * iPhone design §5.2: on a phone with no capture engine a route under `/stream` goes Home, once, with the reopen gate
 * running beside it. The layout file is rendered itself; only its navigator is stood in for.
 */
// Counted as well as queried: a stack drawn for one frame before the move Home would mount the viewfinder.
const stack = vi.hoisted(() => ({ drawn: 0 }));
vi.mock('expo-router', () => ({
  Stack: () => {
    stack.drawn += 1;
    return <div data-testid="stream-stack" />;
  },
}));

function routerDouble() {
  let path: Path = '/';
  const moves: string[] = [];
  const listeners = new Set<() => void>();
  const move = (kind: string, next: Path) => {
    path = next;
    moves.push(`${kind} ${next}`);
    for (const listener of listeners) listener();
  };
  const router: RouterMoves = {
    push: (next) => move('push', next),
    back: () => move('back', '/stream'),
    replace: (next) => move('replace', next),
  };
  const subscribe = (onMove: () => void) => {
    listeners.add(onMove);
    return () => void listeners.delete(onMove);
  };
  /** The Stack somewhere the navigation port was never told of. */
  const startAt = (next: Path) => void (path = next);
  return { router, moves, subscribe, path: () => path, startAt };
}
type Router = ReturnType<typeof routerDouble>;

function Shell({ nav }: { nav: Router }) {
  useReopenGate(true);
  const path = useSyncExternalStore(nav.subscribe, nav.path);
  return path.startsWith('/stream') ? <StreamLayout /> : <div data-testid="elsewhere" />;
}

const inStream = {
  [STORE_KEYS.active]: 'stream',
  [STORE_KEYS.code('stream')]: encodeSavedCode(savedStreamCode({ savedAt: TEST_NOW })),
};

/** Launches, lets the gate decide, then leaves the app and comes back to it. */
async function reach(route: 'stream' | 'streamSettings', overrides: FakePortsOverrides) {
  const nav = routerDouble();
  const fakes = createFakePorts({
    navigation: createExpoRouterNavigation(nav.router),
    ...overrides,
  });
  render(<Shell nav={nav} />, { wrapper: wrapperFor(fakes) });
  await act(async () => undefined);
  // In one act: Settings is reached before the guard over the viewfinder has had a turn to run.
  act(() => {
    fakes.ports.navigation.go('stream');
    if (route === 'streamSettings') fakes.ports.navigation.go('streamSettings');
  });
  await act(async () => undefined);
  return { nav, fakes };
}

async function leaveAndReturn(fakes: Awaited<ReturnType<typeof reach>>['fakes']) {
  act(() => fakes.foreground.leave());
  act(() => fakes.foreground.fire());
  await act(async () => undefined);
}

afterEach(() => {
  cleanup();
  stack.drawn = 0;
});

describe('the Live Stream routes on a phone that cannot stream', () => {
  it.each([
    ['stream', ['replace /stream', 'replace /']],
    ['streamSettings', ['replace /stream', 'push /stream/settings', 'replace /']],
  ] as const)('%s goes Home once, and draws no Live Stream', async (route, expected) => {
    const { nav, fakes } = await reach(route, {
      capabilities: { liveStream: false },
      kvSeed: inStream,
    });
    expect(nav.moves).toEqual(expected);
    expect(nav.path()).toBe('/');
    expect(screen.queryByTestId('stream-stack')).toBeNull();
    expect(stack.drawn).toBe(0);
    await leaveAndReturn(fakes);
    expect(nav.moves).toEqual(expected);
    expect(fakes.engine.intents).toEqual([]);
  });

  it('goes Home a second time when the route is reached a second time', async () => {
    const { nav, fakes } = await reach('stream', { capabilities: { liveStream: false } });
    act(() => fakes.ports.navigation.go('stream'));
    await act(async () => undefined);
    expect(nav.moves).toEqual(['replace /stream', 'replace /', 'replace /stream', 'replace /']);
  });
});

describe('a Live Stream route reached outside the navigation port, which still says Home', () => {
  /** The layout under no gate: what the guard does by itself. */
  function Routes({ nav }: { nav: Router }) {
    const path = useSyncExternalStore(nav.subscribe, nav.path);
    return path.startsWith('/stream') ? <StreamLayout /> : <div data-testid="elsewhere" />;
  }

  it.each(['/stream', '/stream/settings'] as const)('%s goes Home all the same, once', (path) => {
    const nav = routerDouble();
    nav.startAt(path);
    const fakes = createFakePorts({
      navigation: createExpoRouterNavigation(nav.router),
      capabilities: { liveStream: false },
    });
    expect(fakes.ports.navigation.current()).toBe('home');
    render(<Routes nav={nav} />, { wrapper: wrapperFor(fakes) });
    expect(nav.moves).toEqual(['replace /']);
    expect(screen.getByTestId('elsewhere')).toBeTruthy();
    expect(stack.drawn).toBe(0);
    expect(fakes.ports.navigation.current()).toBe('home');
  });
});

describe('the Live Stream routes on a phone that can stream', () => {
  it('draws Live Stream and moves nowhere', async () => {
    const { nav } = await reach('stream', {});
    expect(screen.getByTestId('stream-stack')).toBeTruthy();
    expect(stack.drawn).toBeGreaterThan(0);
    expect(nav.moves).toEqual(['replace /stream']);
  });
});
