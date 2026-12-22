import { gameTimeOf, type GameTime } from '@seazn/engine/core';
import { footballPadRules } from '@seazn/engine/pad';
import type { FootballCfg } from '@seazn/engine/sports/football';
import {
  anchorOf as anchorIn,
  correctionsIn as correctionsAmong,
  minutesAndSeconds,
  overtaken as overtakenBy,
  periodStarted as startedIn,
  restampAt,
  stampFor,
  withStamp,
  type AnchorEvent,
  type ClockAnchor,
  type MatchClockFacts,
} from '@/domain/scoring/matchClock';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { LedgerEvent } from '@/domain/scoring/wire';

export {
  anchorBase,
  needsResync,
  newestStamp,
  nowOn,
  reading,
  resyncTap,
  stampBase,
  stampFor,
} from '@/domain/scoring/matchClock';
export type {
  AnchorEvent,
  ClockAnchor,
  ClockBase,
  OwnClockTap,
  StampNow,
} from '@/domain/scoring/matchClock';

/**
 * Football's clock, pure (S2-5 design §7; ruling 107 to 109). The anchor, the reading, the corrections and the stamps are
 * the shared match clock's (`matchClock.ts`, S2-8 design §7), called here with football's event types and phases. What is
 * football's own is below: the match time the scorer sees, which counts from kick-off (§7.4), mirroring the web's
 * `matchClock` vector for vector (ruling X-11), and a substitution's stoppage (ruling 154).
 */

/** Football's clock event and period marker, as the shared clock reads them. */
export const FOOTBALL_CLOCK: MatchClockFacts = {
  clockType: 'football.clock',
  periodType: 'football.period',
};

/** The anchor of `phase`'s clock (`matchClock.ts`), read from football's events. */
export const anchorOf = (events: readonly AnchorEvent[], phase: string): ClockAnchor | null =>
  anchorIn(events, phase, FOOTBALL_CLOCK);

/** Whether `phase`'s first Start stands (`matchClock.ts`), read from football's events. */
export const periodStarted = (events: readonly AnchorEvent[], phase: string): boolean =>
  startedIn(events, phase, FOOTBALL_CLOCK);

/** Which of `events` are clock corrections, by index (`matchClock.ts`), read from football's events. */
export const correctionsIn = (events: readonly AnchorEvent[]): ReadonlySet<number> =>
  correctionsAmong(events, FOOTBALL_CLOCK);

/** Whether this phone's queued football clock tap was overtaken by another screen's (`matchClock.ts`). */
export const overtaken = (
  tap: Pick<QueuedEvent, 'type' | 'payload' | 'base'>,
  ledger: readonly LedgerEvent[],
  linkId: string,
  ownEventIds: readonly string[],
): boolean => overtakenBy(tap, ledger, linkId, ownEventIds, FOOTBALL_CLOCK);

// ---------------------------------------------------------------------------------------------------------------
// Match time (ruling 108, 109)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Every clock period the cfg reaches, in play order, and its nominal length in seconds. The engine's own table
 * (`phaseLengths`, `football.ts`), which it does not export: `halfMinutes` for each half (or quarter) and
 * `extraTime.halfMinutes` for each extra-time half when extra time is on; `periodSeconds` overrides a group's periods
 * only when it gives the group unequal values (a uniform map says nothing the scalar does not, and the engine ignores it).
 */
export function periodLengths(cfg: FootballCfg): Readonly<Record<string, number>> {
  const regulation = cfg.halves === 4 ? ['H1', 'Q2', 'Q3', 'Q4'] : ['H1', 'H2'];
  const extra = cfg.extraTime.enabled ? ['ET_H1', 'ET_H2'] : [];
  return Object.fromEntries([
    ...groupLengths(regulation, cfg.halfMinutes * 60, cfg.periodSeconds),
    ...groupLengths(extra, cfg.extraTime.halfMinutes * 60, cfg.periodSeconds),
  ]);
}

function groupLengths(
  labels: readonly string[],
  seconds: number,
  overrides: Readonly<Record<string, number>> | undefined,
): (readonly [string, number])[] {
  const supplied = labels.map((label) => overrides?.[label]);
  const uniform = supplied.every((value) => value !== undefined && value === supplied[0]);
  return labels.map((label, i) => [label, uniform ? seconds : (supplied[i] ?? seconds)] as const);
}

/**
 * A stamp as football counts time from kick-off: within the period's nominal length, the seconds since kick-off; past it,
 * the time passed in added time. `endMinute` is the minute the period ends at (45, 90, 105, 120), floored. A period the
 * cfg does not reach has no end (`endMinute` is infinite): it reads its own seconds, as the web does.
 */
export type MatchTime =
  | { readonly kind: 'regular'; readonly seconds: number; readonly endMinute: number }
  | { readonly kind: 'added'; readonly endMinute: number; readonly overSeconds: number };

/** A negative or unreadable elapsed is the period's start; a fraction of a second is not counted (the web's rule). */
const wholeSeconds = (elapsed: number): number =>
  Number.isFinite(elapsed) && elapsed > 0 ? Math.floor(elapsed) : 0;

export function matchTime(at: GameTime, cfg: FootballCfg): MatchTime {
  const elapsed = wholeSeconds(at.elapsed);
  const span = spanOf(at.period, cfg);
  if (span === null)
    return { kind: 'regular', seconds: elapsed, endMinute: Number.POSITIVE_INFINITY };
  const endMinute = Math.floor((span.start + span.length) / 60);
  if (elapsed <= span.length) return { kind: 'regular', seconds: span.start + elapsed, endMinute };
  return { kind: 'added', endMinute, overSeconds: elapsed - span.length };
}

/** A period's start (the lengths of the ones before it) and its length, or null for one the cfg does not reach. */
function spanOf(period: string, cfg: FootballCfg): { start: number; length: number } | null {
  let start = 0;
  for (const [label, length] of Object.entries(periodLengths(cfg))) {
    if (label === period) return { start, length };
    start += length;
  }
  return null;
}

/** The clock face: "67:00", and in added time the time passed, "90+2:30" (ruling 109). */
export function clockText(t: MatchTime): string {
  return t.kind === 'regular'
    ? minutesAndSeconds(t.seconds)
    : `${t.endMinute}+${minutesAndSeconds(t.overSeconds)}`;
}

/**
 * The minute being played, as a scoresheet names it (ruling 109): "41'" at 40:10, "1'" at kick-off. A period's last
 * second is its first added minute ("45+1'" at 45:00); in added time, the added minute under way ("90+3'" at 90+2:30).
 */
export function minuteText(t: MatchTime): string {
  if (t.kind === 'added') return `${t.endMinute}+${Math.floor(t.overSeconds / 60) + 1}'`;
  const minute = Math.floor(t.seconds / 60) + 1;
  return minute > t.endMinute ? `${t.endMinute}+1'` : `${minute}'`;
}

// ---------------------------------------------------------------------------------------------------------------
// Stamping (design §7.3)
// ---------------------------------------------------------------------------------------------------------------

/**
 * Every phase a stamp can name, in the order they are played: the whistle before kick-off, the engine's play phases,
 * then the kicks (H2 and Q2 never meet in one cfg, so one list orders both modes).
 */
export const PHASE_ORDER: readonly string[] = ['pre', ...footballPadRules.playPhases, 'SHOOTOUT'];

// ---------------------------------------------------------------------------------------------------------------
// A substitution's stamp (the controller's ruling 154)
// ---------------------------------------------------------------------------------------------------------------

/**
 * How long after a substitution's stamp another substitution still joins its stoppage, in seconds of match time: 120.
 * Measured from the shared stamp, never from the sub before, so a chain of subs cannot creep (ruling 154).
 */
export const SUB_STOPPAGE_SECONDS = 120;

/** The events that are a substitution, whoever sent them: the pad's own, and the engine's lineup changes. */
const SUB_TYPES: ReadonlySet<string> = new Set([
  'football.sub',
  'core.lineup.substitution',
  'core.lineup.replacement',
]);

/** Whether `type` is a substitution of any kind (a concussion replacement included). */
export const isSubType = (type: string): boolean => SUB_TYPES.has(type);

/**
 * The stoppage a substitution made now may join (ruling 154): the newest stamped event of `events` (the standing ones,
 * in stream order), when it is itself a substitution, either team's, stamped in `phase`. Null otherwise: a goal, a card
 * or a clock event since the last sub, or a sub in another period, ends the stoppage.
 */
export function subStoppageOf(
  events: readonly { readonly type: string; readonly payload: unknown }[],
  phase: string,
): GameTime | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    const stamp = gameTimeOf(event.payload);
    if (stamp === null) continue;
    return isSubType(event.type) && stamp.period === phase ? stamp : null;
  }
  return null;
}

/** Whether a substitution stamped `own` joins `stoppage`: in its period, no more than 120 s past its stamp. */
export function joinsStoppage(stoppage: GameTime | null, own: GameTime | null): boolean {
  return (
    stoppage !== null &&
    own !== null &&
    own.period === stoppage.period &&
    own.elapsed - stoppage.elapsed <= SUB_STOPPAGE_SECONDS
  );
}

/**
 * A substitution's stamp (ruling 154): the stoppage's own stamp when it joins one (`joinsStoppage`), so the engine counts
 * one window for the subs made at it; otherwise its own reading, as any tap is stamped (`stampFor`). None with no reading,
 * or during a break: a sub there opens no window (Law 3).
 */
export function subStampFor(
  captured: GameTime | null,
  phase: string,
  asOf: GameTime | null,
  stoppage: GameTime | null,
): GameTime | null {
  const own = stampFor(captured, phase, asOf);
  return joinsStoppage(stoppage, own) ? stoppage : own;
}

/**
 * The whole seconds from the clock's reading `elapsed` until a substitution no longer joins `stoppage`, or null when it
 * no longer does: what the pad waits before it asks again whether a team may substitute.
 */
export function stoppageClosesIn(stoppage: GameTime | null, elapsed: number): number | null {
  if (stoppage === null) return null;
  const left = stoppage.elapsed + SUB_STOPPAGE_SECONDS + 1 - elapsed;
  return left > 0 ? left : null;
}

/**
 * A tap the ledger does not hold yet, stamped again against the fold it will meet (§7.3, ruling 3): `floor` is the
 * newest stamp standing before it, `phase` the fold's phase there. A stamp in a period the phase has left is dropped
 * rather than move a goal into the next half; a substitution joins the `stoppage` it would join now (`subStampFor`,
 * ruling 154), or takes its own reading: `reading`, the one a sub queued at a stoppage's stamp kept beside it (review M1),
 * else its payload's stamp. Any other stamp in the floor's period below it is raised to it, never lowered. A payload
 * with no stamp, or one naming a period no football cfg has, is left as it is. `stoppage` is required: a caller that
 * forgot it would silently lose the join.
 */
export function restamp(
  type: string,
  payload: unknown,
  floor: GameTime | null,
  phase: string,
  stoppage: GameTime | null,
  reading?: GameTime,
): unknown {
  const at = gameTimeOf(payload);
  if (isSubType(type) && at?.period === phase && PHASE_ORDER.includes(phase)) {
    const stamp = subStampFor(reading ?? at, phase, floor, stoppage);
    return sameStamp(stamp, at) ? payload : withStamp(payload, stamp);
  }
  return restampAt(payload, floor, phase, PHASE_ORDER);
}

/** The record's line for a withdrawn clock tap: the period it was tapped in, and nothing of the tap or its screen. */
export const WITHDRAWN_EVENT = 'scoring.football.clockTapWithdrawn';

const sameStamp = (a: GameTime | null, b: GameTime): boolean =>
  a !== null && a.period === b.period && a.elapsed === b.elapsed;
