import { act, render, screen, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSavedCode, type SavedCode } from '@/domain/mode/savedCode';
import { portsForRoots } from '@/hooks/rootPorts';
import type { Ports } from '@/hooks/usePorts';
import { createIncomingLink, createLinkInbox } from '@/services/incomingLink';
import { STORE_KEYS } from '@/services/modeStore';
import {
  createExpoRouterNavigation,
  type Path,
  type RouterMoves,
} from '@/services/native/expoRouterNavigation';
import { ExpoRootDouble, router, screens } from './expoRouterRoot';
import {
  createFakePorts,
  createFakeRootPorts,
  readRecord,
  TEST_NOW,
  type FakePorts,
} from './fakePorts';
import { dayLink } from './fixtures/dayCode';
import { savedStreamCode } from './fixtures/savedStream';
import { FAKE_MATCH, inMatch, TOKEN } from './scoringHomeFixtures';

const linking = vi.hoisted(() => ({
  /** The URL of the intent the activity was created with, which Android keeps with the task when it kills the app. */
  launchUrl: null as string | null,
  /** Android brought the activity back: from its saved state, or from Recents after Back. */
  broughtBack: false,
  /** This build has the native part that takes a spent link off a brought back activity (`SpentLinkPackage.kt`). */
  takesSpentLinks: true,
  /** The last URL `expo-linking`'s native side was handed in this process (`LinkingReactActivityLifecycleListener`). */
  newest: null as string | null,
  handlers: new Set<(event: { url: string }) => void>(),
}));
/** The link on the activity's intent, as React Native and `expo-linking` read it. */
const intentUrl = vi.hoisted(
  () => () => (linking.broughtBack && linking.takesSpentLinks ? null : linking.launchUrl),
);
const phone = vi.hoisted(() => ({
  createPorts: (_options: { router: RouterMoves }): unknown => undefined,
}));

vi.mock('expo-linking', () => ({
  getInitialURL: async () => intentUrl(),
  getLinkingURL: () => linking.newest,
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
  nativePortsFor: (options: { router: RouterMoves }) => phone.createPorts(options),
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
/** Another match than the one `SCORE_LINK` opens. */
const OTHER = 'dl_anotherMadeUpTokenForTests';
const inOtherMatch = (): Record<string, string> =>
  Object.fromEntries(
    Object.entries(inMatch('other-match', 'Match 9')).map(([key, value]) => [
      key,
      value.replaceAll(TOKEN, OTHER),
    ]),
  );
const inStream = (): Record<string, string> => ({
  [STORE_KEYS.active]: 'stream',
  [STORE_KEYS.code('stream')]: encodeSavedCode(savedStreamCode()),
});
const inDay = (): Record<string, string> => ({
  [STORE_KEYS.active]: 'matchday',
  [STORE_KEYS.code('matchday')]: encodeSavedCode(SAVED_DAY),
});

const flush = (ms = 200) => act(() => vi.advanceTimersByTimeAsync(ms));

type Root = Pick<RenderResult, 'unmount'> & {
  readonly ports: Ports;
  /** What every root of the process shares. */
  readonly fakes: FakePorts;
  /** Every path this root's own navigation port asked for. */
  readonly moves: readonly Path[];
  /** How many links this root has parked for its own Home. */
  readonly parked: () => number;
  /** What this root draws: Home, or `at /path`. */
  text(): string | null;
  /** The `link-opened` lines since this root began. */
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

/** One JavaScript process: its ports as `nativePortsFor` shares them, and its inbox. Android may kill it. */
type AppProcess = {
  readonly fakes: FakePorts;
  readonly portsFor: (options: { router: RouterMoves }) => Ports;
};
let running: AppProcess | null = null;

/** `disk` is the secure store as the process finds it. */
function startProcess(disk: Record<string, string>): AppProcess {
  const fakes = createFakePorts({ kvSeed: disk });
  const inbox = createLinkInbox();
  const portsFor = portsForRoots<{ router: RouterMoves }>({
    process: () => fakes.ports,
    root: (options) => ({
      ...createFakeRootPorts(),
      navigation: createExpoRouterNavigation(options.router),
      incomingLink: createIncomingLink(inbox),
    }),
  });
  return { fakes, portsFor };
}

/**
 * One activity's root: the real `app/_layout.tsx` over Expo Router's own navigation queue, on fake ports shared as the
 * app shares them, whose navigation and incoming links are the production ones. It is the running process's, or, with
 * none, the first of a new one that finds `disk`.
 */
function startRoot(
  disk: Record<string, string> = {},
  prepare: (fakes: FakePorts) => void = () => undefined,
): Root {
  const { fakes, portsFor } = (running ??= startProcess(disk));
  prepare(fakes);
  linking.newest = intentUrl() ?? linking.newest;
  const linesBefore = readRecord(fakes.record).length;
  const moves: Path[] = [];
  const made: Ports[] = [];
  phone.createPorts = (options): Ports => {
    const ports = portsFor({ router: noted(moves, options.router) });
    vi.spyOn(ports.pendingLink, 'put');
    made.push(ports);
    return ports;
  };
  const view = render(
    <ExpoRootDouble>
      <RootLayout />
    </ExpoRootDouble>,
  );
  const [ports] = made;
  if (ports === undefined || made.length !== 1) throw new Error('a root asks for its ports once');
  return {
    unmount: view.unmount,
    ports,
    fakes,
    moves,
    parked: () => vi.mocked(ports.pendingLink.put).mock.calls.length,
    text: () => view.container.textContent,
    links: () =>
      readRecord(fakes.record)
        .slice(linesBefore)
        .filter((line) => line.event === 'link-opened')
        .map((line) => line.fields),
  };
}

/** The `link-opened` lines of the whole process, whichever root wrote them. */
const everyLink = (root: Root) =>
  readRecord(root.fakes.record)
    .filter((line) => line.event === 'link-opened')
    .map((line) => line.fields);
/** The match the phone holds as its saved one. */
const matchOn = (root: Root) => {
  const store = root.fakes.ports.modeStore.getSnapshot();
  return store.status === 'ready' ? store.saved.codes.scoring?.scoring : null;
};
const diskOf = (root: Root) => Object.fromEntries(root.fakes.kv.entries);
const tapLink = (url: string) => {
  linking.newest = url;
  act(() => [...linking.handlers].forEach((handler) => handler({ url })));
};

/**
 * Android kills the process in the background and keeps the task: the disk and the intent the activity was created with
 * outlive it. `by` is what opens the app next: a link, which native is handed before JavaScript listens and no `url`
 * event says, or nothing, for the launcher.
 */
async function killed(
  old: Root,
  by: string | null,
  prepare?: (fakes: FakePorts) => void,
): Promise<Root> {
  const disk = diskOf(old);
  old.unmount();
  running = null;
  linking.handlers.clear();
  linking.newest = null;
  linking.broughtBack = true;
  await flush(60_000);
  const next = startRoot(disk, prepare);
  linking.newest = by ?? linking.newest;
  await flush();
  return next;
}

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
  linking.broughtBack = true;
  if (goes === 'first') old.unmount();
  const next = startRoot();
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
  linking.broughtBack = false;
  linking.takesSpentLinks = true;
  linking.newest = null;
  linking.handlers.clear();
  screens.broken = false;
  running = null;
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
    act(() => next.ports.navigation.go('home'));
    await flush();
    expect(next.moves).toEqual(['/scoring', '/']);
  });

  it('still moves from Home, where nothing is reopened and so nothing shows that the router is gone', async () => {
    const old = startRoot();
    await flush();
    const next = await relaunch(old);
    act(() => next.ports.navigation.go('settings'));
    await flush();
    expect(next.text()).toBe('at /settings');
  });

  it('is never moved by the old root, whose work may end after it has gone', async () => {
    const old = startRoot(inMatch());
    await flush();
    const next = await relaunch(old);
    act(() => old.ports.navigation.go('settings'));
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
    const next = startRoot();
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
    const next = startRoot();
    tapLink(SCORE_LINK);
    old.unmount();
    await flush();
    expect(old.parked()).toBe(0);
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  it('is acted on once when it came with the relaunch and the old root’s Home had taken it', async () => {
    const old = startRoot();
    await flush();
    tapLink(SCORE_LINK);
    const next = startRoot();
    old.unmount();
    await flush();
    expect(next.text()).toBe('at /scoring');
    expect(next.links()).toEqual([]);
    expect(everyLink(next)).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  it('is the new root’s when the old one heard it first and went before its Home could take it', async () => {
    const old = startRoot(inOtherMatch());
    await flush();
    // The old activity is going: its router shows no Home any more.
    vi.spyOn(old.ports.navigation, 'go').mockImplementation(() => undefined);
    tapLink(SCORE_LINK);
    expect(old.parked()).toBe(1);
    const next = startRoot();
    // Its Home comes up after all: the link is no longer its to take.
    expect(old.ports.pendingLink.take()).toBeNull();
    old.unmount();
    await flush();
    expect(next.text()).toBe('at /scoring');
    expect(matchOn(next)).toMatchObject({ fixtureId: FAKE_MATCH });
    expect(everyLink(next)).toEqual([{ mode: 'scoring', state: 'handled' }]);
  });

  // The old root goes one message later than the new one begins, and may be slow about it: both have a Home up here.
  it('is the new root’s once it has landed, with the old one still up on its own Home', async () => {
    const old = startRoot();
    await flush();
    const next = startRoot();
    await flush();
    tapLink(SCORE_LINK);
    await flush();
    expect(old.moves).toEqual([]);
    expect(old.parked()).toBe(0);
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
      vi.spyOn(fakes.ports.streamSettings, 'load').mockReturnValueOnce(reading);
    });
    await flush();
    const next = startRoot();
    await flush();
    letGo();
    await flush();
    tapLink(SCORE_LINK);
    await flush();
    expect(old.parked()).toBe(0);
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
    act(() => old.ports.navigation.go('home'));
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
    const second = startRoot({}, (fakes) => {
      vi.spyOn(fakes.ports.streamSettings, 'load').mockReturnValueOnce(
        new Promise(() => undefined),
      );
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

  it('is ignored once when a relaunch follows at once under a held broadcast', async () => {
    const old = startRoot({}, (fakes) =>
      fakes.engine.forceState({ kind: 'publishing', transport: 'srt', sinceEpochMs: 1 }),
    );
    await flush();
    tapLink(SCORE_LINK);
    const next = await relaunch(old);
    expect(next.text()).toBe('at /stream');
    expect(everyLink(next)).toEqual([{ mode: 'scoring', state: 'held' }]);
  });

  it('never writes its token, whichever root heard it', async () => {
    linking.launchUrl = SCORE_LINK;
    const old = startRoot();
    await flush();
    const next = await relaunch(old);
    // Past the window in which the same link is one arrival.
    await flush(2_000);
    tapLink(SCORE_LINK);
    await flush();
    expect(next.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    const lines = next.fakes.record.lines();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain(TOKEN);
  });
});

// On the phone (build b00c54c4, 2026-12-23): the last match came up, with nothing said, so a scorer could score the
// wrong one. The activity was restarted on its old MAIN intent and the link came through `onNewIntent`.
describe('a link that restarts an app Android had killed', () => {
  it('opens its own match, not the one the app was killed in, and does not come back', async () => {
    const played = startRoot(inOtherMatch());
    await flush();
    expect(matchOn(played)).toMatchObject({ fixtureId: 'other-match' });
    const linked = await killed(played, SCORE_LINK);
    expect(linked.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    expect(linked.text()).toBe('at /scoring');
    expect(matchOn(linked)).toMatchObject({ fixtureId: FAKE_MATCH });
    const relaunched = await relaunch(linked);
    expect(relaunched.links()).toEqual([]);
    const reopened = await killed(relaunched, null);
    expect(reopened.links()).toEqual([]);
    expect(reopened.text()).toBe('at /scoring');
    expect(matchOn(reopened)).toMatchObject({ fixtureId: FAKE_MATCH });
  });

  it('is told on Home when the server refuses it, and the last match does not cover that', async () => {
    const played = startRoot(inOtherMatch());
    await flush();
    const linked = await killed(
      played,
      'https://stg.seaznsports.com/app/score#not-a-token',
      (fakes) => fakes.scoring.revoke(),
    );
    expect(linked.moves.at(-1)).toBe('/');
    expect(linked.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    // The panel is a dialog, drawn outside the root's own container.
    expect(screen.getByText('Link not valid')).toBeTruthy();
  });

  it('is ignored, and said so, while a broadcast is held', async () => {
    const played = startRoot(inOtherMatch());
    await flush();
    const linked = await killed(played, SCORE_LINK, (fakes) =>
      fakes.engine.forceState({ kind: 'publishing', transport: 'srt', sinceEpochMs: 1 }),
    );
    expect(linked.text()).toBe('at /stream');
    expect(linked.links()).toEqual([{ mode: 'scoring', state: 'held' }]);
  });
});

// Link A first opened the activity, and Android keeps it on the activity's intent. Another match was scanned since.
describe('an activity Android brings back, first opened by a link long since opened', () => {
  const playingAnother = async (): Promise<Root> => {
    const played = startRoot(inOtherMatch());
    await flush();
    linking.launchUrl = SCORE_LINK;
    return played;
  };
  /** Android destroyed the activity, or Back closed it; the process lives. The scorer opens the app from Recents. */
  const reopened = async (old: Root, by: string | null = null): Promise<Root> => {
    old.unmount();
    await flush(60_000);
    linking.broughtBack = true;
    if (by !== null) tapLink(by);
    const next = startRoot();
    await flush();
    return next;
  };

  it('comes back to the current match after a kill, and opens no link', async () => {
    const back = await killed(await playingAnother(), null);
    expect(back.links()).toEqual([]);
    expect(back.text()).toBe('at /scoring');
    expect(matchOn(back)).toMatchObject({ fixtureId: 'other-match' });
  });

  it('comes back to the current match with the process alive, and opens no link', async () => {
    const back = await reopened(await playingAnother());
    expect(back.links()).toEqual([]);
    expect(back.text()).toBe('at /scoring');
    expect(matchOn(back)).toMatchObject({ fixtureId: 'other-match' });
  });

  it('opens a new link that woke it after a kill', async () => {
    const played = await playingAnother();
    linking.launchUrl = `https://stg.seaznsports.com/app/score#not-a-token`;
    const linked = await killed(played, SCORE_LINK);
    expect(linked.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    expect(matchOn(linked)).toMatchObject({ fixtureId: FAKE_MATCH });
  });

  it.each([true, false])(
    'opens a new link tapped with the process alive, and that alone (native part: %s)',
    async (native) => {
      linking.takesSpentLinks = native;
      const played = await playingAnother();
      linking.launchUrl = `https://stg.seaznsports.com/app/score#not-a-token`;
      const linked = await reopened(played, SCORE_LINK);
      expect(linked.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
      expect(matchOn(linked)).toMatchObject({ fixtureId: FAKE_MATCH });
    },
  );

  it('still opens the old link without the native part, as before', async () => {
    linking.takesSpentLinks = false;
    const back = await killed(await playingAnother(), null);
    expect(back.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    expect(matchOn(back)).toMatchObject({ fixtureId: FAKE_MATCH });
  });

  it('opens a link that starts the app, not brought back', async () => {
    linking.launchUrl = SCORE_LINK;
    const root = startRoot(inOtherMatch());
    await flush();
    expect(root.links()).toEqual([{ mode: 'scoring', state: 'handled' }]);
    expect(matchOn(root)).toMatchObject({ fixtureId: FAKE_MATCH });
  });
});
