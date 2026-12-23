import { act, renderHook } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { expect, vi } from 'vitest';
import type { ScoringMatch } from '@/hooks/padScreenModel';
import type { PeriodPadModel } from '@/hooks/usePeriodMatch';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import { saveScoringLink } from '@/services/scoringLinkStore';
import { FAKE_SCORING_SECRET } from '../../test/fakeScoringLinkPort';
import { createFakePorts, readRecord, timerClock, type FakePorts } from '../../test/fakePorts';
import { wrapperFor } from '../../test/renderWithPorts';

// What the hook tests of the sports played in periods share (S2-8 plan Tasks 7 and 9): one phone at the ground over the
// real runner, hub, queue store, reducer and fold, and a fake server that judges every append with the engine alone. It
// names no sport and computes no expectation.

export const HOST = 'stg.seaznsports.com';
export const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
export const T0 = Date.parse('2026-12-26T14:00:00.000Z');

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

export type Rig = {
  readonly seed: FakeMatchSeed;
  readonly strict?: boolean;
  readonly fakes?: FakePorts;
  /** The sport's own hook, or the shared one on other facts. */
  readonly useMatch: (fixtureId: string) => ScoringMatch<PeriodPadModel>;
};

/** A match opened on the phone, its link saved under the seed's sport. */
export async function openedMatch(rig: Rig) {
  const { seed, strict = false, useMatch } = rig;
  const fakes = rig.fakes ?? createFakePorts({ clock: timerClock, scoringSeed: seed });
  await saveScoringLink(fakes.kv, seed.fixtureId, LINK, HOST, seed.sport ?? 'badminton');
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

export type Match = Awaited<ReturnType<typeof openedMatch>>['view'];

export function pad(view: Match): PeriodPadModel {
  const match = view.result.current;
  if (match.kind !== 'pad') throw new Error(`expected the pad, got ${match.kind}`);
  return match;
}

export const press = (view: Match, make: (actions: PeriodPadModel['actions']) => void) =>
  act(() => make(pad(view).actions));

/** The ledger's events, as the server holds them. */
export async function ledgerHeld(fakes: FakePorts, seed: FakeMatchSeed) {
  const events = await fakes.scoring.events(LINK, seed.fixtureId, 0);
  return Array.isArray(events) ? events : [];
}

/** What this phone's match holds past the seed's events: type and payload, in order. */
export const sentPast = async (fakes: FakePorts, seed: FakeMatchSeed) =>
  (await ledgerHeld(fakes, seed))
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

/** One scorer at the ground. */
export class Scorer {
  constructor(
    readonly fakes: FakePorts,
    readonly view: Match,
  ) {}

  get pad() {
    return pad(this.view);
  }

  get score() {
    return this.pad.view.halves.map((half) => half.value).join('–');
  }

  async start(): Promise<void> {
    press(this.view, (actions) => actions.start());
    await flush();
    await wait(2_100);
  }

  /** The clock bar's one button. */
  async clock(): Promise<void> {
    press(this.view, (actions) => actions.clock());
    await flush();
    await wait(300);
  }

  /** The match runs on until the clock reads `elapsed`. */
  async to(elapsed: number): Promise<void> {
    const left = elapsed - this.pad.readingNow();
    if (left < 0) throw new Error(`the replay went back in time (${left} s)`);
    await wait(left * 1000);
    expect(this.pad.readingNow()).toBe(elapsed);
  }

  /** A column's button, then a choice on each step. */
  async tap(button: string, ...choices: readonly string[]): Promise<void> {
    await column(this.view, button);
    await this.through(choices);
  }

  async fromMore(...choices: readonly string[]): Promise<void> {
    await more(this.view);
    await this.through(choices);
  }

  private async through(choices: readonly string[]): Promise<void> {
    for (const id of choices) {
      const { sheet } = this.pad;
      const offered =
        sheet?.kind === 'step'
          ? sheet.sheet.options
          : sheet?.kind === 'more'
            ? moreRows(this.view)
            : [];
      expect(offered.map((option) => option.id)).toContain(id);
      await pick(this.view, id);
    }
    await flush();
    expect(this.pad.sheet).toBeNull();
    await wait(300);
  }

  async endPeriod(): Promise<void> {
    press(this.view, (actions) => actions.tool('period'));
    await flush();
    // Armed again 2 s after the period moved.
    await wait(2_100);
  }

  /** The time left on a team's marks, as its column draws them now. */
  left(side: 'first' | 'second') {
    return this.pad.now.marks(side).shown.map(({ mark, left }) => [mark.label, left]);
  }
}
