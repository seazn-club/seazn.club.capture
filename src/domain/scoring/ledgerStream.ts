import type { EventEnvelope } from '@seazn/engine/core';
import { anchorBase, type AnchorEvent, type ClockBase } from '@/domain/scoring/matchClock';
import type { SportFoldInput } from '@/domain/scoring/scoringSport';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import { voidedIn } from '@/domain/scoring/setBasedFold';
import type { LedgerEntry } from '@/domain/scoring/setBasedLedgerHistory';
import { undoTarget } from '@/domain/scoring/undoTarget';
import type { LedgerEvent } from '@/domain/scoring/wire';

/**
 * The stream the server would hold for a match on the shared clock: its ledger, with this phone's legal queued taps on top
 * (S2-5 design §7; S2-8 design §7). A sport's fold puts the taps on, since only it can judge them; what is here is what
 * every such sport reads of the stream. A generic file: it names no sport.
 */
export type LedgerStream = {
  readonly envelopes: EventEnvelope[];
  readonly entries: LedgerEntry[];
  /** The queued taps the match still takes, by key, in order. */
  readonly legal: string[];
  /**
   * A queued tap's payload as tapped and the clock its stamp is on (ruling 149), by its envelope's id: what the clock's
   * anchor reads.
   */
  readonly tapped: Map<string, { readonly payload: unknown; readonly base: ClockBase }>;
};

/** The server's ledger alone, before any queued tap. */
export function ledgerStreamOf(fixtureId: string, input: SportFoldInput): LedgerStream {
  const own = new Set(input.ownEventIds);
  const envelopes = input.ledger.map((event) => envelopeOf(fixtureId, event));
  const entries: LedgerEntry[] = envelopes.map((envelope) => ({
    envelope,
    own: own.has(envelope.id),
    sending: false,
  }));
  return { envelopes, entries, legal: [], tapped: new Map() };
}

export const nextSeq = (envelopes: readonly EventEnvelope[]) =>
  (envelopes[envelopes.length - 1]?.seq ?? 0) + 1;

/** The events still in the match: no void, and nothing a void takes back. */
export function standing(envelopes: readonly EventEnvelope[]): readonly EventEnvelope[] {
  const voided = voidedIn(envelopes);
  return envelopes.filter((envelope) => envelope.voids === undefined && !voided.has(envelope.id));
}

/** The same of the server's ledger as it is read, before it is made into envelopes. */
export function standingEvents(ledger: readonly LedgerEvent[]): readonly LedgerEvent[] {
  const voided = new Set(ledger.flatMap((event) => (event.voids === null ? [] : [event.voids])));
  return ledger.filter((event) => event.voids === null && !voided.has(event.id));
}

/** The stream's events as the clock reads them, in order. */
export function anchorEventsOf(
  input: SportFoldInput,
  stream: LedgerStream,
): readonly AnchorEvent[] {
  const voided = voidedIn(stream.envelopes);
  return stream.entries.map((entry, i) => anchorEventOf(input, entry, i, voided, stream.tapped));
}

/**
 * One event as the anchor reads it: the ledger's at its `recorded_at`, on the clock `anchorBase` names; a queued tap's on
 * its own stamp's clock, with its payload as tapped (`tapped`).
 */
function anchorEventOf(
  input: SportFoldInput,
  entry: LedgerEntry,
  index: number,
  voided: ReadonlySet<string>,
  tapped: LedgerStream['tapped'],
): AnchorEvent {
  const { envelope } = entry;
  const event = entry.sending ? undefined : input.ledger[index];
  const queued = tapped.get(envelope.id);
  return {
    type: envelope.type,
    payload: queued?.payload ?? envelope.payload,
    atMs: Date.parse(envelope.recordedAt),
    base: event === undefined ? (queued?.base ?? 'device') : anchorBase(event, input.ownEventIds),
    standing: !voided.has(envelope.id),
  };
}

/** Whether this phone's Undo has something to take back: its latest standing event, the legal queued taps included. */
export function undoableOf(input: SportFoldInput, stream: LedgerStream): boolean {
  const legalTaps = input.queued.filter((tap) => stream.legal.includes(tap.key));
  return undoTarget(input.ledger, legalTaps, input.ownEventIds, () => true).kind !== 'blocked';
}

/** Anything stands after the start. */
export function kickedOffOf(envelopes: readonly EventEnvelope[]): boolean {
  const live = standing(envelopes);
  const started = live.findIndex((envelope) => envelope.type === 'core.start');
  return started >= 0 && started < live.length - 1;
}
