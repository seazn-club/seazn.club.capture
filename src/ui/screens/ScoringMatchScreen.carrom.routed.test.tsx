import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row } from '@/domain/matchday/matchDay';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import en from '@/i18n/en.json';
import { HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';
import { FAKE_DAY, FAKE_OPEN_URL } from '@/services/fakeMatchDayPort';
import { STORE_KEYS } from '@/services/modeStore';
import { TEST_NOW } from '../../../test/fakePorts';
import { dayLink } from '../../../test/fixtures/dayCode';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';
import { RAW } from '../../../test/scoringHomeFixtures';

beforeEach(() => vi.useFakeTimers({ now: TEST_NOW }));
afterEach(() => vi.useRealTimers());

// S2-9 plan Task 9: a carrom link scanned from Home, and a carrom match opened from the day's list, both reach carrom's own
// pad through the route's table, on the fake server with the real runner, queue, sender and fold under it. Portrait only.

/** One touch, `seconds` after the test's start, so none is in the bounce window of the last. */
async function press(app: LaunchedApp, seconds: number, name: string | RegExp, role = 'button') {
  app.setNow(new Date(TEST_NOW.getTime() + seconds * 1000));
  act(() => fireEvent.click(screen.getByRole(role, { name })));
  await flush(400);
}

describe('a carrom match from the scan to History', () => {
  it('a scanned link opens the Start screen; a pick, Start match and a board reach History', async () => {
    const app = await launchApp({ scoringSeed: singlesSeed() });
    app.scanner.queue({ outcome: 'scanned', raw: RAW });
    act(() => screen.getByRole('button', { name: /^Remote Scoring/ }).click());
    await flush(400);
    expect(app.nav.current()).toBe('scoring');
    expect(screen.getByText('Who breaks first?')).toBeTruthy();
    await press(app, 1, 'Meena Arora', 'radio');
    await press(app, 2, en['scoring.start.confirm']);
    expect(screen.getByText('Game 1 · Board 1')).toBeTruthy();
    await press(app, 3, 'Won board, Ravi Anand, 0 points, 0 games');
    await press(app, 4, '4');
    await press(app, 5, /^Nobody/);
    expect(screen.getByText('Game 1 · Board 2')).toBeTruthy();
    await press(app, 6, en['scoring.history.title']);
    const rows = within(screen.getByTestId('history')).getAllByTestId('history-row');
    expect(rows.map((row) => row.getAttribute('aria-label')!.split(', ').slice(0, 2))).toEqual([
      ['Board · Ravi Anand · 4 coins · 4 points', '0–4'],
      ['Match started', 'This phone'],
      ['Meena Arora breaks first', 'This phone'],
    ]);
  });
});

describe('a carrom match on the day’s list', () => {
  it('opens the same pad, and Back returns to the list', async () => {
    const row = FAKE_DAY.courts[0]?.now as Row;
    const seed = singlesSeed({
      fixtureId: row.fixtureId,
      events: [
        { type: 'carrom.toss', payload: { firstBreak: HOME_ENTRANT } },
        { type: 'core.start', payload: {} },
      ],
    });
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
      scoringSeed: seed,
      prepare: ({ matchDay }) =>
        matchDay.answerOpen({
          ok: true,
          value: { kind: 'link', url: FAKE_OPEN_URL, sportKey: 'carrom' },
        }),
    });
    await press(app, 1, /^R2, Now, Ng v Brown/);
    expect(app.nav.current()).toBe('scoring');
    expect(screen.getByText('Game 1 · Board 1')).toBeTruthy();
    await press(app, 2, 'Back to Court 1');
    expect(app.nav.current()).toBe('matchday');
    expect(screen.getByText('Ng v Brown')).toBeTruthy();
  });
});
