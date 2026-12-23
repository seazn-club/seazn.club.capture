import { addEventListener, getInitialURL } from 'expo-linking';
import type { IncomingLinkPort } from '@/services/devicePorts';

/** The same URL inside this window is one arrival: some cold starts report the launch URL and then a `url` event. */
export const DUPLICATE_WINDOW_MS = 2_000;

/**
 * A root that begins while the last one is up, or this soon after it ended, replaces it: Android relaunched the activity.
 * The two are one message apart on the main thread, and nobody closes the app and taps a link in this long.
 */
export const RELAUNCH_WINDOW_MS = 2_000;

type Listener = (url: string) => void;

/** One React root, from the moment it makes its ports until its layout has gone. */
type Root = { endedAt: number | null };

/** The links one JS process is given, and which of its roots is to hear them. */
export type LinkInbox = {
  /**
   * A root begins. From here on what arrives is for it alone, and so is the launch URL, unless it only replaced a root
   * that was given it.
   */
  begin(): IncomingLinkPort;
};

/**
 * One slot for the URLs the phone is asked to open, over `expo-linking`: the one the activity was launched with, then
 * each `url` event. A URL may carry a code's token in its fragment: it is held in memory only, never logged or stored.
 *
 * - **Nobody listening yet** (the root's gate has not settled): the last URL waits for the listener and is given to it
 *   once, as a later tap replaces an earlier one nobody took.
 * - **A relaunch.** Android makes a new activity over the same intent and a new root in the same process, so
 *   `getInitialURL` answers with the launch URL again, and a root that replaced another is not given what a root before
 *   it was. It is the roots that count, not who listens: a crash screen listens to nothing, and a root may be replaced
 *   before its gate has settled.
 * - **The app closed, then opened.** A root that replaces nothing is given its launch URL, the same one as before too.
 *   The link was tapped again, or the app was opened from Recents after Back had closed it, which hands the activity
 *   the intent it first had. Android marks only the second (`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`) and `expo-linking`
 *   does not say, so both open the link: that costs less than a tap that does nothing.
 * - **Two roots at once.** The old one goes only after the new one began, and may still settle after it. Only the last
 *   root to begin hears anything.
 */
export function createLinkInbox(now: () => number = Date.now): LinkInbox {
  let hearing = false;
  let newest: Root | null = null;
  let listener: Listener | null = null;
  let waiting: { readonly url: string; readonly launched: boolean } | null = null;
  let last: { readonly url: string; readonly at: number } | null = null;
  let launch: string | null = null;

  const arrive = (url: string, launched = false) => {
    if (url.length === 0) return;
    const at = now();
    if (last !== null && last.url === url && at - last.at < DUPLICATE_WINDOW_MS) return;
    last = { url, at };
    if (listener === null) waiting = { url, launched };
    else listener(url);
  };
  const isUpOrJustEnded = (root: Root) =>
    root.endedAt === null || now() - root.endedAt < RELAUNCH_WINDOW_MS;
  /** Gives the root the URL its activity was launched with, unless it replaced one that was given it. */
  const askLaunch = (replaces: boolean) => {
    // A launch URL no root took goes with its activity: this root asks for its own, which is the same one if relaunched.
    if (waiting?.launched) waiting = last = launch = null;
    getInitialURL().then(
      (url) => {
        if (replaces && url === launch) return;
        launch = url;
        arrive(url ?? '', true);
      },
      () => undefined,
    );
  };
  const portOf = (root: Root): IncomingLinkPort => ({
    subscribe: (next) => {
      if (root !== newest) return () => undefined;
      listener = next;
      const kept = waiting;
      waiting = null;
      if (kept !== null) next(kept.url);
      return () => {
        if (listener === next) listener = null;
      };
    },
    end: () => {
      root.endedAt = now();
    },
  });
  return {
    begin: () => {
      if (!hearing) addEventListener('url', (event) => arrive(event.url));
      hearing = true;
      const replaces = newest !== null && isUpOrJustEnded(newest);
      const root: Root = { endedAt: null };
      newest = root;
      listener = null;
      askLaunch(replaces);
      return portOf(root);
    },
  };
}

/** The process's one inbox: a relaunched root must know what the root before it was given. */
const phoneInbox = createLinkInbox();

/** One root's incoming links, made with its ports. */
export function createIncomingLink(inbox: LinkInbox = phoneInbox): IncomingLinkPort {
  return inbox.begin();
}
