import { hockeySeed } from '@/services/fakeHockeyPad';
import type { FakePeriodSeedOptions } from '@/services/fakePeriodPad';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';
import { at, suspension, type Spec } from './hockeyLedger';
import { PUSH_BACK } from './hockeyPadFixtures';
import { heldTool, say } from './periodPadScreen';

/** Field hockey's matches for its pad's two test files (S2-8 plan Task 8); `periodPadScreen` opens and reads them. */
export const HOME = 'Riverside HC';
export const AWAY = 'Harbour HC';

export const seedOf = (specs: readonly Spec[], more: FakePeriodSeedOptions = {}): FakeMatchSeed =>
  hockeySeed({ ...more, events: specs.map(({ type, payload }) => ({ type, payload })) });
export const Q1 = (elapsed: number) => at('Q1', elapsed);
export const card = (by: 'H' | 'A', kind: string, person?: string) =>
  suspension({ by, class: kind, person, at: Q1(0) });

export const LIVE = seedOf(PUSH_BACK);

export const periodButton = (word: string) =>
  heldTool(say('scoring.hockey.hold.name', { label: word }));
