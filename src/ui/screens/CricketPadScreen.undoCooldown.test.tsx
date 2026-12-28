import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CricketStep } from '@/domain/scoring/cricketTypes';
import en from '@/i18n/en.json';
import { liveCricketSeed } from '@/services/fakeCricketPad';
import { CricketStandingSheet } from '@/ui/screens/CricketSheets';
import { FAKE_SCORING_SECRET } from '../../../test/fakeScoringLinkPort';
import { TEST_NOW } from '../../../test/fakePorts';
import { renderWithPorts } from '../../../test/renderWithPorts';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';
import { RAW } from '../../../test/scoringHomeFixtures';

// Owner, 2026-12-08: after one Undo, Undo waits 3 s. Cricket has two on one pad, the keys' and the over-end sheet's, and
// they share the one wait. From the scan, on the fake server with the real runner, queue, sender and fold.

const LINK = { origin: 'https://stg.seaznsports.com', token: FAKE_SCORING_SECRET };
const LIVE = liveCricketSeed();

let elapsed = 0;
beforeEach(() => {
  elapsed = 0;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

/** The phone's clock a second on: the next tap is never in the bounce window of the last. */
const aSecondOn = (app: LaunchedApp) => {
  elapsed += 1;
  app.setNow(new Date(TEST_NOW.getTime() + elapsed * 1000));
};

async function scanned() {
  const app = await launchApp({ scoringSeed: LIVE });
  app.scanner.queue({ outcome: 'scanned', raw: RAW });
  act(() => screen.getByRole('button', { name: /Remote Scoring/ }).click());
  await flush(400);
  return app;
}

async function press(app: LaunchedApp, name: string) {
  aSecondOn(app);
  act(() => fireEvent.click(screen.getByRole('button', { name })));
  await flush(400);
}

async function voids(app: LaunchedApp) {
  const events = await app.scoring.events(LINK, LIVE.fixtureId, 0);
  return Array.isArray(events) ? events.filter((one) => one.type === 'core.void').length : -1;
}

const inKeys = () =>
  within(screen.getByTestId('cricket-keys')).getByRole('button', { name: en['scoring.pad.undo'] });
const onSheet = () =>
  within(screen.getByTestId('step-sheet')).queryByRole('button', { name: en['scoring.pad.undo'] });
const isOff = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true';

describe('cricket’s Undo key', () => {
  it('counts down after one Undo, takes no second press, and then takes the next ball', async () => {
    const app = await scanned();
    await press(app, '2 runs');
    await press(app, '1 run');
    await press(app, en['scoring.pad.undo']);
    expect([inKeys().textContent, isOff(inKeys())]).toEqual(['UNDO (3s)', true]);
    expect(await voids(app)).toBe(1);
    // A second on, past the bounce window: only the wait stops this one.
    await flush(600);
    await press(app, en['scoring.pad.undo']);
    expect(await voids(app)).toBe(1);
    await flush(3000);
    expect([inKeys().textContent, isOff(inKeys())]).toEqual(['Undo', false]);
    await press(app, en['scoring.pad.undo']);
    expect(await voids(app)).toBe(2);
  });

  it('after the last of this phone’s balls it counts down, then is plain Undo, disabled', async () => {
    const app = await scanned();
    await press(app, '2 runs');
    await press(app, en['scoring.pad.undo']);
    expect(inKeys().textContent).toBe('UNDO (3s)');
    await flush(3000);
    expect([inKeys().textContent, isOff(inKeys())]).toEqual(['Undo', true]);
  });

  it('shares its wait with the over-end sheet: a sheet standing after an Undo cannot take a second ball back at once', async () => {
    const app = await scanned();
    // The live seed stands at 0.3: three balls end the over, and the fourth is the next over's.
    await press(app, en['scoring.cricket.ball.dot']);
    await press(app, en['scoring.cricket.ball.dot']);
    await press(app, en['scoring.cricket.ball.dot']);
    expect(onSheet()).not.toBeNull();
    // The sheet's own Undo starts the wait; the keys under it say so too.
    await press(app, en['scoring.pad.undo']);
    expect(await voids(app)).toBe(1);
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect([inKeys().textContent, isOff(inKeys())]).toEqual(['UNDO (3s)', true]);
    // The over ended again within the wait: the sheet's Undo waits with it.
    await press(app, en['scoring.cricket.ball.dot']);
    const button = onSheet();
    expect(button).not.toBeNull();
    // Under a second since the Undo.
    expect(button?.textContent).toBe('Undo (3s)');
    expect(isOff(button as HTMLElement)).toBe(true);
    await press(app, en['scoring.pad.undo']);
    expect(await voids(app)).toBe(1);
    await flush(3000);
    expect(onSheet()?.textContent).toBe('Undo');
    await press(app, en['scoring.pad.undo']);
    expect(await voids(app)).toBe(2);
  });
});

describe('the over-end sheet’s Undo while the pad waits', () => {
  const STEP: CricketStep = {
    name: 'how',
    title: { key: 'scoring.cricket.wicket.how' },
    body: null,
    options: [],
  };

  it('stands, disabled and counting, even with nothing left to take back; named Undo to a screen reader', () => {
    const onUndo = vi.fn();
    renderWithPorts(
      <CricketStandingSheet
        step={STEP}
        undo={false}
        more={false}
        wait={2}
        onChoose={vi.fn()}
        onUndo={onUndo}
        onPlayers={vi.fn()}
        onMore={vi.fn()}
        onLeave={vi.fn()}
      />,
    );
    const button = screen.getByRole('button', { name: en['scoring.pad.undo'] });
    expect([button.textContent, isOff(button)]).toEqual(['Undo (2s)', true]);
    act(() => fireEvent.click(button));
    expect(onUndo).not.toHaveBeenCalled();
  });
});
