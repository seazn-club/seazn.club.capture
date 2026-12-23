import {
  periodSeed,
  type FakePeriodPad,
  type FakePeriodSeedOptions,
} from '@/services/fakePeriodPad';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';

/** An ice hockey match for the fake scoring server (S2-8 plan Task 9), by its facts: `periodSeed` builds it. */
const PAD: FakePeriodPad = {
  sport: 'icehockey',
  // Six start (IIHF), one in goal.
  starters: 6,
  keeperPosition: 'G',
  home: 'Riverside IHC',
  away: 'Harbour IHC',
  competition: 'County Ice League 2026',
};

/** Not started, both team sheets in full; the engine's default config is 3 × 20, sudden death, then a shoot-out. */
export const iceHockeySeed = (options?: FakePeriodSeedOptions): FakeMatchSeed =>
  periodSeed(PAD, options);
