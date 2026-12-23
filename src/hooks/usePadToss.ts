import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PadOutcome } from '@/domain/scoring/padLine';
import type { PadSide } from '@/domain/scoring/padView';
import { START_TAP, type Opening } from '@/hooks/usePadTaps';
import type { Ports } from '@/hooks/usePorts';
import type { ScoringRunner } from '@/hooks/scoringRunner';

/**
 * The toss a pad queues before the start (S2-9 Task 1; tennis's, ruling 233), for the sports that send one: Start match
 * sends the toss and then the start, and Undo of the start takes the toss with it. It names no sport: the sender's two
 * taps are the shape a sport's own taps already have, and what stands on the pad comes in as plain flags.
 */

export type TossTap =
  { readonly kind: 'start' } | { readonly kind: 'toss'; readonly side: PadSide };

/** What this needs of a match's sender (`MatchSender`), and no more. */
export type TossSender = {
  readonly tap: (tap: TossTap) => PadOutcome;
  readonly undo: () => PadOutcome;
};

/**
 * Undo, which takes the toss under the start with it (ruling 233): the Start screen then asks who serves first again. A toss
 * left held would stay, since the engine takes one and the Start screen has no Undo, so the scorer who picked the wrong side
 * could never pick again. The toss's Undo follows once the start's has taken effect (the match shows the Start screen), never
 * in the same breath: a start whose fate is unknown is voided when its answer comes, and the toss waits for that. Whose toss it
 * is, is the match's to judge as it is for every Undo (`undoTarget`): another scorer's toss is not this phone's to void, and
 * an Undo with nothing of ours to take back is refused and changes nothing. Both flags are false while there is no display.
 */
export function useUndoWithToss(
  sender: TossSender,
  stands: { readonly startIsLast: boolean; readonly notStarted: boolean },
  logger: Ports['logger'],
): () => PadOutcome {
  // The flags, never the object: a caller builds that anew on every render, and the callback must not follow it.
  const { startIsLast, notStarted } = stands;
  const [owed, setOwed] = useState(false);
  const undo = useCallback((): PadOutcome => {
    const outcome = sender.undo();
    // Owed only when the start's Undo was taken: a refused one (a race with another scorer's tap) leaves the toss alone.
    if (startIsLast && outcome.ok) setOwed(true);
    return outcome;
  }, [sender, startIsLast]);
  const due = owed && notStarted;
  useEffect(() => {
    if (!due) return;
    setOwed(false);
    if (!sender.undo().ok) logger.warn('scoring.toss-undo-refused');
  }, [due, sender, logger]);
  return undo;
}

/**
 * The Start screen's actions (ruling 233; the controller's rulings 1 and 3). With a serve to pick, Start match waits for the
 * pick and then queues the toss BEFORE `core.start`, both from the one action: a toss queued after the start with
 * nothing scored would count as play (ruling 112) and block a walkover. With a toss already held (another scorer's, or
 * this phone's), there is nothing to ask and Start match sends the start alone. The toss is judged against the match as it
 * is when the tap lands (by the sport's own rules), so a match another scorer started meanwhile refuses it and takes nothing over.
 */
export function useTossStart(
  runner: ScoringRunner | null,
  sender: TossSender,
  pad: { readonly toss: PadSide | null; readonly needsToss: boolean },
  opening: Opening,
  logger: Ports['logger'],
): { readonly pickServer: (side: PadSide) => void; readonly start: () => void } {
  const { toss, needsToss } = pad;
  const pickServer = useCallback(
    (side: PadSide) => void runner?.dispatch({ kind: 'pickServer', side }),
    [runner],
  );
  const start = useCallback(() => {
    if (!needsToss) opening(START_TAP, () => startWith(sender, logger));
    else if (toss !== null) opening(START_TAP, () => startWith(sender, logger, toss));
  }, [opening, sender, logger, toss, needsToss]);
  return useMemo(() => ({ pickServer, start }), [pickServer, start]);
}

/** The toss (when there is a side) and then the start, as two taps of one action: the start's answer is the action's. */
function startWith(sender: TossSender, logger: Ports['logger'], server?: PadSide): PadOutcome {
  // A refused toss (the match moved on, or a toss landed first) is said in the record; the start goes on and is judged alone.
  if (server !== undefined && !sender.tap({ kind: 'toss', side: server }).ok)
    logger.warn('scoring.toss-refused');
  return sender.tap({ kind: 'start' });
}
