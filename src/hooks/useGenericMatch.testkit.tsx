import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { PadSide } from '@/domain/scoring/padView';
import { useGenericMatch, type GenericPadModel } from '@/hooks/useGenericMatch';
import { useUndoCooldown } from '@/hooks/useUndoCooldown';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { AWAY_ENTRANT, HOME_ENTRANT, teamsSeed } from '@/services/fakeGenericPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import type { ScoringPort } from '@/services/scoringPort';
import { saveScoringLink } from '@/services/scoringLinkStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import {
  createFakePorts,
  readRecord,
  restartedQueue,
  timerClock,
  type FakePorts,
} from '../../test/fakePorts';
import { createMemoryQueueFiles } from '../../test/memoryQueueFiles';
import { wrapperFor } from '../../test/renderWithPorts';

// What generic's hook tests share (S2-10 plan Task 8): one phone at the table over the real runner, hub, queue store, reducer
// and fold, and a fake server that judges every append with the engine alone. It computes no expectation.

export const HOST = 'stg.seaznsports.com';
export const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
export const T0 = Date.parse('2026-12-23T10:00:00.000Z');

export const START: FakeSeedEvent = { type: 'core.start', payload: {} };

const entrant = (side: PadSide) => (side === 'first' ? HOME_ENTRANT : AWAY_ENTRANT);

/** A point event as the wire has it: home is the first side. */
export const scored = (side: PadSide, points: number): FakeSeedEvent => ({
  type: 'generic.score',
  payload: { by: entrant(side), points },
});

export const ENDED: FakeSeedEvent = { type: 'generic.result', payload: {} };

/** An Undo of the event at `seq` in the server's ledger. */
export const voided = (seq: number): FakeSeedEvent => ({
  type: 'core.void',
  payload: { event_id: `fake-event-${seq}` },
});

/** In play at this score, by another link: seq 1 to 3. */
export const playedTo = (home: number, away: number, cfg?: unknown) =>
  teamsSeed({
    ...(cfg === undefined ? {} : { cfg }),
    events: [START, scored('first', home), scored('second', away)],
  });

/** 24–21. */
export const LIVE = playedTo(24, 21);

export async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 400; i += 1) await Promise.resolve();
  });
}

/** Time passes: by default, past the bounce window (250 ms) of whatever was just tapped. */
export const wait = (ms = 300) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

export async function mount(fakes: FakePorts, seed: FakeMatchSeed) {
  // Undo's 3 s wait is the screen's, over the match's Undo: held here as `PadContent` holds it.
  const view = renderHook(
    () => ({ match: useGenericMatch(seed.fixtureId), cooldown: useUndoCooldown() }),
    { wrapper: wrapperFor(fakes) },
  );
  await flush();
  await wait(1_000);
  return view;
}

/** The processes that still run: a killed one's calls never come back, and it writes nothing more to the phone's disk. */
const alive = new WeakSet<FakePorts>();

/** One run of the app on this disk and this server: its calls reach the server only while it lives. */
function processOn(fakes: FakePorts): FakePorts {
  const { scoring } = fakes;
  const live = <T,>(call: () => Promise<T>): Promise<T> =>
    alive.has(run) ? call() : new Promise<T>(() => undefined);
  const ports = {
    ...fakes.ports,
    tapQueue: restartedQueue(fakes),
    scoring: {
      bootstrap: (...asked) => live(() => scoring.bootstrap(...asked)),
      events: (...asked) => live(() => scoring.events(...asked)),
      append: (...asked) => live(() => scoring.append(...asked)),
      rules: (...asked) => live(() => scoring.rules(...asked)),
      realtimeToken: (...asked) => live(() => scoring.realtimeToken(...asked)),
    } satisfies ScoringPort,
  };
  const run: FakePorts = { ...fakes, ports };
  alive.add(run);
  return run;
}

export async function opened(seed: FakeMatchSeed = LIVE) {
  const fakes = processOn(createFakePorts({ clock: timerClock, scoringSeed: seed }));
  vi.spyOn(fakes.ports.logger, 'warn');
  await saveScoringLink(fakes.kv, seed.fixtureId, LINK, HOST, 'generic');
  return { fakes, view: await mount(fakes, seed) };
}

export type Match = Awaited<ReturnType<typeof mount>>;

/** The app killed: what its queue file held then is the disk of the process that starts next, which this answers. */
export async function killed(fakes: FakePorts, view: Match): Promise<FakePorts> {
  const queueFiles = createMemoryQueueFiles();
  for (const [name, text] of fakes.queueFiles.files) queueFiles.files.set(name, text);
  alive.delete(fakes);
  view.unmount();
  await flush();
  return processOn({ ...fakes, queueFiles });
}

export function pad(view: Match): GenericPadModel {
  const { match } = view.result.current;
  if (match.kind !== 'pad') throw new Error(`expected the pad, got ${match.kind}`);
  return match;
}

export const press = (view: Match, make: (actions: GenericPadModel['actions']) => void) =>
  act(() => make(pad(view).actions));

/** Each side's points on the score pad. */
export function scoreOf(view: Match): number[] {
  const { board } = pad(view);
  if (board.mode !== 'score') throw new Error('expected the score pad');
  return board.columns.map((column) => Number(column.score));
}

/** The step open, or null: its title's key, or `final` for the typed score. */
export function stepOf(view: Match): string | null {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'step') return null;
  return sheet.sheet.kind === 'final' ? 'final' : sheet.sheet.title.key;
}

/** A square or a key, past the bounce window of the touch before it. */
export async function add(view: Match, side: PadSide, points = 1) {
  await wait();
  press(view, (actions) => (points === 1 ? actions.tapHalf(side) : actions.key(side, points)));
  await flush();
}

/** One touch on the step open, once its bounce window is over. */
export async function choose(view: Match, id: string) {
  await wait();
  press(view, (actions) => actions.choose(id));
  await flush();
}

/** More, then each choice. */
export async function more(view: Match, ...choices: readonly string[]) {
  await wait();
  press(view, (actions) => actions.tool('more'));
  for (const id of choices) await choose(view, id);
}

/** End match, its hold over and nothing moved under it. */
export async function end(view: Match) {
  await wait();
  press(view, (actions) => actions.tool('end'));
  await flush();
}

export async function undo(view: Match) {
  await wait();
  act(() => void pad(view).actions.undo());
  await flush();
}

export async function sendMine(view: Match) {
  await wait();
  press(view, (actions) => actions.sendTaps());
  await wait(16_000);
}

type Written = { readonly type: string; readonly payload: unknown };

/** The ledger as the server holds it, past the seed's own events: type and payload, in order. */
export async function sent(fakes: FakePorts, seed: FakeMatchSeed = LIVE): Promise<Written[]> {
  const events = await fakes.scoring.events(LINK, seed.fixtureId, 0);
  if (!Array.isArray(events)) throw new Error('the fake server is offline');
  return events.slice(seed.events.length).map(({ type, payload }) => ({ type, payload }));
}

/** The taps this phone holds unsent, as its queue file has them. */
export function queued(fakes: FakePorts, seed: FakeMatchSeed = LIVE): Written[] {
  const text = fakes.queueFiles.files.get(`${seed.fixtureId}.json`);
  if (text === undefined) return [];
  const { pending } = JSON.parse(text) as { pending: Written[] };
  return pending.map(({ type, payload }) => ({ type, payload }));
}

export const lines = (fakes: FakePorts, event: string) =>
  readRecord(fakes.record).filter((line) => line.event === event);

/** Another link's event, and this phone told of it. */
export async function elsewhere(fakes: FakePorts, { type, payload }: FakeSeedEvent) {
  fakes.scoring.addOtherScorerEvent(type, payload);
  await told(fakes);
}

/** A Realtime ping, and what it sets going. */
export async function told(fakes: FakePorts) {
  fakes.realtime.ping();
  await flush();
}

export async function online(fakes: FakePorts) {
  fakes.scoring.goOffline(false);
  await told(fakes);
  await wait(16_000);
}

const english = createTranslator('en');
/** A pad text in English, as the screen would say it. */
export const say = (text: Parameters<typeof translatePad>[1] | null | undefined) =>
  text === null || text === undefined ? null : translatePad(english, text);
