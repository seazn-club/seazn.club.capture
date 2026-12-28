import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scored } from '@/hooks/useGenericMatch.testkit';
import en from '@/i18n/en.json';
import { AWAY_ENTRANT, HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';
import { teamsSeed } from '@/services/fakeGenericPad';
import { hockeySeed } from '@/services/fakeHockeyPad';
import { iceHockeySeed } from '@/services/fakeIceHockeyPad';
import { AWAY_ENTRANT as AWAY_CLUB } from '@/services/fakePeriodPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import { TEST_NOW } from '../../../test/fakePorts';
import { flush, launchApp, type LaunchedApp } from '../../../test/routedApp';
import { LINK, RAW } from '../../../test/scoringHomeFixtures';

// The reconnect question's way back on carrom's, generic's and both hockeys' pads, routed (iPhone design §5.5a): the sheet covers the
// pad's Back and an iPhone has no system Back, so its Home leaves as Android's Back does, sends and discards nothing,
// and the question stands on the return. The other sports' twin is ScoringMatchScreen.askLeave.routed.

beforeEach(() => {
  seconds = 0;
  vi.useFakeTimers({ now: TEST_NOW });
});
afterEach(() => vi.useRealTimers());

let seconds = 0;
/** The phone's clock a second on: the next tap is never in the bounce window of the last. */
const aSecondOn = (app: LaunchedApp) => {
  seconds += 1;
  app.setNow(new Date(TEST_NOW.getTime() + seconds * 1000));
};

async function press(app: LaunchedApp, name: string | RegExp, role = 'button') {
  aSecondOn(app);
  act(() => fireEvent.click(screen.getByRole(role, { name })));
  await flush(400);
}

async function pass(app: LaunchedApp, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
    aSecondOn(app);
    await flush(1000);
  }
}

type Sport = {
  readonly name: string;
  readonly seed: FakeMatchSeed;
  /** One tap of this phone's, made with no network. */
  readonly tapped: (app: LaunchedApp) => Promise<void>;
  /** What the other scorer wrote meanwhile. */
  readonly theirs: FakeSeedEvent;
};

const SPORTS: readonly Sport[] = [
  {
    name: 'carrom',
    seed: singlesSeed({
      events: [
        { type: 'carrom.toss', payload: { firstBreak: HOME_ENTRANT } },
        { type: 'core.start', payload: {} },
      ],
    }),
    tapped: async (app) => {
      await press(app, 'Won board, Ravi Anand, 0 points, 0 games');
      await press(app, '4');
      await press(app, /^Nobody/);
    },
    theirs: {
      type: 'carrom.board.summary',
      payload: { winner: AWAY_ENTRANT, opponentCoinsLeft: 2 },
    },
  },
  {
    name: 'generic',
    seed: teamsSeed({ events: [{ type: 'core.start', payload: {} }] }),
    tapped: (app) => press(app, 'Add 1, Northgate Raiders, 0'),
    theirs: scored('second', 1),
  },
  {
    name: 'field hockey',
    seed: hockeySeed({ events: [{ type: 'core.start', payload: {} }] }),
    tapped: (app) => press(app, 'Penalty corner, Riverside HC'),
    theirs: { type: 'hockey.goal', payload: { by: AWAY_CLUB, kind: 'fg' } },
  },
  {
    name: 'ice hockey',
    seed: iceHockeySeed({ events: [{ type: 'core.start', payload: {} }] }),
    tapped: (app) => press(app, en['scoring.iceHockey.clock.start']),
    theirs: { type: 'icehockey.goal', payload: { by: AWAY_CLUB } },
  },
];

/** The pad opened by a scan, one tap made offline, one event from the web, and the data back: the question stands. */
async function reconnected({ seed, tapped, theirs }: Sport): Promise<LaunchedApp> {
  const app = await launchApp({ scoringSeed: seed });
  app.scanner.queue({ outcome: 'scanned', raw: RAW });
  act(() => screen.getByRole('button', { name: /^Remote Scoring/ }).click());
  await flush(400);
  app.scoring.goOffline(true);
  await tapped(app);
  app.scoring.addOtherScorerEvent(theirs.type, theirs.payload);
  app.scoring.goOffline(false);
  await pass(app, 30_000);
  return app;
}

const written = async (app: LaunchedApp, seed: FakeMatchSeed) =>
  ((await app.scoring.events(LINK, seed.fixtureId, 0)) as unknown[]).length;

describe.each(SPORTS)('$name: the reconnect question’s way back', (sport) => {
  it('leaves the pad for Home, writes nothing, and the next visit finds the question standing', async () => {
    const app = await reconnected(sport);
    expect(screen.getByTestId('ask-sheet')).toBeTruthy();
    const before = await written(app, sport.seed);
    await press(app, en['stream.home']);
    expect(screen.queryByTestId('pad-content')).toBeNull();
    await pass(app, 5_000);
    expect(await written(app, sport.seed)).toBe(before);
    act(() => app.ports.navigation.go('scoring'));
    await flush(400);
    expect(screen.getByTestId('ask-sheet')).toBeTruthy();
    expect(screen.getByText(en['scoring.ask.title.one'].replace('{count}', '1'))).toBeTruthy();
  });
});
