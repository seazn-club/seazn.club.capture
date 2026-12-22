import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ClockTap, StampNow } from '@/domain/scoring/matchClock';
import { NO_RESYNC, type ResyncMemory } from '@/domain/scoring/matchClockResync';
import type { PadOutcome } from '@/domain/scoring/padLine';
import type { MatchState } from '@/domain/scoring/scoringMatchState';
import type { RunnerSnapshot, ScoringRunner } from '@/hooks/scoringRunner';
import type { Ports } from '@/hooks/usePorts';

const LOADING: RunnerSnapshot = { kind: 'loading' };
const noSubscribe = (): (() => void) => () => undefined;
const loading = (): RunnerSnapshot => LOADING;

/** The shared watch, its clock's facts already given: a sport's own, and the same function on every render. */
export type ResyncWatch = (
  memory: ResyncMemory,
  state: MatchState,
  now: StampNow,
) => { readonly memory: ResyncMemory; readonly taps: readonly ClockTap[] };

/** One sport's side of the resync: its watch, the record's line for its clock, and the match it taps into. */
export type ResyncedClock = {
  readonly watch: ResyncWatch;
  /** The record's line for a clock tap. */
  readonly event: string;
  readonly tap: (made: ClockTap) => PadOutcome;
  /** The engine's phase now, for the line. */
  readonly phase: string;
};

/**
 * The resync after a Start accepted late (S2-5 ruling 2), for any sport's clock: its watch (`resyncStep`) over every state
 * the runner publishes, at the time then, on the clock each Start was stamped on. Each Start is decided once (its memory is
 * this mount's); a resync is tapped like any clock tap and said in the record, a refused one too, since its Start is
 * decided and never asks again. A runner that dies first makes none (ruling 10).
 */
export function useMatchClockResync(
  ports: Ports,
  runner: ScoringRunner | null,
  { watch, event, tap, phase }: ResyncedClock,
): void {
  const snapshot = useSyncExternalStore(
    runner?.subscribe ?? noSubscribe,
    runner?.snapshot ?? loading,
  );
  const memory = useRef(NO_RESYNC);
  const { steadyClock, serverClock, logger } = ports;
  useEffect(() => {
    if (snapshot.kind !== 'ready') return;
    // Now on both clocks a Start's own tap may be stamped on (`tapStampNow`, ruling 149): each is read on its own.
    // A server stamp's wait waits for a fresh offset (ruling 151), never a stale one or 0.
    const now = { deviceMs: steadyClock.nowMs(), offsetMs: serverClock.freshOffsetMs() };
    const stepped = watch(memory.current, snapshot.state, now);
    memory.current = stepped.memory;
    for (const made of stepped.taps) {
      const action = tap(made).ok ? 'resync' : 'resyncRefused';
      logger.info(event, { action, phase });
    }
    // A new phase runs the watch again over the same state: each Start is decided once, so it asks for nothing again.
  }, [snapshot, steadyClock, serverClock, logger, watch, event, tap, phase]);
}
