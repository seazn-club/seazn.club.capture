import { describe, expect, it } from 'vitest';
import {
  began,
  claimed,
  EMPTY_INBOX,
  heard,
  launched,
  listened,
  replacesRoot,
  type InboxState,
} from '@/domain/mode/linkInbox';

const A = 'https://stg.seaznsports.com/app/day#md_fake';
const B = 'https://stg.seaznsports.com/app/score#dl_fake';

/** What happens to the inbox, in words. Times are ms since the process began. */
type Event =
  | { readonly root: 'new' | 'replaces'; readonly at: number }
  | { readonly listens: true }
  | { readonly tap: string; readonly at: number }
  | {
      readonly launch: string | null;
      readonly at: number;
      readonly newest?: string;
      readonly replaces?: true;
    }
  | { readonly acts: true };

/** Runs them; answers each URL given, in order. */
function given(events: readonly Event[]): string[] {
  let state: InboxState = EMPTY_INBOX;
  const urls: string[] = [];
  for (const event of events) {
    if ('root' in event) state = began(state, event.root === 'replaces', event.at);
    else if ('acts' in event) {
      if (state.given !== null) state = claimed(state, state.given).state;
    } else {
      const step =
        'tap' in event
          ? heard(state, event.tap, event.at)
          : 'launch' in event
            ? launched(state, {
                url: event.launch,
                newest: event.newest ?? null,
                replaces: event.replaces === true,
                at: event.at,
              })
            : listened(state);
      state = step.state;
      if (step.give !== null) urls.push(step.give.url);
    }
  }
  return urls;
}

const listens = { listens: true } as const;
const acts = { acts: true } as const;
const first = { root: 'new', at: 0 } as const;
/** A root that opened launch link A and acted on it. */
const openedA: readonly Event[] = [first, listens, { launch: A, at: 0 }, acts];

describe('the link inbox', () => {
  it.each<[string, readonly Event[], string[]]>([
    ['a cold start by a link', [first, listens, { launch: A, at: 0 }], [A]],
    ['nothing: no link', [first, listens, { launch: null, at: 0 }], []],
    ['nothing: an empty link', [first, listens, { tap: '', at: 0 }], []],
    ['a link kept until the root listens', [first, { tap: B, at: 0 }, listens], [B]],
    [
      'the later of two nobody took',
      [first, { tap: A, at: 0 }, { tap: B, at: 1 }, listens, listens],
      [B],
    ],
    [
      'one arrival said twice, once',
      [first, listens, { launch: A, at: 0 }, { tap: A, at: 1_999 }],
      [A],
    ],
    [
      'the same link tapped again',
      [first, listens, { tap: A, at: 0 }, { tap: A, at: 2_000 }],
      [A, A],
    ],
    ['native’s newest to the first root', [first, listens, { launch: A, newest: B, at: 0 }], [B]],
    // I1: the process lives, the activity was destroyed long ago, and the phone still answers link A.
    [
      'the link tapped after the root began, answered A before it listens',
      [
        ...openedA,
        { root: 'new', at: 60_000 },
        { tap: B, at: 60_001 },
        { launch: A, at: 60_002 },
        listens,
      ],
      [A, B],
    ],
    [
      'the link tapped after the root began, answered A after it was given it',
      [
        ...openedA,
        { root: 'new', at: 60_000 },
        listens,
        { tap: B, at: 60_001 },
        acts,
        { launch: A, at: 60_002 },
      ],
      [A, B],
    ],
    [
      'the launch link of an app closed and opened with it again',
      [...openedA, { root: 'new', at: 60_000 }, listens, { launch: A, at: 60_000 }],
      [A, A],
    ],
    [
      'no launch link twice across a relaunch',
      [
        ...openedA,
        { root: 'replaces', at: 60_000 },
        listens,
        { launch: A, replaces: true, at: 60_000 },
      ],
      [A],
    ],
    // D: one tap is acted on once.
    [
      'what the replaced root had not acted on',
      [first, listens, { tap: B, at: 0 }, { root: 'replaces', at: 1_999 }, listens],
      [B, B],
    ],
    [
      'nothing the replaced root had acted on',
      [first, listens, { tap: B, at: 0 }, acts, { root: 'replaces', at: 1 }, listens],
      [B],
    ],
    [
      'nothing the replaced root was given long ago',
      [first, listens, { tap: B, at: 0 }, { root: 'replaces', at: 2_000 }, listens],
      [B],
    ],
    [
      'nothing of a launch nobody took when the app was closed',
      [first, { launch: A, at: 0 }, { root: 'new', at: 60_000 }, listens],
      [],
    ],
  ])('gives %s', (_name, events, urls) => {
    expect(given(events)).toEqual(urls);
  });

  it.each([
    ['none before it', null, 0, false],
    ['the one before still up', { endedAt: null }, 600_000, true],
    ['the one before just gone', { endedAt: 0 }, 1_999, true],
    ['the one before long gone', { endedAt: 0 }, 2_000, false],
  ])('a root replaces another: %s', (_name, before, now, replaces) => {
    expect(replacesRoot(before, now)).toBe(replaces);
  });
});
