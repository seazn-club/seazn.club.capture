import type { LastEnd, Refusal } from '@/domain/session/Pairing';

/**
 * What the server can say to a paired phone, as the kit scripts it: a beat's
 * answer, or a start's refusal. The fake applies one at once; the JVM host
 * (Task 27) scripts its next answer and waits for it to be heard.
 */
export type ServerSays =
  | { readonly word: 'go-live'; readonly cause: 'organiser' | 'automatic' }
  | { readonly word: 'live' }
  | { readonly word: 'over'; readonly lastEnd: LastEnd }
  | { readonly word: 'refused'; readonly refusal: Refusal }
  | { readonly word: 'replaced' }
  | { readonly word: 'taken' }
  | { readonly word: 'code-ended' }
  /** N46 (web #1265): a court claim from a build below the server's court minimum, 426 `app_outdated`. */
  | { readonly word: 'app-outdated' }
  /** Owner, 2026-12-04 (web f06a224b52): a match's own code's claim, 409 `court_streamed`; its court's phone streams it. */
  | { readonly word: 'court-streamed' };
