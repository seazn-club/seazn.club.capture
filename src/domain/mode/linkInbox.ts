/**
 * The rules of the links one JS process is given, pure: which React root hears a URL, and which is never heard again
 * (N78, N79). `incomingLink.ts` runs them over `expo-linking`. A URL may carry a code's token: it is held in this state,
 * in memory, and never logged or stored.
 */

/** The same URL inside this window is one arrival: some cold starts report the launch URL and then a `url` event. */
export const DUPLICATE_WINDOW_MS = 2_000;

/**
 * A root that begins while the last one is up, or this soon after it ended, replaces it: Android relaunched the activity.
 * The two are one message apart on the main thread, and nobody closes the app and taps a link in this long.
 */
export const RELAUNCH_WINDOW_MS = 2_000;

/**
 * One URL the phone handed over. `launch`: the one a root's activity was opened with, which the phone answers again and
 * again. `event`: a link tapped while the process was up, said once.
 */
export type Arrival = {
  readonly url: string;
  readonly at: number;
  readonly by: 'launch' | 'event';
};

/** What the inbox holds for the newest root, the only one that hears. */
export type InboxState = {
  readonly listening: boolean;
  /** Came while nobody listened: the next listener is given it. */
  readonly waiting: Arrival | null;
  /** Given to the newest root, which has not acted on it yet (`claimed`). */
  readonly given: Arrival | null;
  /** The last arrival of all, for the duplicate rule. */
  readonly last: Arrival | null;
  /** The launch URL the last root to ask was answered. */
  readonly launch: string | null;
  /** The newest root has had, or is to be given, a link by event: newer than any launch URL. */
  readonly tapped: boolean;
};

export const EMPTY_INBOX: InboxState = {
  listening: false,
  waiting: null,
  given: null,
  last: null,
  launch: null,
  tapped: false,
};

/** The state after a step, and the arrival the newest root's listener is to be given now, if any. */
export type InboxStep = { readonly state: InboxState; readonly give: Arrival | null };

const quiet = (state: InboxState): InboxStep => ({ state, give: null });
const give = (state: InboxState, arrival: Arrival): InboxStep => ({
  state: { ...state, waiting: null, given: arrival },
  give: arrival,
});

/** Whether a root that begins now replaces the one before; `endedAt` is null while that one is up. */
export const replacesRoot = (before: { readonly endedAt: number | null } | null, now: number) =>
  before !== null && (before.endedAt === null || now - before.endedAt < RELAUNCH_WINDOW_MS);

/** A URL came: to the listener, or kept until there is one, a later one in the place of an earlier. */
function arrived(state: InboxState, arrival: Arrival): InboxStep {
  const { last } = state;
  if (arrival.url.length === 0) return quiet(state);
  if (last !== null && last.url === arrival.url && arrival.at - last.at < DUPLICATE_WINDOW_MS)
    return quiet(state);
  const next = { ...state, last: arrival, tapped: state.tapped || arrival.by === 'event' };
  return next.listening ? give(next, arrival) : quiet({ ...next, waiting: arrival });
}

/** A `url` event: a link tapped now. */
export const heard = (state: InboxState, url: string, at: number): InboxStep =>
  arrived(state, { url, at, by: 'event' });

/**
 * A root begins. What nobody was given is its own, and so is what the root it replaces was given a moment ago and has not
 * acted on: one tap is acted on once. A launch URL goes with its activity, so a root that replaces nothing leaves it.
 */
export function began(state: InboxState, replaces: boolean, at: number): InboxState {
  const { given } = state;
  // Only a root that replaces another can begin this soon after one was given a link.
  const justGiven = given !== null && at - given.at < RELAUNCH_WINDOW_MS ? given : null;
  const left = state.waiting ?? justGiven;
  const waiting = replaces || left?.by === 'event' ? left : null;
  return {
    ...state,
    listening: false,
    waiting,
    given: null,
    tapped: waiting?.by === 'event',
  };
}

/** What a root asked at its start: the URL its activity was opened with, and native's newest for the process's first. */
export type LaunchAnswer = {
  readonly url: string | null;
  readonly newest: string | null;
  readonly replaces: boolean;
  readonly at: number;
};

/**
 * The launch URL is answered, which may be long after a link came by event. It is the older of the two whichever is heard
 * first (Android keeps an activity's first intent for its life), so it never takes that link's place or follows it. Nor
 * is a root that replaced another given the one that root had.
 */
export function launched(state: InboxState, answer: LaunchAnswer): InboxStep {
  if (answer.replaces && answer.url === state.launch) return quiet(state);
  const next = { ...state, launch: answer.url };
  if (state.tapped) return quiet(next);
  return arrived(next, { url: answer.newest ?? answer.url ?? '', at: answer.at, by: 'launch' });
}

/** The newest root listens: it is given what waited, once. */
export function listened(state: InboxState): InboxStep {
  const next = { ...state, listening: true };
  return state.waiting === null ? quiet(next) : give(next, state.waiting);
}

/** The newest root acts on an arrival: `ok` once, and only while it is still the one given. */
export const claimed = (state: InboxState, arrival: Arrival) =>
  state.given === arrival ? { ok: true, state: { ...state, given: null } } : { ok: false, state };
