import { gameTimeOf, type GameTime } from '@seazn/engine/core';
import { isRecord } from '@/domain/credentials/wire';
import type { QueuedEvent } from '@/domain/scoring/queue';
import type { LedgerEvent } from '@/domain/scoring/wire';

/**
 * The match clock every timed sport shares, pure (S2-8 design §7; the rules are S2-5 design §7's, ruling 107, and every
 * § below without a document is that one's). The clock every screen shares is read from the ledger's own clock events
 * (§7.2): the latest one in the period is the anchor, and the reading runs on from it in the server's time. Stamps a tap
 * carries never go backwards (§7.3). It names no sport: the event types come in as `MatchClockFacts` and the order of the
 * phases as a list. The offset to the server's time and the timer are the screen's hook's (`useMatchClock`), never the
 * fold's.
 */

/**
 * Whose clock an anchor's time is written in: the server's (its `recorded_at`, and this phone's own taps stamped on it,
 * ruling 149), or this phone's own clock (a tap made before any offset was known, or written before ruling 149).
 */
export type ClockBase = 'server' | 'device';

/** The clock a stamp of this phone's is on (`QueuedEvent.stampedOn`, ruling 149): no mark is the phone's own. */
export const stampBase = (stamped: { readonly stampedOn?: 'server' }): ClockBase =>
  stamped.stampedOn === 'server' ? 'server' : 'device';

/**
 * Now, on both clocks a stamp can be on: the phone's steady clock, and the server clock's offset from it, null while it
 * has no fresh one (`freshOffsetMs`, ruling 151). A reader compares a stamp only with now on the stamp's own clock
 * (`nowOn`).
 */
export type StampNow = { readonly deviceMs: number; readonly offsetMs: number | null };

/**
 * `now` on `base`'s clock, or null: the server's clock is not known while there is no fresh offset (ruling 151), and a
 * server stamp is then not compared with anything, never with 0 or a stale offset.
 */
export const nowOn = (base: ClockBase, now: StampNow): number | null => {
  if (base === 'device') return now.deviceMs;
  return now.offsetMs === null ? null : now.deviceMs + now.offsetMs;
};

/** The clock as a clock event left it: the match time it set, whether it runs, and when it was set, on which clock. */
export type ClockAnchor = {
  readonly period: string;
  readonly elapsed: number;
  readonly running: boolean;
  readonly atMs: number;
  readonly base: ClockBase;
};

/** One event as the anchor reads it, in stream order; a voided one is not `standing`. */
export type AnchorEvent = {
  readonly type: string;
  readonly payload: unknown;
  readonly atMs: number;
  readonly base: ClockBase;
  readonly standing: boolean;
};

/** What differs between two sports' clocks, as facts: the type of its clock event, and of its period marker. */
export type MatchClockFacts = { readonly clockType: string; readonly periodType: string };

/** A clock tap as any pad makes it: whether the clock runs after it, and the whole seconds into the period it sets. */
export type ClockTap = {
  readonly kind: 'clock';
  readonly running: boolean;
  readonly elapsed: number;
};

/**
 * The anchor of `phase`'s clock: the latest standing clock event (`facts.clockType`) stamped in it, after the last
 * standing period marker (`facts.periodType`: a marker stops the clock, §7.6, so a new period starts from its own Start).
 * A clock event with no stamp re-anchors the one before it, projected to its own arrival, with its own flag (ruling X-8;
 * with none before it, it says nothing). Null: no clock event in this period yet, so the clock reads 0, stopped, and
 * stamps nothing.
 *
 * The projection reads both times on one clock: an unstamped clock event on another clock than the anchor before it (a
 * console's after this phone's stand-in, or the reverse) is off by the offset. The pad stamps every clock tap, so only a
 * send-time drop (`restampAt`) or a console that did not know its time can leave one unstamped.
 */
export function anchorOf(
  events: readonly AnchorEvent[],
  phase: string,
  facts: MatchClockFacts,
): ClockAnchor | null {
  let anchor: ClockAnchor | null = null;
  for (const event of events) {
    if (!event.standing) continue;
    if (event.type === facts.periodType) anchor = null;
    else if (event.type === facts.clockType) anchor = clockAnchor(event, anchor, phase);
  }
  return anchor;
}

function clockAnchor(
  event: AnchorEvent,
  before: ClockAnchor | null,
  phase: string,
): ClockAnchor | null {
  const running = runningOf(event.payload);
  if (running === null) return before;
  const stamp = gameTimeOf(event.payload);
  const { atMs, base } = event;
  if (stamp !== null) {
    return stamp.period === phase
      ? { period: phase, elapsed: stamp.elapsed, running, atMs, base }
      : before;
  }
  if (before === null) return null;
  return { period: before.period, elapsed: projected(before, atMs), running, atMs, base };
}

const runningOf = (payload: unknown): boolean | null =>
  isRecord(payload) && typeof payload.running === 'boolean' ? payload.running : null;

/**
 * Whether `phase`'s first Start stands: a standing running clock event in it, after the last standing period marker
 * (the controller's fix-round ruling e). Correct waits for it, so a break keeps its word and an unstarted period
 * has no 0:00 to move. A Pause after it keeps it; a Pause alone, a voided Start or one stamped in another period is none.
 */
export function periodStarted(
  events: readonly AnchorEvent[],
  phase: string,
  facts: MatchClockFacts,
): boolean {
  let anchor: ClockAnchor | null = null;
  let started = false;
  for (const event of events) {
    if (!event.standing) continue;
    if (event.type === facts.periodType) [anchor, started] = [null, false];
    else if (event.type === facts.clockType) {
      anchor = clockAnchor(event, anchor, phase);
      started = started || anchor?.running === true;
    }
  }
  return started;
}

/** An anchor's reading at `atMs` on its own clock, whole seconds: frozen when stopped. */
const projected = (anchor: ClockAnchor, atMs: number): number =>
  anchor.running
    ? anchor.elapsed + Math.max(0, Math.floor((atMs - anchor.atMs) / 1000))
    : anchor.elapsed;

/**
 * The clock an event's time is written in. A stand-in for this phone's accepted tap (an own event with no device link:
 * `sync.ts` keeps it at its tap's time) is on the clock its tap was stamped on (`stampBase`, ruling 149); every event the
 * server sent back is the server's, its own copy of this phone's taps included. A queued tap is its own stamp's.
 */
export function anchorBase(event: LedgerEvent, ownEventIds: readonly string[]): ClockBase {
  return event.deviceLinkId === null && ownEventIds.includes(event.id)
    ? stampBase(event)
    : 'server';
}

/**
 * The clock's reading, in whole seconds of `anchor.period`: 0 with no anchor; frozen while stopped; running on from the
 * anchor in the server's time (`deviceMs + offsetMs`), never back from it. An anchor on the phone's own clock is moved to
 * the server's by the same offset, so it reads the phone's own elapsed time.
 */
export function reading(
  anchor: ClockAnchor | null,
  now: { readonly deviceMs: number; readonly offsetMs: number },
): number {
  if (anchor === null) return 0;
  if (!anchor.running) return anchor.elapsed;
  const serverNow = now.deviceMs + now.offsetMs;
  const anchorServerMs = anchor.base === 'server' ? anchor.atMs : anchor.atMs + now.offsetMs;
  return anchor.elapsed + Math.max(0, Math.floor((serverNow - anchorServerMs) / 1000));
}

// ---------------------------------------------------------------------------------------------------------------
// The resync after a late Start (S2-5 design §7.2; the controller's ruling, 2026-11-08)
// ---------------------------------------------------------------------------------------------------------------

/** How long after its tap a Start may be accepted before every other screen would read it short: 3 s. */
const RESYNC_AFTER_MS = 3000;

/**
 * This phone's own clock tap, as the resync rule reads it: when it was made and what it said. Every time given with it
 * (`acceptedAtMs`, `leftQueueAtMs`) is on the clock its tap was stamped on (`stampBase`, `nowOn`; ruling 149).
 */
export type OwnClockTap = {
  readonly createdAtMs: number;
  readonly running: boolean;
  readonly period: string;
  /** The match time it was stamped at (its own `at.elapsed`). */
  readonly elapsed: number;
};

/**
 * Whether this phone's own clock tap, accepted at `acceptedAtMs` (on the tap's own clock), wants a resync tap after it: a
 * Start accepted 3 s or more after it was tapped, while no later clock event stands. A Start's stamp is the reading at
 * the tap, and the server records it at its arrival, so every other screen would read the clock short by the wait; a
 * running clock event made now (`resyncTap`) re-anchors them, and the Start's own payload is never changed. A Pause is
 * true whenever it arrives. `laterClockEventStands` is the caller's: any standing or queued clock event or
 * period marker after the Start (a marker stops the clock, §7.6), whose own anchor already moved every screen.
 */
export function needsResync(
  start: OwnClockTap,
  acceptedAtMs: number,
  laterClockEventStands: boolean,
): boolean {
  return (
    start.running && acceptedAtMs - start.createdAtMs >= RESYNC_AFTER_MS && !laterClockEventStands
  );
}

/**
 * The resync tap: the clock running at the Start's own stamp plus the whole seconds it waited, from its tap to the moment
 * it left the queue (`leftQueueAtMs`, on the tap's own clock: accepted, or its copy read back). It is built from the Start's
 * own tap, never from the display's anchor: once the server's copy is read, that anchor is the copy's, recorded at its
 * arrival, and reads short by the wait (the controller's ruling 2, Batch C). A normal clock tap, made through
 * the sport's own event builder (stamped in the fold's phase there), so every screen re-anchors on it.
 */
export function resyncTap(start: OwnClockTap, leftQueueAtMs: number): ClockTap {
  const waited = Math.max(0, Math.floor((leftQueueAtMs - start.createdAtMs) / 1000));
  return { kind: 'clock', running: true, elapsed: start.elapsed + waited };
}

/**
 * Which of `events` are clock corrections, by index (the controller's fix-round ruling I1, 2026-11-08, superseding ruling
 * 9): a clock event that keeps the clock as the one before it left it, in the same period, with no period
 * marker between. A running one after a running one is a Correct while the clock runs, the resync after a late Start, or
 * a second Start on another screen; whoever sent it, it moves the time and nothing else. A stopped one after a stopped
 * one is a Correct while paused. The first clock event of a period, a Pause after a Start and a Start after a Pause are
 * none. Times play no part, so the server's copies say the same as this phone's stand-ins, and a cold start the same as
 * the session. A standing event is judged against the standing events before it; one a void took back, against the
 * events as they were made (a voided Start included), so a correction undone with its Start is still one.
 */
export function correctionsIn(
  events: readonly AnchorEvent[],
  facts: MatchClockFacts,
): ReadonlySet<number> {
  const amongStanding = correctionWalk(events, facts, (event) => event.standing);
  const asMade = correctionWalk(events, facts, () => true);
  const found = new Set<number>();
  events.forEach((event, at) => {
    if ((event.standing ? amongStanding : asMade).has(at)) found.add(at);
  });
  return found;
}

function correctionWalk(
  events: readonly AnchorEvent[],
  facts: MatchClockFacts,
  counts: (event: AnchorEvent) => boolean,
): ReadonlySet<number> {
  const found = new Set<number>();
  let anchor: ClockAnchor | null = null;
  events.forEach((event, at) => {
    if (!counts(event)) return;
    if (event.type === facts.periodType) anchor = null;
    if (event.type !== facts.clockType) return;
    if (isCorrection(event, anchor)) found.add(at);
    const stamp = gameTimeOf(event.payload);
    anchor = clockAnchor(event, anchor, stamp?.period ?? anchor?.period ?? '');
  });
  return found;
}

function isCorrection(event: AnchorEvent, before: ClockAnchor | null): boolean {
  if (before === null || runningOf(event.payload) !== before.running) return false;
  const stamp = gameTimeOf(event.payload);
  return stamp === null || stamp.period === before.period;
}

/** `M:SS`, minutes unbounded ("125:30"). */
export const minutesAndSeconds = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// ---------------------------------------------------------------------------------------------------------------
// Stamping (S2-5 design §7.3)
// ---------------------------------------------------------------------------------------------------------------

/** The newest stamp of `events` (the standing ones, in stream order): the server's monotonic guard makes the last the highest. */
export function newestStamp(
  events: readonly { readonly type: string; readonly payload: unknown }[],
): GameTime | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const stamp = gameTimeOf(events[i]?.payload);
    if (stamp !== null) return stamp;
  }
  return null;
}

/**
 * A tap's stamp: the reading captured when its button was pressed, in the fold's phase, raised to the fold's `asOf` only
 * when that is in the same period. None when the clock knew no time, or the reading was of another period than the
 * fold's (the fold decides the period, §7.3: absent beats wrong).
 */
export function stampFor(
  captured: GameTime | null,
  phase: string,
  asOf: GameTime | null,
): GameTime | null {
  if (captured === null || captured.period !== phase) return null;
  const floor = asOf !== null && asOf.period === phase ? asOf.elapsed : 0;
  return { period: phase, elapsed: Math.max(captured.elapsed, floor) };
}

/**
 * A payload the ledger does not hold yet, its stamp judged again against the fold it will meet (§7.3, ruling 3): `floor`
 * is the newest stamp standing before it, `phase` the fold's phase there, `order` every phase a stamp can name in the
 * order they are played. A stamp in a period the phase has left is dropped rather than move its event into the next
 * period; one in the floor's period below it is raised to it, never lowered. A payload with no stamp, or one naming a
 * period not in `order`, is left as it is.
 */
export function restampAt(
  payload: unknown,
  floor: GameTime | null,
  phase: string,
  order: readonly string[],
): unknown {
  const at = gameTimeOf(payload);
  if (at === null || order.indexOf(at.period) < 0) return payload;
  if (order.indexOf(at.period) < order.indexOf(phase)) return withStamp(payload, null);
  if (at.period !== phase || floor === null) return payload;
  return floor.period === phase && at.elapsed < floor.elapsed ? withStamp(payload, floor) : payload;
}

/**
 * Whether this phone's queued clock tap was overtaken (the controller's ruling, final review, 2026-11-08): another
 * screen's clock event or period marker, recorded after the tap was made, stands in the tap's own period. The newest
 * decision on the ground wins and that screen's clock is already true, so the tap is withdrawn at its send (never sent,
 * and no resync) and the fold draws the match without it. "After the tap was made" is read in the server's own order,
 * never on the phone's clock, which may be minutes out: a seq above the ledger tip the tap was made over (its `base`).
 * "Another screen's" is any event that is not this phone's: not in `ownEventIds` (its stand-ins carry no link), and not of
 * this phone's link `linkId`. An event with no link that is not a stand-in is the organiser's console (the web writes
 * `device_link_id` null for it), so it is another screen's. A tap with no `base` (a queue file from before it) or no
 * stamp is never overtaken.
 */
export function overtaken(
  tap: Pick<QueuedEvent, 'type' | 'payload' | 'base'>,
  ledger: readonly LedgerEvent[],
  linkId: string,
  ownEventIds: readonly string[],
  facts: MatchClockFacts,
): boolean {
  const { base } = tap;
  const period = gameTimeOf(tap.payload)?.period;
  if (tap.type !== facts.clockType || base === undefined || period === undefined) return false;
  const voided = new Set(ledger.flatMap((event) => (event.voids === null ? [] : [event.voids])));
  const own = new Set(ownEventIds);
  return ledger.some(
    (event) =>
      event.seq > base &&
      (event.type === facts.clockType || event.type === facts.periodType) &&
      event.deviceLinkId !== linkId &&
      !own.has(event.id) &&
      !voided.has(event.id) &&
      gameTimeOf(event.payload)?.period === period,
  );
}

/** The payload with `at` set to `stamp`, or with no `at` at all (the engine's schemas are strict: absent, never null). */
export function withStamp(payload: unknown, stamp: GameTime | null): unknown {
  if (!isRecord(payload)) return payload;
  const { at: _replaced, ...rest } = payload;
  return stamp === null ? rest : { ...rest, at: stamp };
}
