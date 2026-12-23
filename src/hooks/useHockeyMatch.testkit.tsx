import { useHockeyMatch } from '@/hooks/useHockeyMatch';
import { ledgerHeld, openedMatch, sentPast, type Rig } from '@/hooks/usePeriodMatch.testkit';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import type { FakePorts } from '../../test/fakePorts';

// What the field hockey hook tests share (S2-8 plan Task 7): its events and seeds, and the shared kit
// (`usePeriodMatch.testkit`) with field hockey's as the defaults. It computes no expectation.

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
/** A field hockey match opened on the phone, live unless the test says otherwise. */
export const opened = (rig: Partial<Rig> = {}) =>
  openedMatch({ ...rig, seed: rig.seed ?? LIVE, useMatch: rig.useMatch ?? useHockeyMatch });

/** The ledger's events, as the server holds them. */
export const ledger = (fakes: FakePorts, seed: FakeMatchSeed = LIVE) => ledgerHeld(fakes, seed);

export const typesOf = async (fakes: FakePorts, seed?: FakeMatchSeed) =>
  (await ledger(fakes, seed)).map((event) => event.type);

/** What this phone's match holds past the seed's events: type and payload, in order. */
export const sent = (fakes: FakePorts, seed: FakeMatchSeed = LIVE) => sentPast(fakes, seed);
