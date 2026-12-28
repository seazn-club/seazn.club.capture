import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSavedCode, type SavedCode } from '@/domain/mode/savedCode';
import en from '@/i18n/en.json';
import { SINGLES_SEED } from '@/services/fakeScoringPort';
import { STORE_KEYS } from '@/services/modeStore';
import { TEST_NOW } from '../../../test/fakePorts';
import {
  FAKE_LABEL,
  FAKE_MATCH,
  LINK,
  STORED_LINK,
  linkKey,
} from '../../../test/scoringHomeFixtures';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';

// The reconnect question's own way back (iPhone design §5.5a), routed: the sheet covers the pad's Back and an iPhone has
// no system Back, so its Home does what Android's Back does here, and the question stands on the return.

beforeEach(() => {
  seconds = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const SAVED: SavedCode = {
  mode: 'scoring',
  raw: '',
  slot: null,
  savedAt: TEST_NOW,
  expiresAt: null,
  stream: null,
  scoring: { fixtureId: FAKE_MATCH, label: FAKE_LABEL },
};
const IN_MATCH = {
  [STORE_KEYS.active]: 'scoring',
  [STORE_KEYS.code('scoring')]: encodeSavedCode(SAVED),
  [linkKey(FAKE_MATCH)]: STORED_LINK,
};
type Words = typeof en;
const AWAY = SINGLES_SEED.sides.away.entrantId;

let seconds = 0;
/** The phone's clock a second on: the next tap is never in the bounce window of the last. */
const aSecondOn = (app: LaunchedApp) => {
  seconds += 1;
  app.setNow(new Date(TEST_NOW.getTime() + seconds * 1000));
};
async function pass(app: LaunchedApp, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
    aSecondOn(app);
    await flush(1000);
  }
}
const press = (name: string) => act(() => fireEvent.click(screen.getByRole('button', { name })));
const half = (side: 'first' | 'second') => screen.getByTestId(`half-${side}`);
const score = (side: 'first' | 'second') => within(half(side)).getByTestId('score').textContent;

async function rally(app: LaunchedApp, side: 'first' | 'second', times = 1): Promise<void> {
  for (let at = 0; at < times; at += 1) {
    aSecondOn(app);
    act(() => fireEvent.click(half(side)));
    await flush(0);
  }
}

async function startedMatch(
  over: Parameters<typeof launchApp>[0] = {},
  words: Words = en,
): Promise<LaunchedApp> {
  const app = await launchApp({ kvSeed: IN_MATCH, ...over });
  await flush(200);
  app.setNow(new Date(TEST_NOW.getTime() - 60_000));
  act(() => fireEvent.click(screen.getByRole('radio', { name: 'A. Sharma' })));
  press(words['scoring.start.confirm']);
  app.setNow(TEST_NOW);
  await flush(200);
  return app;
}

/**
 * The owner's evening: the first side scored twice with the phone offline, the web gave the second side a point, and the
 * data came back. The sender asks (its first send meets the web's seq), and the question stands.
 */
async function reconnected(over: Parameters<typeof launchApp>[0] = {}, words: Words = en) {
  const app = await startedMatch(over, words);
  app.scoring.goOffline(true);
  await rally(app, 'first', 2);
  app.scoring.addOtherScorerEvent('badminton.rally', { wonBy: AWAY });
  app.scoring.goOffline(false);
  await pass(app, 30_000);
  return app;
}

describe('the sheet’s way back', () => {
  it('leaves the pad for Home, sends nothing, and the next visit finds the question standing', async () => {
    const app = await reconnected();
    await pass(app, 2_000);
    press(en['stream.home']);
    await flush();
    expect(screen.queryByTestId('pad-content')).toBeNull();
    // The match's start and the web's rally: leaving answered nothing.
    expect((await app.scoring.events(LINK, FAKE_MATCH, 0)) as unknown[]).toHaveLength(2);
    act(() => app.ports.navigation.go('scoring'));
    await flush(200);
    expect(screen.getByTestId('ask-sheet')).toBeTruthy();
  });
});
