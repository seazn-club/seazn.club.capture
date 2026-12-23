import { act, render, screen, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSavedCode, type SavedCode } from '@/domain/mode/savedCode';
import type { Ports } from '@/hooks/usePorts';
import { createIncomingLink, createLinkInbox, type LinkInbox } from '@/services/incomingLink';
import { STORE_KEYS } from '@/services/modeStore';
import {
  createExpoRouterNavigation,
  type Path,
  type RouterMoves,
} from '@/services/native/expoRouterNavigation';
import { ExpoRootDouble, router, screens } from './expoRouterRoot';
import { createFakePorts, readRecord, TEST_NOW, type FakePorts } from './fakePorts';
import { dayLink } from './fixtures/dayCode';
import { savedStreamCode } from './fixtures/savedStream';
import { inMatch, TOKEN } from './scoringHomeFixtures';

const linking = vi.hoisted(() => ({
  launchUrl: null as string | null,
  handlers: new Set<(event: { url: string }) => void>(),
}));
const phone = vi.hoisted(() => ({
  createPorts: (_options: { router: RouterMoves }): unknown => undefined,
}));

vi.mock('expo-linking', () => ({
  getInitialURL: async () => linking.launchUrl,
  addEventListener: (_type: 'url', handler: (event: { url: string }) => void) => {
    linking.handlers.add(handler);
    return { remove: () => linking.handlers.delete(handler) };
  },
}));
vi.mock('expo-router', () => import('./expoRouterRoot'));
vi.mock('expo-splash-screen', () => ({ preventAutoHideAsync: async () => true }));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-safe-area-context', () => import('./safeArea'));
vi.mock('@/hooks/useAppFonts', () => ({ useAppFonts: () => 'ready' }));
vi.mock('@/hooks/nativePorts', () => ({
  createNativePorts: (options: { router: RouterMoves }) => phone.createPorts(options),
}));

import RootLayout from '../app/_layout';

const SCORE_LINK = `https://stg.seaznsports.com/app/score#${TOKEN}`;
const SAVED_DAY: SavedCode = {
  mode: 'matchday',
  raw: dayLink(),
  slot: null,
  savedAt: TEST_NOW,
  expiresAt: null,
  stream: null,
  scoring: null,
};
const inStream = (): Record<string, string> => ({
  [STORE_KEYS.active]: 'stream',
  [STORE_KEYS.code('stream')]: encodeSavedCode(savedStreamCode()),
});
const inDay = (): Record<string, string> => ({
  [STORE_KEYS.active]: 'matchday',
  [STORE_KEYS.code('matchday')]: encodeSavedCode(SAVED_DAY),
});

/** The process's one inbox, new for each test as a new process's is. */
let inbox: LinkInbox;

const flush = (ms = 200) => act(() => vi.advanceTimersByTimeAsync(ms));

type Root = Pick<RenderResult, 'unmount'> & {
  readonly fakes: FakePorts;
  /** Every path this root's own navigation port asked for. */
  readonly moves: readonly Path[];
  /** What this root draws: Home, or `at /path`. */
  text(): string | null;
  /** This root's `link-opened` lines. */
  links(): readonly unknown[];
};

/** `router`, with what is asked of it written down; read at each call, since the bridge swaps its methods in place. */
const noted = (moves: Path[], over: RouterMoves): RouterMoves => ({
  push: (path) => {
    over.push(path);
    moves.push(path);
  },
  back: () => over.back(),
  replace: (path) => {
    over.replace(path);
    moves.push(path);
  },
});

/**
 * One activity's root: the real `app/_layout.tsx` over Expo Router's own navigation queue, on fake ports whose
 * navigation and incoming links are the production ones. `disk` is the secure store as this root finds it.
 */
function startRoot(
  disk: Record<string, string> = {},
  prepare: (fakes: FakePorts) => void = () => undefined,
): Root {
  const moves: Path[] = [];
  const made: FakePorts[] = [];
  phone.createPorts = (options): Ports => {
    const fakes = createFakePorts({
      kvSeed: disk,
      navigation: createExpoRouterNavigation(noted(moves, options.router)),
      incomingLink: createIncomingLink(inbox),
    });
    prepare(fakes);
    made.push(fakes);
    return fakes.ports;
  };
  const view = render(
    <ExpoRootDouble>
      <RootLayout />
    </ExpoRootDouble>,
  );
  const [fakes] = made;
  if (fakes === undefined || made.length !== 1) throw new Error('a root makes its ports once');
  return {
    unmount: view.unmount,
    fakes,
    moves,
    text: () => view.container.textContent,
    links: () =>
      readRecord(fakes.record)
        .filter((line) => line.event === 'link-opened')
        .map((line) => line.fields),
  };
}

const diskOf = (root: Root) => Object.fromEntries(root.fakes.kv.entries);
const tapLink = (url: string) =>
  act(() => [...linking.handlers].forEach((handler) => handler({ url })));

/**
 * Android relaunches the activity (a display size, a font size or a language change is in none of its
 * `configChanges`): the new activity's root starts while the old one is still mounted, because Expo posts the old
 * activity's `onDestroy` to the main thread and runs the new one's `onCreate` at once
 * (`expo/android/.../ReactActivityDelegateWrapper.kt`: `applicationCoroutineScope.launch` on `Dispatchers.Main`
 * against `CoroutineStart.UNDISPATCHED`). The phone's disk and the activity's intent are the same.
 *
 * When the old root's teardown reaches JavaScript is a race, so a test names it: `first` before the new root is up,
 * `between` after it began and before its gate has moved (the crash), `last` once it has landed.
 */
type OldGoes = 'first' | 'between' | 'last';
async function relaunch(old: Root, goes: OldGoes = 'between'): Promise<Root> {
  const disk = diskOf(old);
  if (goes === 'first') old.unmount();
  const next = startRoot(disk);
  if (goes === 'between') old.unmount();
  await flush();
  if (goes === 'last') old.unmount();
  return next;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(TEST_NOW);
  // React logs each caught render error, and the bridge says two roots overlap.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  linking.launchUrl = null;
  linking.handlers.clear();
  screens.broken = false;
  inbox = createLinkInbox();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Expo Router's own router across a relaunch (the cause, pinned)", () => {
  it('is taken from the new root when the old one goes after it began, and stays gone', async () => {
    const old = startRoot();
    startRoot();
    expect(() => router.replace('/settings')).not.toThrow();
    old.unmount();
    await flush(60_000);
    expect(() => router.replace('/settings')).toThrow(
      'The imperative router is unavailable before the first render has finished.',
    );
  });

  it('is the new root’s when the old one went first: the crash is a matter of order', () => {
    startRoot().unmount();
    startRoot();
    expect(() => router.replace('/settings')).not.toThrow();
  });
});

describe('the root relaunched in one process', () => {
  it.each([
    ['a match', inMatch, '/scoring'],
    ['Live Stream', inStream, '/stream'],
    ['the day’s list', inDay, '/matchday'],
  ] as const)('comes back to %s', async (_name, disk, path) => {
    const old = startRoot(disk());
    await flush();
    expect(old.text()).toBe(`at ${path}`);
    const next = await relaunch(old);
    expect(next.text()).toBe(`at ${path}`);
    expect(next.moves).toEqual([path]);
  });

  // On the phone (build b00c54c4, 2026-12-23), started from the launcher with no link, one font size change was fine and
  // the next was the crash: each relaunch is its own race.
  it.each([
    ['fine, then the crash', ['first', 'between']],
    ['the crash every time', ['between', 'between', 'between']],
    ['the old root late, then the crash', ['last', 'between']],
  ] as const)('comes back to the match, relaunch after relaunch: %s', async (_name, order) => {
    let root = startRoot(inMatch());
    await flush();
    for (const goes of order) {
      root = await relaunch(root, goes);
      expect(root.text()).toBe('at /scoring');
      expect(root.moves).toEqual(['/scoring']);
    }
  });

  it('still moves when the old root goes only after it has landed', async () => {
    const old = startRoot(inMatch());
    await flush();
    const next = await relaunch(old, 'last');
    act(() => next.fakes.ports.navigation.go('home'));
    await flush();
    expect(next.moves).toEqual(['/scoring', '/']);
  });

  it('still moves from Home, where nothing is reopened and so nothing shows that the router is gone', async () => {
    const old = startRoot();
    await flush();
    const next = await relaunch(old);
    act(() => next.fakes.ports.navigation.go('settings'));
    await flush();
    expect(next.text()).toBe('at /settings');
  });

  it('is never moved by the old root, whose work may end after it has gone', async () => {
    const old = startRoot(inMatch());
    await flush();
    const next = await relaunch(old);
    act(() => old.fakes.ports.navigation.go('settings'));
    await flush();
    expect(next.text()).toBe('at /scoring');
  });

  // `__DEV__` is false in a release build (vitest.config.mts defines it true): only a developer is shown the error.
  it.each([
    ['a developer build', true],
    ['a release build', false],
  ])('gets back from a crash on Try again: %s', async (_build, dev) => {
    vi.stubGlobal('__DEV__', dev);
    const old = startRoot(inMatch());
    await flush();
    const next = startRoot(diskOf(old));
    old.unmount();
    // The gate has moved, and what it does next throws: the shell is remounted and must move again.
    vi.spyOn(next.fakes.ports.splash, 'hide').mockImplementationOnce(() => {
      throw new Error('the landing failed');
    });
    await flush();
    expect(next.text()).toMatch(
      /^Something brokeYour scores are saved\. Try again to carry on\.Try again/,
    );
    expect(next.text()?.includes('the landing failed')).toBe(dev);
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    await flush();
    expect(next.text()).toBe('at /scoring');
    expect(next.moves).toEqual(['/scoring', '/scoring']);
  });
});

// A2: a broadcast the organiser starts brings the app to Live Stream from wherever it is, so an operator can Stop it.
describe('a remote Go live after a relaunch', () => {
  it.each([
    ['Home', () => ({}), 'home', ['/stream']],
    ['a match', inMatch, 'at /scoring', ['/scoring', '/stream']],
    ['Live Stream', inStream, 'at /stream', ['/stream']],
  ] as const)('reaches Live Stream from %s', async (_name, disk, before, moves) => {
    const old = startRoot(disk());
    await flush();
    const next = await relaunch(old);
    if (before === 'home') expect(next.text()).toContain('Live Stream');
    else expect(next.text()).toBe(before);
    act(() =>
      next.fakes.engine.forceState({ kind: 'arming', cause: 'organiser', retrying: false }),
    );
    await flush();
    expect(next.text()).toBe('at /stream');
    expect(next.moves).toEqual(moves);
  });
});

describe('a link and the root', () => {
  it('opens its match once, and a relaunch over the same launch does not open it again', async () => {
    linking.launchUrl = SCORE_LINK;
    const old = startRoot();
    await flush();
    expect(old.text()).toBe('at /scoring');
    expect(old.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    const next = await relaunch(old);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([]);
    expect(next.moves).toEqual(['/scoring']);
  });

  it('opens it again when the app was closed and the same link tapped once more', async () => {
    linking.launchUrl = SCORE_LINK;
    const old = startRoot();
    await flush();
    old.unmount();
    await flush(5_000);
    const next = startRoot();
    await flush();
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  it('is kept when it comes before the root can move, and opened once when it can', async () => {
    const root = startRoot();
    tapLink(SCORE_LINK);
    tapLink(SCORE_LINK);
    expect(root.moves).toEqual([]);
    await flush();
    expect(root.text()).toBe('at /scoring');
    expect(root.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  it('is the new root’s when it comes while the old one is still going', async () => {
    const old = startRoot();
    await flush();
    const next = startRoot(diskOf(old));
    tapLink(SCORE_LINK);
    old.unmount();
    await flush();
    expect(old.links()).toEqual([]);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  // The old root goes one message later than the new one begins, and may be slow about it: both have a Home up here.
  it('is the new root’s once it has landed, with the old one still up on its own Home', async () => {
    const old = startRoot();
    await flush();
    const next = startRoot(diskOf(old));
    await flush();
    tapLink(SCORE_LINK);
    await flush();
    expect(old.moves).toEqual([]);
    expect(old.links()).toEqual([]);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    old.unmount();
    await flush();
    expect(next.text()).toBe('at /scoring');
  });

  it('is never the old root’s, whose gate settles only after the new one has landed', async () => {
    let letGo: () => void = () => undefined;
    const old = startRoot({}, (fakes) => {
      const reading = new Promise<void>((resolve) => (letGo = resolve));
      vi.spyOn(fakes.ports.streamSettings, 'load').mockReturnValue(reading);
    });
    await flush();
    const next = startRoot(diskOf(old));
    await flush();
    letGo();
    await flush();
    tapLink(SCORE_LINK);
    await flush();
    expect(old.links()).toEqual([]);
    expect(old.moves).toEqual([]);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  it('is not opened again by a relaunch over a crash screen that had been up a while', async () => {
    linking.launchUrl = SCORE_LINK;
    const old = startRoot();
    await flush();
    expect(old.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    screens.broken = true;
    act(() => old.fakes.ports.navigation.go('home'));
    screens.broken = false;
    expect(old.text()).toContain('Something broke');
    await flush(60_000);
    const next = await relaunch(old);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([]);
  });

  it('is not opened again by a third root, when the second took long to settle', async () => {
    linking.launchUrl = SCORE_LINK;
    const first = startRoot();
    await flush();
    const second = startRoot(diskOf(first), (fakes) => {
      vi.spyOn(fakes.ports.streamSettings, 'load').mockReturnValue(new Promise(() => undefined));
    });
    first.unmount();
    await flush(60_000);
    const third = await relaunch(second);
    expect(third.text()).toBe('at /scoring');
    expect(third.links()).toEqual([]);
  });

  it('is ignored, and said so, when it was kept until a held broadcast was on screen', async () => {
    const root = startRoot({}, (fakes) =>
      fakes.engine.forceState({ kind: 'publishing', transport: 'srt', sinceEpochMs: 1 }),
    );
    tapLink(SCORE_LINK);
    await flush();
    expect(root.text()).toBe('at /stream');
    expect(root.links()).toEqual([{ mode: 'scoring', state: 'held' }]);
    expect(root.moves).toEqual(['/stream']);
  });

  it('never writes its token, whichever root heard it', async () => {
    linking.launchUrl = SCORE_LINK;
    const old = startRoot();
    await flush();
    const next = await relaunch(old);
    tapLink(SCORE_LINK);
    await flush();
    const lines = [...old.fakes.record.lines(), ...next.fakes.record.lines()];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
});
