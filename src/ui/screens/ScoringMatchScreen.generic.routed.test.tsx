import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '@/domain/matchday/matchDay';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import { scored, START } from '@/hooks/useGenericMatch.testkit';
import en from '@/i18n/en.json';
import { teamsSeed, WIN_LOSS_CFG } from '@/services/fakeGenericPad';
import { FAKE_DAY, FAKE_OPEN_URL } from '@/services/fakeMatchDayPort';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';
import { STORE_KEYS } from '@/services/modeStore';
import { TEST_NOW } from '../../../test/fakePorts';
import { dayLink } from '../../../test/fixtures/dayCode';
import { pressIn, pressOut } from '../../../test/press';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';
import { RAW } from '../../../test/scoringHomeFixtures';

beforeEach(() => vi.useFakeTimers({ now: TEST_NOW }));
afterEach(() => vi.useRealTimers());

// S2-10 plan Task 9: a generic link scanned from Home, and a generic match opened from the day's list, reach generic's own
// pads through the route's table, the match's own config picking which, on the fake server with the real runner, queue,
// sender and fold under it. Portrait only.

const at = (app: LaunchedApp, seconds: number) =>
  app.setNow(new Date(TEST_NOW.getTime() + seconds * 1000));

/** One touch, `seconds` after the test's start, so none is in the bounce window of the last. */
async function press(app: LaunchedApp, seconds: number, name: string | RegExp) {
  at(app, seconds);
  act(() => fireEvent.click(screen.getByRole('button', { name })));
  await flush(400);
}

async function scan(seed: FakeMatchSeed) {
  const app = await launchApp({ scoringSeed: seed });
  app.scanner.queue({ outcome: 'scanned', raw: RAW });
  act(() => screen.getByRole('button', { name: /^Remote Scoring/ }).click());
  await flush(400);
  expect(app.nav.current()).toBe('scoring');
  expect(screen.getByTestId('start-screen')).toBeTruthy();
  return app;
}

const historyRows = () =>
  within(screen.getByTestId('history'))
    .getAllByTestId('history-row')
    .map((row) => row.getAttribute('aria-label')!.split(', ')[0]);

describe('a generic match from the scan to History', () => {
  it('a scored one: Start match, +3 and End match held reach the card and History', async () => {
    const app = await scan(teamsSeed());
    await press(app, 1, en['scoring.start.confirm']);
    expect(screen.getByText('In play')).toBeTruthy();
    await press(app, 2, 'Add 3, Riverside Bulls, 0');
    at(app, 3);
    pressIn(screen.getByRole('button', { name: 'Hold for End match' }));
    await flush(3000);
    at(app, 6);
    pressOut(screen.getByRole('button', { name: 'Hold for End match' }));
    await flush(400);
    const card = within(screen.getByTestId('pad-card'));
    expect(card.getByText('Riverside Bulls won 3–0')).toBeTruthy();
    await press(app, 7, en['scoring.history.title']);
    expect(historyRows()).toEqual([
      'Match ended · 0–3',
      '+3 · Riverside Bulls · 0–3',
      'Match started',
    ]);
  });

  it('one only won or lost opens the choices on the same route', async () => {
    const app = await scan(teamsSeed({ cfg: WIN_LOSS_CFG }));
    await press(app, 1, en['scoring.start.confirm']);
    expect(screen.getByText('Who won?')).toBeTruthy();
    expect(screen.queryByTestId('column-first')).toBeNull();
    await press(app, 2, 'Northgate Raiders won');
    await press(app, 3, 'Record');
    expect(within(screen.getByTestId('pad-card')).getByText('Northgate Raiders won')).toBeTruthy();
    expect(app.nav.current()).toBe('scoring');
  });
});

describe('a generic match on the day’s list', () => {
  it('opens the same pad, and Back returns to the list', async () => {
    const row = FAKE_DAY.courts[0]?.now as Row;
    const app = await launchApp({
      kvSeed: {
        [STORE_KEYS.code('matchday')]: encodeSavedCode({
          mode: 'matchday',
          raw: dayLink(),
          slot: null,
          savedAt: TEST_NOW,
          expiresAt: null,
          stream: null,
          scoring: null,
        }),
        [STORE_KEYS.active]: 'matchday',
      },
      scoringSeed: teamsSeed({
        fixtureId: row.fixtureId,
        events: [START, scored('first', 9)],
      }),
      prepare: ({ matchDay }) =>
        matchDay.answerOpen({
          ok: true,
          value: { kind: 'link', url: FAKE_OPEN_URL, sportKey: 'generic' },
        }),
    });
    await press(app, 1, /^R2, Now, Ng v Brown/);
    expect(app.nav.current()).toBe('scoring');
    expect(screen.getByRole('button', { name: 'Add 1, Northgate Raiders, 9' })).toBeTruthy();
    await press(app, 2, 'Back to Court 1');
    expect(app.nav.current()).toBe('matchday');
    expect(screen.getByText('Ng v Brown')).toBeTruthy();
  });
});
