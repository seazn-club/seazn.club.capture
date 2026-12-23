import { addEventListener, getInitialURL, getLinkingURL } from 'expo-linking';
import {
  began,
  claimed,
  EMPTY_INBOX,
  heard,
  launched,
  listened,
  replacesRoot,
  type Arrival,
  type InboxStep,
} from '@/domain/mode/linkInbox';
import type { IncomingLinkListener, IncomingLinkPort } from '@/services/devicePorts';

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
 * The rules (`linkInbox.ts`, a reducer) over `expo-linking`: one slot for the URLs the phone is asked to open, over `expo-linking`: the one the activity was opened with, then
 * each `url` event. A URL may carry a code's token in its fragment: it is held in memory only, never logged or stored.
 *
 * - **Nobody listening yet** (the root's gate has not settled): the last URL waits for the listener and is given to it
 *   once, as a later tap replaces an earlier one nobody took.
 * - **A killed app, restarted by a link** (N79). Android creates the activity again on the intent it FIRST had, so
 *   `getInitialURL` names no link, or an old one, and hands the tapped link to `onNewIntent`, whose event has no
 *   listener yet. `expo-linking`'s native side notes every intent's URL as it comes, so the process's first root takes
 *   the newest it has (`getLinkingURL`). A later root never does: from then on every such link has its event, and what
 *   native still holds is long heard.
 * - **An activity Android brings back** (N78, N79): created again from its saved state, or opened from Recents after Back.
 *   It has the intent it first had, whose link is long opened. Native takes the link off that intent before anything
 *   reads it (`SpentLinkPackage.kt`), so `getInitialURL` names none. Without that native part the link opens again.
 * - **A relaunch.** Android makes a new activity over the same intent and a new root in the same process. A root that
 *   replaced another is not given the launch URL a root before it was. It is the roots that count, not who listens: a
 *   crash screen listens to nothing, and a root may be replaced before its gate has settled. A link that brought the app
 *   back and relaunched it at once may reach the old root first: the new one is given it unless the old one has acted on
 *   it, which is what a listener's `claim` says.
 * - **The app closed, then opened.** A root that replaces nothing is given its launch URL, the same one as before too:
 *   the link was tapped again.
 * - **Two roots at once.** The old one goes only after the new one began, and may still settle after it. Only the last
 *   root to begin hears anything.
 */
export function createLinkInbox(now: () => number = Date.now): LinkInbox {
  let state = EMPTY_INBOX;
  let newest: Root | null = null;
  let listener: IncomingLinkListener | null = null;

  const claimOf = (root: Root, arrival: Arrival) => (): boolean => {
    if (root !== newest) return false;
    const claim = claimed(state, arrival);
    state = claim.state;
    return claim.ok;
  };
  const run = (step: InboxStep): void => {
    state = step.state;
    if (step.give !== null && newest !== null)
      listener?.(step.give.url, claimOf(newest, step.give));
  };
  /** Asks for the URL the root's activity was opened with; the process's first root takes native's newest too. */
  const askLaunch = (replaces: boolean, first: boolean): void => {
    const answered = (url: string | null): void => {
      const answer = { url, newest: first ? getLinkingURL() : null, replaces, at: now() };
      run(launched(state, answer));
    };
    getInitialURL().then(answered, () => {
      if (first) answered(null);
    });
  };
  const portOf = (root: Root): IncomingLinkPort => ({
    subscribe: (next) => {
      if (root !== newest) return () => undefined;
      listener = next;
      run(listened(state));
      return () => {
        if (listener !== next) return;
        listener = null;
        state = { ...state, listening: false };
      };
    },
    end: () => {
      root.endedAt = now();
    },
  });
  return {
    begin: () => {
      const first = newest === null;
      if (first) addEventListener('url', (event) => run(heard(state, event.url, now())));
      const replaces = replacesRoot(newest, now());
      const root: Root = { endedAt: null };
      newest = root;
      listener = null;
      state = began(state, replaces, now());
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
