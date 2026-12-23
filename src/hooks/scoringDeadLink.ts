import { isLinkDead } from '@/domain/scoring/queue';
import { deadOf } from '@/domain/scoring/scoringMatchState';
import type { ProcessPorts } from '@/hooks/usePorts';
import type { ScoringRunner } from '@/hooks/scoringRunner';
import { forgetScoringLink } from '@/services/scoringLinkStore';

type DeadLinkPorts = Pick<ProcessPorts, 'kv' | 'modeStore' | 'tapQueue' | 'logger'>;

/**
 * A link that dies under the pad with nothing queued (plan S2-1 Task 10; design §4.3): the saved link is forgotten, and
 * the saved match with it when it is this one, so Home has no card for a match that can never be opened again, and
 * the match's empty queue, ledger and boot cache go too (review fix 5). The pad stays on its bad-link card, which it
 * holds in memory. A queue with taps in it keeps the link and the code: the taps are Home's leftover, and the link is
 * how a fresh scan finds them. Only a dead LINK counts, or one moved to another match (this match is gone, and Home
 * must not offer it again): a match that is over or cancelled keeps its link, which a new one would not change.
 * Watches one focused runner; the returned function stops it.
 */
export function watchDeadLink(ports: DeadLinkPorts, runner: ScoringRunner): () => void {
  let done = false;
  const check = (): void => {
    const snapshot = runner.snapshot();
    if (done || snapshot.kind !== 'ready') return;
    const { state } = snapshot;
    const dead = deadOf(state);
    if (!(isLinkDead(dead) || dead === 'moved') || state.sync.queue.pending.length > 0) return;
    done = true;
    forgetDeadMatch(ports, runner.fixtureId).catch(() => {
      ports.logger.warn('scoring.dead-link-forget-refused', {});
    });
  };
  const unsubscribe = runner.subscribe(check);
  check();
  return unsubscribe;
}

async function forgetDeadMatch(ports: DeadLinkPorts, fixtureId: string): Promise<void> {
  await forgetScoringLink(ports.kv, fixtureId);
  const snapshot = ports.modeStore.getSnapshot();
  const saved = snapshot.status === 'ready' ? (snapshot.saved.codes.scoring ?? null) : null;
  if (saved?.scoring?.fixtureId === fixtureId) await ports.modeStore.forget(saved);
  // Nothing opens this match again, so its empty queue, ledger and boot cache go too.
  await ports.tapQueue.remove(fixtureId);
}
