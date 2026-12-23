import { iceHockeySeed } from '@/services/fakeIceHockeyPad';
import type { FakePeriodSeedOptions } from '@/services/fakePeriodPad';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';
import { FACE_OFF, at, type Spec } from './iceHockeyLedger';
import { heldTool, say } from './periodPadScreen';

/** Ice hockey's matches for its pad's two test files (S2-8 plan Task 10); `periodPadScreen` opens and reads them. */
export const HOME = 'Riverside IHC';
export const AWAY = 'Harbour IHC';

export const seedOf = (specs: readonly Spec[], more: FakePeriodSeedOptions = {}): FakeMatchSeed =>
  iceHockeySeed({ ...more, events: specs.map(({ type, payload }) => ({ type, payload })) });
export const P1 = (elapsed: number) => at('P1', elapsed);

/** Started, the clock running from the face-off. */
export const LIVE = seedOf(FACE_OFF);

export const periodButton = (word: string) =>
  heldTool(say('scoring.iceHockey.hold.name', { label: word }));
