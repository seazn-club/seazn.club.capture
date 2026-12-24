import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeSavedCode, type SavedCode } from '@/domain/mode/savedCode';
import en from '@/i18n/en.json';
import { STORE_KEYS } from '@/services/modeStore';
import { colour } from '@/ui/theme/tokens';
import { TEST_NOW } from '../../../test/fakePorts';
import { fillOf } from '../../../test/pressState';
import {
  FAKE_LABEL,
  FAKE_MATCH,
  LINK,
  STORED_LINK,
  linkKey,
} from '../../../test/scoringHomeFixtures';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';

// N82: a match that needs a newer app offers Update only where the phone has a store page. An iPhone has none (its
// `storePage` is null), so Score in the browser is the way on, and the lime plate, on the pad's banner and on the card
// that stands in the pad's place. The fake server and the real runner are under both.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const UPDATE = en['scoring.card.updateNeeded.update'];
const BROWSER = en['scoring.card.updateNeeded.browser'];
const PLAY = 'https://play.google.com/store/apps/details?id=com.seazn.capture';
const PAGE = `https://stg.seaznsports.com/score/${LINK.token}`;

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

type Phone = { readonly storePage?: string | null };
const IPHONE: Phone = { storePage: null };

/** Mid-match: the match is under way, then the web moves to a newer engine and refuses the next tap. */
async function banner(phone: Phone): Promise<LaunchedApp> {
  const app = await launchApp({ kvSeed: IN_MATCH, ...phone });
  await flush(200);
  app.setNow(new Date(TEST_NOW.getTime() - 60_000));
  act(() => fireEvent.click(screen.getByRole('radio', { name: 'A. Sharma' })));
  act(() => fireEvent.click(screen.getByRole('button', { name: en['scoring.start.confirm'] })));
  app.setNow(TEST_NOW);
  await flush(200);
  app.scoring.setEpochRequired(99);
  act(() => fireEvent.click(screen.getByTestId('half-first')));
  await flush(200);
  return app;
}

/** Opened on an app already too old to read the match. */
async function stateCard(phone: Phone): Promise<LaunchedApp> {
  const app = await launchApp({
    kvSeed: IN_MATCH,
    ...phone,
    prepare: (fakes) => {
      const real = fakes.scoring.bootstrap.bind(fakes.scoring);
      vi.spyOn(fakes.scoring, 'bootstrap').mockImplementation(async (...args) => {
        const answer = await real(...args);
        if (answer.kind !== 'ok') return answer;
        const cfg = { bestOf: 'many' };
        return { ...answer, bootstrap: { ...answer.bootstrap, cfg, epochRequired: 99 } };
      });
    },
  });
  await flush(200);
  return app;
}

const lime = (button: HTMLElement) =>
  getComputedStyle(button).backgroundColor === fillOf(colour.lime);

describe.each([
  ['the pad’s update banner', banner, 'update-banner'],
  ['the outdated state’s card', stateCard, 'scoring-state-card'],
] as const)('%s', (_, open, testID) => {
  const buttons = () => within(screen.getByTestId(testID)).getAllByRole('button');

  it('with no store page: no Update, and Score in the browser is the primary and opens the match’s page', async () => {
    const app = await open(IPHONE);
    expect(
      within(screen.getByTestId(testID)).getByText(en['scoring.card.updateNeeded.body']),
    ).toBeTruthy();
    expect(buttons().map((button) => [button.textContent, lime(button)])).toEqual([
      [BROWSER, true],
    ]);
    act(() => fireEvent.click(buttons()[0] as HTMLElement));
    await flush(100);
    expect(app.link.opened).toEqual([PAGE]);
  });

  it('with a store page: Update is the primary beside the browser, and opens it', async () => {
    const app = await open({});
    expect(buttons().map((button) => [button.textContent, lime(button)])).toEqual([
      [UPDATE, true],
      [BROWSER, false],
    ]);
    act(() => fireEvent.click(buttons()[0] as HTMLElement));
    await flush(100);
    expect(app.link.opened).toEqual([PLAY]);
  });
});
