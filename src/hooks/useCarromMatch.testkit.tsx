import { act, renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import type { PadSide } from '@/domain/scoring/padView';
import { useCarromMatch, type CarromPadModel } from '@/hooks/useCarromMatch';
import { useUndoCooldown } from '@/hooks/useUndoCooldown';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import { saveScoringLink } from '@/services/scoringLinkStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import {
  createFakePorts,
  readRecord,
  restartedQueue,
  timerClock,
  type FakePorts,
} from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

// What carrom's hook tests share (S2-9 plan Task 8): one phone at the table over the real runner, hub, queue store, reducer
// and fold, and a fake server that judges every append with the engine alone. It computes no expectation.

export const HOST = 'stg.seaznsports.com';
export const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
export const T0 = Date.parse('2026-12-23T10:00:00.000Z');

export const TOSS_HOME: FakeSeedEvent = {
  type: 'carrom.toss',
  payload: { firstBreak: HOME_ENTRANT },
};
export const START: FakeSeedEvent = { type: 'core.start', payload: {} };

/** A board as the wire has it; `queenTo` left out for nobody. */
export const boardOf = (
  winner: string,
  opponentCoinsLeft: number,
  queenTo?: string,
): FakeSeedEvent => ({
  type: 'carrom.board.summary',
  payload: { winner, opponentCoinsLeft, ...(queenTo === undefined ? {} : { queenTo }) },
});

/** In play, 4–0, by another link: `fake-event-3` is the board. */
export const LIVE = singlesSeed({ events: [TOSS_HOME, START, boardOf(HOME_ENTRANT, 4)] });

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
    () => ({ match: useCarromMatch(seed.fixtureId), cooldown: useUndoCooldown() }),
    { wrapper: wrapperFor(fakes) },
  );
  await flush();
  await wait(1_000);
  return view;
}

export async function opened(seed: FakeMatchSeed = LIVE) {
  const fakes = createFakePorts({ clock: timerClock, scoringSeed: seed });
  vi.spyOn(fakes.ports.logger, 'warn');
  await saveScoringLink(fakes.kv, seed.fixtureId, LINK, HOST, 'carrom');
  return { fakes, view: await mount(fakes, seed) };
}

export type Match = Awaited<ReturnType<typeof mount>>;

/** The app killed and opened again on the same disk. */
export async function reopened(fakes: FakePorts, view: Match, seed: FakeMatchSeed) {
  view.unmount();
  await flush();
  const again = { ...fakes, ports: { ...fakes.ports, tapQueue: restartedQueue(fakes) } };
  return mount(again, seed);
}

export function pad(view: Match): CarromPadModel {
  const { match } = view.result.current;
  if (match.kind !== 'pad') throw new Error(`expected the pad, got ${match.kind}`);
  return match;
}

export const press = (view: Match, make: (actions: CarromPadModel['actions']) => void) =>
  act(() => make(pad(view).actions));

/** The step open: its title's key and the ids it offers; null when no step is open. */
export function stepOf(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'step') return null;
  const { title } = sheet.sheet;
  const ids =
    sheet.sheet.kind === 'numbers'
      ? sheet.sheet.numbers.map(String)
      : sheet.sheet.options.map((option) => option.id);
  return { title: title.key, ids };
}

/** One touch on the step open, once its bounce window is over. */
export async function pick(view: Match, id: string) {
  await wait();
  press(view, (actions) => actions.choose(id));
  await flush();
}

/** A square, then each choice. */
export async function square(view: Match, side: PadSide, ...choices: readonly string[]) {
  await wait();
  press(view, (actions) => actions.tapHalf(side));
  for (const id of choices) await pick(view, id);
}

/** More, then each choice. */
export async function more(view: Match, ...choices: readonly string[]) {
  await wait();
  press(view, (actions) => actions.tool('more'));
  for (const id of choices) await pick(view, id);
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

/** The warnings of one event as the hook gave them to the logger, before the record's scrub masks a key it does not list. */
export const warned = (fakes: FakePorts, event: string) =>
  vi
    .mocked(fakes.ports.logger.warn)
    .mock.calls.filter(([name]) => name === event)
    .map(([, fields]) => fields);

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
