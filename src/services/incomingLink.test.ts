import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const linking = vi.hoisted(() => ({
  /** The URL of the intent the activity was created with. */
  initial: vi.fn<() => Promise<string | null>>(),
  /** The last URL native was handed, by any intent since the process began. */
  newest: null as string | null,
  handlers: new Set<(event: { url: string }) => void>(),
}));

vi.mock('expo-linking', () => ({
  getInitialURL: () => linking.initial(),
  getLinkingURL: () => linking.newest,
  addEventListener: (_type: 'url', handler: (event: { url: string }) => void) => {
    linking.handlers.add(handler);
    return { remove: () => linking.handlers.delete(handler) };
  },
}));

import { createIncomingLink, createLinkInbox } from '@/services/incomingLink';

const URL_A = 'https://stg.seaznsports.com/app/day#md_fake';
const URL_B = 'https://stg.seaznsports.com/app/score#dl_fake';
/** A link tapped while JavaScript hears the phone: native notes it, then says so. */
const emit = (url: string) => {
  linking.newest = url;
  linking.handlers.forEach((h) => h({ url }));
};
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  linking.newest = null;
  linking.handlers.clear();
});

describe('createIncomingLink', () => {
  let nowMs = 1_000;
  /** One root's port, over the inbox of a process of its own. */
  const port = () => createIncomingLink(createLinkInbox(() => nowMs));

  beforeEach(() => {
    nowMs = 1_000;
    linking.initial.mockReset();
    linking.initial.mockResolvedValue(null);
  });
  afterEach(() => vi.restoreAllMocks());

  it('delivers the initial URL once, after subscribe', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    expect(heard).toEqual([]);
    await flush();
    expect(heard).toEqual([URL_A]);
  });

  it('delivers a later event', async () => {
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    await flush();
    emit(URL_B);
    expect(heard).toEqual([URL_B]);
  });

  it('delivers the initial URL plus the same event within 2 s once', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    await flush();
    nowMs += 1_999;
    emit(URL_A);
    expect(heard).toEqual([URL_A]);
  });

  it('delivers the same URL again after 2 s, and a different one at once', async () => {
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    await flush();
    emit(URL_A);
    emit(URL_B);
    nowMs += 2_000;
    emit(URL_A);
    expect(heard).toEqual([URL_A, URL_B, URL_A]);
  });

  it('tells an unsubscribed listener nothing more, the initial URL included', async () => {
    let resolveInitial: (url: string | null) => void = () => undefined;
    linking.initial.mockReturnValue(new Promise((resolve) => (resolveInitial = resolve)));
    const heard: string[] = [];
    const off = port().subscribe((url) => heard.push(url));
    off();
    resolveInitial(URL_A);
    await flush();
    emit(URL_B);
    expect(heard).toEqual([]);
  });

  it('delivers nothing and never throws when the initial URL read rejects', async () => {
    linking.initial.mockRejectedValue(new Error('no activity'));
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    await flush();
    emit(URL_B);
    expect(heard).toEqual([URL_B]);
  });

  it('delivers nothing for an empty initial URL', async () => {
    linking.initial.mockResolvedValue('');
    const heard: string[] = [];
    port().subscribe((url) => heard.push(url));
    await flush();
    expect(heard).toEqual([]);
  });

  it('does not hand the initial URL to a second subscriber of the same port (a remounted hook)', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const link = port();
    const first: string[] = [];
    const off = link.subscribe((url) => first.push(url));
    await flush();
    off();
    nowMs += 60_000;
    const second: string[] = [];
    link.subscribe((url) => second.push(url));
    await flush();
    expect(first).toEqual([URL_A]);
    expect(second).toEqual([]);
  });

  it('keeps the initial URL for the subscriber that stays (an effect that runs twice)', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const link = port();
    const heard: string[] = [];
    link.subscribe((url) => heard.push(url))();
    link.subscribe((url) => heard.push(url));
    await flush();
    expect(heard).toEqual([URL_A]);
  });

  it('keeps a link nobody is listening for, and gives it once to the first who does', async () => {
    const link = port();
    await flush();
    emit(URL_B);
    const heard: string[] = [];
    const off = link.subscribe((url) => heard.push(url));
    expect(heard).toEqual([URL_B]);
    off();
    const later: string[] = [];
    link.subscribe((url) => later.push(url));
    expect(later).toEqual([]);
  });

  it('keeps only the last of two: the initial URL, then the link tapped after it', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const link = port();
    await flush();
    emit(URL_B);
    const heard: string[] = [];
    link.subscribe((url) => heard.push(url));
    await flush();
    expect(heard).toEqual([URL_B]);
  });

  it('keeps the initial URL however long the app takes to listen', async () => {
    linking.initial.mockResolvedValue(URL_A);
    const link = port();
    await flush();
    nowMs += 60_000;
    const heard: string[] = [];
    link.subscribe((url) => heard.push(url));
    expect(heard).toEqual([URL_A]);
  });
});

/** Android relaunches the activity: a second root in the same process, over the same launch intent. */
describe('createIncomingLink for a second root', () => {
  let nowMs = 1_000;
  let inbox = createLinkInbox(() => nowMs);
  const root = () => createIncomingLink(inbox);
  /** A root that listens, and acts on what it hears unless told not to; `off` is its shell going (a crash), `end` the root itself, as its activity closes. */
  const listen = (port = root(), acts = true) => {
    const heard: string[] = [];
    const claims: (() => boolean)[] = [];
    const off = port.subscribe((url, claim) => {
      heard.push(url);
      claims.push(claim);
      if (acts) claim();
    });
    const end = () => {
      port.end();
      off();
    };
    return { heard, claims, off, end };
  };

  beforeEach(() => {
    nowMs = 1_000;
    linking.initial.mockReset();
    linking.initial.mockResolvedValue(URL_A);
    inbox = createLinkInbox(() => nowMs);
  });

  it.each([
    ['still up when it begins', false],
    ['gone just before it begins', true],
  ])('does not give it the launch URL again, the first root %s', async (_name, goneFirst) => {
    const first = listen();
    await flush();
    nowMs += 600_000;
    if (goneFirst) {
      first.end();
      nowMs += 1_999;
    }
    const port = root();
    if (!goneFirst) first.end();
    await flush();
    nowMs += 30_000;
    const second = listen(port);
    await flush();
    expect(first.heard).toEqual([URL_A]);
    expect(second.heard).toEqual([]);
  });

  // A root whose crash screen is up listens to nothing, and is still the root Android is about to replace.
  it('does not give it the launch URL again when the first root had long stopped listening', async () => {
    const first = listen();
    await flush();
    first.off();
    nowMs += 600_000;
    const second = listen();
    first.end();
    await flush();
    expect(first.heard).toEqual([URL_A]);
    expect(second.heard).toEqual([]);
  });

  it('does not give it to a third root when the second, long up, never listened', async () => {
    const first = listen();
    await flush();
    root();
    first.end();
    nowMs += 600_000;
    const third = listen();
    await flush();
    expect(first.heard).toEqual([URL_A]);
    expect(third.heard).toEqual([]);
  });

  // The same launch may be a new tap, or Recents after Back; JavaScript cannot tell them apart.
  it('gives it the same URL when the app had been closed and is launched with it again', async () => {
    const first = listen();
    await flush();
    first.end();
    nowMs += 2_000;
    const second = listen();
    await flush();
    expect(second.heard).toEqual([URL_A]);
  });

  it('gives it another URL however soon it comes', async () => {
    const first = listen();
    await flush();
    first.end();
    linking.initial.mockResolvedValue(URL_B);
    const second = listen();
    await flush();
    expect(second.heard).toEqual([URL_B]);
  });

  it.each([500, 5_000])(
    'gives it the launch URL no root has had, once, %i ms after the first asked',
    async (ms) => {
      root();
      await flush();
      nowMs += ms;
      const second = listen();
      await flush();
      expect(second.heard).toEqual([URL_A]);
    },
  );

  it('gives it a launch URL the first never took, though the root before that had just closed', async () => {
    linking.initial.mockResolvedValue(null);
    listen().end();
    await flush();
    linking.initial.mockResolvedValue(URL_A);
    root();
    await flush();
    nowMs += 1_000;
    const port = root();
    await flush();
    expect(listen(port).heard).toEqual([URL_A]);
  });

  it('drops a launch URL nobody took when the app is closed, then opened without one', async () => {
    root().end();
    await flush();
    nowMs += 2_000;
    linking.initial.mockResolvedValue(null);
    const second = listen();
    await flush();
    expect(second.heard).toEqual([]);
  });

  it('gives a third root nothing again, begun before the second listened', async () => {
    const first = listen();
    await flush();
    nowMs += 600_000;
    root();
    nowMs += 1_000;
    const port = root();
    first.end();
    await flush();
    expect(listen(port).heard).toEqual([]);
  });

  it('gives an old root nothing when it listens only after the new one has begun', async () => {
    linking.initial.mockResolvedValue(null);
    const old = root();
    const port = root();
    await flush();
    emit(URL_A);
    const late = listen(old);
    const second = listen(port);
    const later = listen(old);
    emit(URL_B);
    later.off();
    late.off();
    nowMs += 5_000;
    emit(URL_A);
    expect(late.heard).toEqual([]);
    expect(later.heard).toEqual([]);
    expect(second.heard).toEqual([URL_A, URL_B, URL_A]);
  });

  it('gives a link that comes between the two to the new root alone, once', async () => {
    linking.initial.mockResolvedValue(null);
    const first = listen();
    await flush();
    const port = root();
    emit(URL_B);
    const second = listen(port);
    first.end();
    nowMs += 5_000;
    emit(URL_A);
    expect(first.heard).toEqual([]);
    expect(second.heard).toEqual([URL_B, URL_A]);
  });

  // However long after: Android may destroy an activity it keeps in Recents, and the process lives on. The activity it
  // creates again has the intent it first had, so the phone may answer the first link once more (I1).
  it.each([
    [0, null],
    [0, URL_A],
    [600_000, null],
    [600_000, URL_A],
  ])(
    'gives it a link tapped %i ms after the first went, over launch URL %s',
    async (ms, launch) => {
      linking.initial.mockResolvedValue(launch);
      listen().end();
      await flush();
      nowMs += ms;
      emit(URL_B);
      const port = root();
      await flush();
      expect(listen(port).heard).toEqual([URL_B]);
    },
  );

  it.each(['listens before the phone answers', 'listens after'])(
    'never gives it the launch URL after a link tapped as it began: %s',
    async (when) => {
      listen().end();
      await flush();
      nowMs += 600_000;
      const port = root();
      emit(URL_B);
      if (when === 'listens after') await flush();
      const second = listen(port);
      await flush();
      expect(second.heard).toEqual([URL_B]);
    },
  );

  // A font size changed while the app was away: the link brings it back, and the relaunch comes with the link.
  it('gives it a link the first heard a moment before it began and had not acted on', async () => {
    linking.initial.mockResolvedValue(null);
    const first = listen(root(), false);
    await flush();
    emit(URL_B);
    nowMs += 1_999;
    const second = listen(root(), false);
    first.end();
    expect(first.heard).toEqual([URL_B]);
    expect(second.heard).toEqual([URL_B]);
    // It is the new root's now: the old one's Home, slow to come up, may not act on it.
    expect(first.claims.map((claim) => claim())).toEqual([false]);
    expect(second.claims.map((claim) => claim())).toEqual([true]);
  });

  it.each([
    ['the first has acted on', true, 0],
    ['the first had time to act on', false, 2_000],
  ])('does not give it a link %s', async (_name, acts, ms) => {
    linking.initial.mockResolvedValue(null);
    const first = listen(root(), acts);
    await flush();
    emit(URL_B);
    nowMs += ms;
    const port = root();
    first.end();
    await flush();
    expect(first.heard).toEqual([URL_B]);
    expect(listen(port).heard).toEqual([]);
  });

  it('lets a link be claimed once', async () => {
    const first = listen(root(), false);
    await flush();
    expect(first.claims.flatMap((claim) => [claim(), claim()])).toEqual([true, false]);
  });

  it.each([
    ['relaunched', 0],
    ['closed, and opened again without a link', 600_000],
  ])('never gives it the link native still holds, long heard: %s', async (_name, closedMs) => {
    linking.initial.mockResolvedValue(null);
    const first = listen();
    await flush();
    emit(URL_B);
    nowMs += 600_000;
    first.end();
    nowMs += closedMs;
    const second = listen();
    await flush();
    expect(first.heard).toEqual([URL_B]);
    expect(second.heard).toEqual([]);
  });

  it('listens to the phone once for the process, however many roots begin', async () => {
    listen().end();
    listen().end();
    await flush();
    expect(linking.handlers.size).toBe(1);
  });
});

/**
 * Android killed the app and kept its task. A link then restarts the activity on the intent it first had and hands the
 * link over on its own, before JavaScript has listened to anything: no launch URL names it and no event says it. Native
 * keeps the last one it was handed.
 */
describe('createIncomingLink for a link that restarts a killed app', () => {
  let nowMs = 1_000;
  let inbox = createLinkInbox(() => nowMs);
  const listen = () => {
    const heard: string[] = [];
    createIncomingLink(inbox).subscribe((url) => heard.push(url));
    return heard;
  };

  beforeEach(() => {
    nowMs = 1_000;
    linking.initial.mockReset();
    linking.initial.mockResolvedValue(null);
    linking.newest = URL_A;
    inbox = createLinkInbox(() => nowMs);
  });

  it('hears it, though the activity was first opened from the launcher', async () => {
    const heard = listen();
    await flush();
    expect(heard).toEqual([URL_A]);
  });

  it('hears it though the activity cannot be asked', async () => {
    linking.initial.mockRejectedValue(new Error('no activity'));
    const heard = listen();
    await flush();
    expect(heard).toEqual([URL_A]);
  });

  it('hears it once when its event comes too', async () => {
    const heard = listen();
    await flush();
    emit(URL_A);
    expect(heard).toEqual([URL_A]);
  });

  it('hears it, not the link the activity was first opened with, which a relaunch does not bring back', async () => {
    linking.initial.mockResolvedValue(URL_B);
    const heard = listen();
    await flush();
    nowMs += 600_000;
    const relaunched = listen();
    await flush();
    expect(heard).toEqual([URL_A]);
    expect(relaunched).toEqual([]);
  });

  it('keeps it for the root that replaces one which had not listened yet', async () => {
    createIncomingLink(inbox);
    await flush();
    nowMs += 1_000;
    const heard = listen();
    await flush();
    expect(heard).toEqual([URL_A]);
  });
});
