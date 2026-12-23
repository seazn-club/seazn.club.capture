import {
  periodSeed,
  type FakePeriodPad,
  type FakePeriodSeedOptions,
} from '@/services/fakePeriodPad';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';

/** A field hockey match for the fake scoring server (S2-8 plan Task 2), by its facts: `periodSeed` builds it. */
const PAD: FakePeriodPad = {
  sport: 'hockey',
  // Eleven a side start (FIH).
  starters: 11,
  keeperPosition: 'GK',
  home: 'Riverside HC',
  away: 'Harbour HC',
  competition: 'County Hockey League 2026',
};

/** Not started, both team sheets in full; the engine's default config is 4 × 15, a draw stands. */
export const hockeySeed = (options?: FakePeriodSeedOptions): FakeMatchSeed =>
  periodSeed(PAD, options);
