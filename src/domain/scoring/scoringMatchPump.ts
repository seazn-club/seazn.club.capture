import { refusalLine } from '@/domain/scoring/padLine';
import type { QueuedEvent } from '@/domain/scoring/queue';
import { isWithdrawal, type SendWithdrawal, type SportTypes } from '@/domain/scoring/scoringSport';
import {
  type SyncState,
  markSending,
  nextSend,
  retryRules,
  revalidate,
} from '@/domain/scoring/sync';
import { withSync } from '@/domain/scoring/scoringMatchAnswers';
import { copiesOf } from '@/domain/scoring/scoringMatchAsk';
import { asking, bootstrapDueAt } from '@/domain/scoring/scoringMatchReads';
import { resave } from '@/domain/scoring/scoringMatchSaves';
import {
  deadOf,
  foldOfState,
  isOutdated,
  part,
  type MatchState,
  type Part,
  type Planned,
} from '@/domain/scoring/scoringMatchState';

/**
 * The pump (plan S2-1 Task 9): what can be done now, in order, once a handler has run: a failed save tried again, the
 * rules and the bootstrap read again, the queue judged on the ledger, the next tap sent. Foreground only.
 */

type Stage = <S extends SportTypes>(state: MatchState<S>, now: number) => Part<S>;

/** Runs each stage on the state the one before left, in order, collecting what they ask for. */
function chain<S extends SportTypes>(
  state: MatchState<S>,
  stages: readonly Stage[],
  now: number,
): Part<S> {
  return stages.reduce<Part<S>>((acc, stage) => {
    const next = stage(acc.state, now);
    return part(next.state, [...acc.effects, ...next.effects]);
  }, part(state));
}

/** Foreground only: in the background nothing is judged or sent, and the return calls this again. */
export function pump<S extends SportTypes>(state: MatchState<S>, now: number): Part<S> {
  if (!state.foreground) return part(state);
  return chain(state, [resaving, rulesRetry, rereading, revalidating, sending], now);
}

/** A failed save is tried again once it is due. */
function resaving<S extends SportTypes>(state: MatchState<S>, now: number): Part<S> {
  const owed = state.saveOwed;
  if (owed === null || owed.retryAt === null || now < owed.retryAt) return part(state);
  return part({ ...state, saveOwed: { ...owed, retryAt: null } }, [resave(state.sync.queue)]);
}

/** The bootstrap is read again once it is due (`bootstrapDueAt`): a card's poll, or a read a ping owed. */
function rereading<S extends SportTypes>(state: MatchState<S>, now: number): Part<S> {
  const due = bootstrapDueAt(state);
  return due === null || now < due ? part(state) : asking(state, now);
}

/**
 * A rules read that failed is asked for again once due (`retryRules`), even with nothing queued. Not for a dead queue:
 * nothing is sent on those rules, so there is nothing to read them for.
 */
function rulesRetry<S extends SportTypes>(state: MatchState<S>, now: number): Part<S> {
  if (deadOf(state) !== null) return part(state);
  return withSync(state, retryRules(state.sync, now));
}

type Judge = (queued: readonly QueuedEvent[]) => readonly string[];

/** What can judge the queue: the fold, or (the background sender) nothing, which keeps every tap for the server to judge. */
export function judgeOf<S extends SportTypes>(state: MatchState<S>): Judge | null {
  if (state.judge === 'trust') return (queued) => queued.map((tap) => tap.key);
  const { pending } = state.sync.queue;
  const fold = foldOfState(state, undoneAway(pending));
  if (fold === null || fold.kind !== 'folded') return null;
  return () => [...fold.legalQueued, ...undoPairs(pending)];
}

/** The queue as the fold judges it: a tap an Undo is waiting on, and that Undo, are both left out (they cancel). */
function undoneAway(pending: readonly QueuedEvent[]): readonly QueuedEvent[] {
  const pairs = new Set(undoPairs(pending));
  return pending.filter((tap) => !pairs.has(tap.key));
}

/** The keys of the Undos that wait and of the taps they wait on: kept whole, never judged apart. */
const undoPairs = (pending: readonly QueuedEvent[]): readonly string[] =>
  pending.flatMap((tap) => (tap.voidsKey === undefined ? [] : [tap.key, tap.voidsKey]));

/**
 * The queue judged on the ledger and rules as they stand, when sync asks (hold `revalidate`). A match that cannot be
 * folded is never judged: an empty `legalQueued` would drop the whole queue. The hold then stands, and the pad says why.
 * A dead queue is never judged either: its taps are leftovers, kept whole, and a rules answer after the close would
 * drop the ones the ledger has made illegal.
 */
function revalidating<S extends SportTypes>(state: MatchState<S>): Part<S> {
  if (state.sync.hold !== 'revalidate' || deadOf(state) !== null) return part(state);
  const judge = judgeOf(state);
  if (judge === null) return part(state);
  return withSync(state, revalidate(state.sync, judge));
}

/**
 * The next send, if one is due. The payload is decided BEFORE the attempt is marked (`payloadNow`), and written into the
 * queued head in the same step that marks the attempt, so the fold and sync see what the server is sent. A head the
 * sport withdraws instead is never sent (`withdrawing`). The save before the send is the step's own.
 */
function sending<S extends SportTypes>(state: MatchState<S>, now: number): Part<S> {
  const { sync } = state;
  if (state.saving > 0 || deadOf(state) !== null || isOutdated(state)) return part(state);
  const body = nextSend(sync, now);
  const head = sync.queue.pending[0];
  if (body === null || head === undefined) return part(state);
  const payload = payloadNow(state, head);
  if (isWithdrawal(payload)) return withdrawing(state, head, payload);
  const marked = markSending(withHeadPayload(sync, head, payload), now).state;
  const sentTap = marked.queue.pending[0];
  const next: MatchState<S> = {
    ...state,
    sync: marked,
    sent: { key: head.key, expectedSeq: body.expected_seq },
  };
  const note = state.sport.sendNote?.(head, payload) ?? null;
  const send: Planned = { kind: 'send', body: { ...body, payload }, sent: sentTap };
  return part(next, note === null ? [send] : [{ kind: 'noted', line: note }, send]);
}

/**
 * The payload the sport sends the head with now (`payloadForSend`: badminton's first rally drops its `serving` if a rally
 * already stands). The sport is told whether the ledger holds the tap's copy (`copiesOf`, the reconnect question's own
 * test; only a tap sent before has one), since only then does the server hold the payload as first sent.
 */
function payloadNow<S extends SportTypes>(state: MatchState<S>, head: QueuedEvent): unknown {
  const { ledger } = state.sync;
  const copied = copiesOf(state, ledger).has(head.key);
  return state.sport.payloadForSend(head, ledger, copied, {
    bootstrap: state.bootstrap,
    ownEventIds: state.sync.queue.ownEventIds,
  });
}

/** Sync with the head carrying the payload it is sent with. */
function withHeadPayload(sync: SyncState, head: QueuedEvent, payload: unknown): SyncState {
  if (payload === head.payload) return sync;
  const pending = [{ ...head, payload }, ...sync.queue.pending.slice(1)];
  return { ...sync, queue: { ...sync.queue, pending } };
}

/**
 * A head the sport withdrew (`SendWithdrawal`): it leaves the queue unsent, the step saves the queue without it (an Undo
 * that waits on it goes with it, `withoutOrphanVoids`), the record says the sport's line, the pad says the sport's words
 * if it gave any (else its line stays as it was), and the next tap goes once that save has landed.
 */
function withdrawing<S extends SportTypes>(
  state: MatchState<S>,
  head: QueuedEvent,
  { line: recorded, said }: SendWithdrawal,
): Part<S> {
  const pending = state.sync.queue.pending.filter((tap) => tap.key !== head.key);
  const sync: SyncState = { ...state.sync, queue: { ...state.sync.queue, pending } };
  const line = said === null ? state.line : refusalLine(said);
  return part({ ...state, sync, line }, [{ kind: 'withdrawn', line: recorded }]);
}
