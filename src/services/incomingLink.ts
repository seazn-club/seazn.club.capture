import { addEventListener, getInitialURL } from 'expo-linking';
import type { IncomingLinkPort } from '@/services/devicePorts';

/** The same URL inside this window is one arrival: some cold starts report the launch URL and then a `url` event. */
export const DUPLICATE_WINDOW_MS = 2_000;

/**
 * A root that begins while the last one is listening, or this soon after it stopped, replaces it: Android relaunched the
 * activity. The two are one message apart on the main thread, and nobody closes the app and taps a link in this long.
 */
export const RELAUNCH_WINDOW_MS = 2_000;

type Listener = (url: string) => void;

/** The links one JS process is given, whichever root is up to hear them. */
export type LinkInbox = {
  /** A root begins: from here on what arrives is for it, and so is the launch URL, unless it only replaced a root. */
  begin(): void;
  subscribe(listener: Listener): () => void;
};

/**
 * One slot for the URLs the phone is asked to open, over `expo-linking`: the one the activity was launched with, then
 * each `url` event. A URL may carry a code's token in its fragment: it is held in memory only, never logged or stored.
 *
 * - **Nobody listening yet** (the root's gate has not settled): the last URL waits for the listener and is given to it
 *   once, as a later tap replaces an earlier one nobody took.
 * - **A relaunch.** Android makes a new activity over the same intent and a new root in the same process, so
 *   `getInitialURL` answers with the launch URL again. A root that replaced another is not given the URL a root before
 *   it was; one that began after the app was closed is, since only another tap launches the app with it.
 * - **Two roots at once.** The old one goes only after the new one began, so what arrives then is the new one's.
 */
export function createLinkInbox(now: () => number = Date.now): LinkInbox {
  let hearing = false;
  let listener: Listener | null = null;
  let stoppedAt: number | null = null;
  let waiting: { readonly url: string; readonly launched: boolean } | null = null;
  let last: { readonly url: string; readonly at: number } | null = null;
  let launch: string | null = null;

  const stop = () => {
    listener = null;
    stoppedAt = now();
  };
  const arrive = (url: string, launched = false) => {
    if (url.length === 0) return;
    const at = now();
    if (last !== null && last.url === url && at - last.at < DUPLICATE_WINDOW_MS) return;
    last = { url, at };
    if (listener === null) waiting = { url, launched };
    else listener(url);
  };
  return {
    begin: () => {
      if (!hearing) addEventListener('url', (event) => arrive(event.url));
      hearing = true;
      if (listener !== null) stop();
      // A launch URL no root took goes with its activity: this root asks for its own, which is the same one if relaunched.
      if (waiting?.launched) waiting = last = launch = null;
      const replaces = stoppedAt !== null && now() - stoppedAt < RELAUNCH_WINDOW_MS;
      getInitialURL().then(
        (url) => {
          if (replaces && url === launch) return;
          launch = url;
          arrive(url ?? '', true);
        },
        () => undefined,
      );
    },
    subscribe: (next) => {
      listener = next;
      const kept = waiting;
      waiting = null;
      if (kept !== null) next(kept.url);
      return () => {
        if (listener === next) stop();
      };
    },
  };
}

/** The process's one inbox: a relaunched root must know what the root before it was given. */
const phoneInbox = createLinkInbox();

/** One root's incoming links, made with its ports. */
export function createIncomingLink(inbox: LinkInbox = phoneInbox): IncomingLinkPort {
  inbox.begin();
  return { subscribe: inbox.subscribe };
}
