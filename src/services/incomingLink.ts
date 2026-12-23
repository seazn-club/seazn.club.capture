import { addEventListener, getInitialURL, getLinkingURL } from 'expo-linking';
import type { IncomingLinkPort } from '@/services/devicePorts';

/** The same URL inside this window is one arrival: some cold starts report the launch URL and then a `url` event. */
export const DUPLICATE_WINDOW_MS = 2_000;

/**
 * A root that begins while the last one is up, or this soon after it ended, replaces it: Android relaunched the activity.
 * The two are one message apart on the main thread, and nobody closes the app and taps a link in this long.
 */
export const RELAUNCH_WINDOW_MS = 2_000;

type Listener = (url: string) => void;

/** One URL the phone handed over; `launched` when a root's activity was opened with it, not told of it while it was up. */
type Arrival = { readonly url: string; readonly at: number; readonly launched: boolean };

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
 * One slot for the URLs the phone is asked to open, over `expo-linking`: the one the activity was opened with, then
 * each `url` event. A URL may carry a code's token in its fragment: it is held in memory only, never logged or stored.
 *
 * - **Nobody listening yet** (the root's gate has not settled): the last URL waits for the listener and is given to it
 *   once, as a later tap replaces an earlier one nobody took.
 * - **A killed app, restarted by a link** (N79). Android creates the activity again on the intent it FIRST had, so
 *   `getInitialURL` names no link, or an old one, and hands the tapped link to `onNewIntent`, whose event has no
 *   listener yet. `expo-linking`'s native side notes every intent's URL as it comes, so the process's first root takes
 *   the newest it has (`getLinkingURL`). A later root never does: from then on every such link has its event, and what
 *   native still holds is long heard.
 * - **A relaunch.** Android makes a new activity over the same intent and a new root in the same process, so
 *   `getInitialURL` answers with the launch URL again, and a root that replaced another is not given what a root before
 *   it was. It is the roots that count, not who listens: a crash screen listens to nothing, and a root may be replaced
 *   before its gate has settled. A link that brought the app back and relaunched it at once may reach the old root
 *   first, which goes before it can open it: the new one is given it too.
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
  let waiting: Arrival | null = null;
  let last: Arrival | null = null;
  let launch: string | null = null;

  const arrive = (url: string, launched = false) => {
    if (url.length === 0) return;
    const at = now();
    if (last !== null && last.url === url && at - last.at < DUPLICATE_WINDOW_MS) return;
    last = { url, at, launched };
    if (listener === null) waiting = last;
    else listener(url);
  };
  const isUpOrJustEnded = (root: Root) =>
    root.endedAt === null || now() - root.endedAt < RELAUNCH_WINDOW_MS;
  /** What the root before leaves to one that begins. */
  const inherit = (replaces: boolean) => {
    if (replaces) {
      const justHeard = last !== null && !last.launched && now() - last.at < RELAUNCH_WINDOW_MS;
      if (justHeard) waiting = last;
      return;
    }
    // The URL its activity was opened with goes with it.
    if (waiting?.launched) waiting = null;
  };
  /** Gives the root the URL its activity was opened with, unless it replaced one that was given it. */
  const askLaunch = (replaces: boolean, first: boolean) => {
    const launched = (url: string | null) => {
      if (replaces && url === launch) return;
      launch = url;
      arrive((first ? getLinkingURL() : null) ?? url ?? '', true);
    };
    getInitialURL().then(launched, () => {
      if (first) launched(null);
    });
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
      const first = !hearing;
      if (first) addEventListener('url', (event) => arrive(event.url));
      hearing = true;
      const replaces = newest !== null && isUpOrJustEnded(newest);
      const root: Root = { endedAt: null };
      newest = root;
      listener = null;
      inherit(replaces);
      askLaunch(replaces, first);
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
