import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** How long Undo waits after one Undo (owner, 2026-12-08). */
export const UNDO_COOLDOWN_SECONDS = 3;

export type UndoCooldown = {
  /** The seconds left of the wait, 3, 2, 1; 0 when Undo is not waiting. */
  readonly seconds: number;
  /**
   * Makes `undo` unless a wait is running, then starts one if it was made: `undo` answers false for one that was
   * refused, or counted once with the tap before it, which takes nothing back and so waits for nothing.
   */
  readonly run: (undo: () => boolean) => void;
};

/**
 * One pad's wait after an Undo, so a second tap cannot take a second thing back at once (owner, 2026-12-08). A pad holds
 * one and hands it to every Undo it draws (cricket's key and its over-end sheet), so they wait together. It is the
 * mounted pad's own: another match starts with none (`ScoringMatchScreen` keys the pad by the match).
 */
export function useUndoCooldown(): UndoCooldown {
  const [seconds, setSeconds] = useState(0);
  // The guard is a ref: a second press in the same render tick reads it before `seconds` has been drawn.
  const waiting = useRef(false);
  const run = useCallback((undo: () => boolean) => {
    if (waiting.current || !undo()) return;
    waiting.current = true;
    setSeconds(UNDO_COOLDOWN_SECONDS);
  }, []);
  // One interval for the whole wait, so the seconds do not drift with each render; gone with the pad.
  const counting = seconds > 0;
  useEffect(() => {
    if (!counting) {
      waiting.current = false;
      return undefined;
    }
    const timer = setInterval(() => setSeconds((left) => left - 1), 1000);
    return () => clearInterval(timer);
  }, [counting]);
  return useMemo(() => ({ seconds, run }), [seconds, run]);
}
