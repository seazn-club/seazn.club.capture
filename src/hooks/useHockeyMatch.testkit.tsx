import { act, renderHook } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { expect, vi } from 'vitest';
import type { ScoringMatch } from '@/hooks/padScreenModel';
import { useHockeyMatch } from '@/hooks/useHockeyMatch';
import type { PeriodPadModel } from '@/hooks/usePeriodMatch';
import { AWAY_ENTRANT, HOME_ENTRANT, hockeySeed } from '@/services/fakeHockeyPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import { saveScoringLink } from '@/services/scoringLinkStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import { createFakePorts, readRecord, timerClock, type FakePorts } from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

// What the field hockey hook tests share (S2-8 plan Task 7): one phone at the ground over the real runner, hub, queue
// store, reducer and fold, and a fake server that judges every append with the engine alone. It computes no expectation.

export const HOST = 'stg.seaznsports.com';
export const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
export const T0 = Date.parse('2026-12-26T14:00:00.000Z');

export const START: FakeSeedEvent = { type: 'core.start', payload: {} };
export const PUSH_BACK: FakeSeedEvent = {
  type: 'hockey.clock',
  payload: { running: true, at: { period: 'Q1', elapsed: 0 } },
};
export const advance = (to: string, period: string, elapsed: number): FakeSeedEvent => ({
  type: 'hockey.period.advance',
  payload: { to, at: { period, elapsed } },
});
/** Four quarters over, the clock never used. */
export const FULL_TIME: readonly FakeSeedEvent[] = [
  START,
  advance('Q2', 'Q1', 0),
  advance('Q3', 'Q2', 0),
  advance('Q4', 'Q3', 0),
  advance('FT', 'Q4', 0),
];

/** Started on the console, the clock running from 0:00 at T0. */
export const LIVE = hockeySeed({ events: [START, PUSH_BACK] });
/** Started, the clock not yet. */
export const STARTED = hockeySeed({ events: [START] });
export const NOT_STARTED = hockeySeed();

/** A stamp in the first quarter. */
export const Q1 = (elapsed: number) => ({ period: 'Q1', elapsed });
export const goalBy = (
  by: string,
  more_: Readonly<Record<string, unknown>> = {},
): FakeSeedEvent => ({
  type: 'hockey.goal',
  payload: { by, kind: 'fg', ...more_ },
});
export const green = (person?: string): FakeSeedEvent => ({
  type: 'hockey.suspension.start',
  payload: {
    by: HOME_ENTRANT,
    class: 'green',
    ...(person === undefined ? {} : { person }),
    at: Q1(0),
  },
});
/** The shoot-out, neither side having taken an attempt. */
export const SHOOTOUT_CFG = { shootout: { attempts: 5, clockSeconds: 8 } };

export const home = (n: number) => `${HOME_ENTRANT}-p${n}`;
export const away = (n: number) => `${AWAY_ENTRANT}-p${n}`;
export const P = (id: string) => `p.${id}`;

export async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 400; i += 1) await Promise.resolve();
  });
}

/** Time passes: the bounce windows (250 ms) of whatever was just tapped are over. */
export const wait = (ms = 1_000) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

type Rig = {
  readonly seed?: FakeMatchSeed;
  readonly strict?: boolean;
  readonly fakes?: FakePorts;
  /** Another sport's facts on the shared hook; default field hockey's own. */
  readonly useMatch?: (fixtureId: string) => ScoringMatch<PeriodPadModel>;
};

export async function opened(rig: Rig = {}) {
  const { seed = LIVE, strict = false, useMatch = useHockeyMatch } = rig;
  const fakes = rig.fakes ?? createFakePorts({ clock: timerClock, scoringSeed: seed });
  await saveScoringLink(fakes.kv, seed.fixtureId, LINK, HOST, 'hockey');
  const Base = wrapperFor(fakes);
  const wrapper = strict
    ? ({ children }: { children: ReactNode }) => (
        <StrictMode>
          <Base>{children}</Base>
        </StrictMode>
      )
    : Base;
  const drawn = { times: 0 };
  const view = renderHook(
    () => {
      drawn.times += 1;
      return useMatch(seed.fixtureId);
    },
    { wrapper },
  );
  await flush();
  await wait();
  return { fakes, view, drawn };
}

export type Match = Awaited<ReturnType<typeof opened>>['view'];

export function pad(view: Match): PeriodPadModel {
  const match = view.result.current;
  if (match.kind !== 'pad') throw new Error(`expected the pad, got ${match.kind}`);
  return match;
}

export const press = (view: Match, make: (actions: PeriodPadModel['actions']) => void) =>
  act(() => make(pad(view).actions));

/** The ledger's events, as the server holds them. */
export async function ledger(fakes: FakePorts, seed: FakeMatchSeed = LIVE) {
  const events = await fakes.scoring.events(LINK, seed.fixtureId, 0);
  return Array.isArray(events) ? events : [];
}

export const typesOf = async (fakes: FakePorts, seed?: FakeMatchSeed) =>
  (await ledger(fakes, seed)).map((event) => event.type);

/** What this phone's match holds past the seed's events: type and payload, in order. */
export const sent = async (fakes: FakePorts, seed: FakeMatchSeed = LIVE) =>
  (await ledger(fakes, seed))
    .slice(seed.events.length)
    .map((event): FakeSeedEvent => ({ type: event.type, payload: event.payload }));

/** The step sheet over the pad: its title's key and its choices' ids. */
export function stepOf(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'step') return null;
  return { title: sheet.sheet.title.key, ids: sheet.sheet.options.map((option) => option.id) };
}

/** A choice on the step on screen, after its bounce window. */
export async function pick(view: Match, id: string) {
  await wait(300);
  press(view, (actions) => actions.choose(id));
  await flush();
}

/** A column's button, then the wait that takes its bounce window away. */
export async function column(view: Match, id: string) {
  press(view, (actions) => actions.column(id));
  await wait(300);
}

/** More opened, its bounce window over. */
export async function more(view: Match) {
  press(view, (actions) => actions.tool('more'));
  await wait(300);
}

/** More's rows as they would be drawn now. */
export function moreRows(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'more') throw new Error(`More is not open: ${sheet?.kind ?? 'no sheet'}`);
  return sheet.rows().options;
}

/** Correct as it would be drawn now. */
export function correcting(view: Match) {
  const { sheet } = pad(view);
  if (sheet?.kind !== 'correct') throw new Error('Correct is not open');
  return sheet.now();
}

export async function openCorrect(view: Match) {
  await more(view);
  press(view, (actions) => actions.choose('correct'));
  await wait(300);
}

/** End of period as the bottom row draws it. */
export function periodTool(view: Match) {
  const tool = pad(view).view.tools.find((cell) => cell.id === 'period');
  return tool === undefined ? null : { key: tool.label.key, enabled: tool.enabled };
}

export const lines = (fakes: FakePorts, event: string) =>
  readRecord(fakes.record).filter((line) => line.event === event);

/** Another device's event, and this phone told of it. */
export async function elsewhere(fakes: FakePorts, { type, payload }: FakeSeedEvent) {
  fakes.scoring.addOtherScorerEvent(type, payload);
  fakes.realtime.ping();
  await flush();
}

/** The phone is back on the network: it reads, and the scorer sends what waited. */
export async function backOnline(fakes: FakePorts, view: Match) {
  fakes.scoring.goOffline(false);
  fakes.realtime.ping();
  await flush();
  await wait(16_000);
  if (pad(view).sheet?.kind === 'ask') {
    press(view, (actions) => actions.sendTaps());
    await flush();
    await wait(16_000);
  }
  expect(pad(view).view.sync).toEqual({ kind: 'synced' });
}
