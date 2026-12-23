import { act, fireEvent, screen, within } from '@testing-library/react';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';
import { STORE_KEYS } from '@/services/modeStore';
import { TEST_NOW, type FakePorts } from './fakePorts';
import { flush, launchApp, type LaunchedApp } from './routedApp';
import { LINK, linkKey } from './scoringHomeFixtures';

/**
 * The pad of a sport played in periods, opened through the app's own route on the fake server (S2-8 plan Tasks 8 and 10),
 * and what the scorer sees of it, for both hockeys' screen tests. The match's sport and teams are its seed's: it names no
 * sport. Copy is read from the dictionary of the language it was opened in.
 */
export const WORDS = { en, es, fr, nl } as const;
export type Language = keyof typeof WORDS;
type Key = keyof typeof en;

export const home = (n: number) => `${HOME_ENTRANT}-p${n}`;
export const away = (n: number) => `${AWAY_ENTRANT}-p${n}`;

function inMatch(seed: FakeMatchSeed): Record<string, string> {
  return {
    [STORE_KEYS.active]: 'scoring',
    [STORE_KEYS.code('scoring')]: encodeSavedCode({
      mode: 'scoring',
      raw: '',
      slot: null,
      savedAt: TEST_NOW,
      expiresAt: null,
      stream: null,
      scoring: {
        fixtureId: seed.fixtureId,
        label: `${seed.sides.home?.name} v ${seed.sides.away?.name}`,
      },
    }),
    [linkKey(seed.fixtureId)]: JSON.stringify({ ...LINK, sportKey: seed.sport }),
  };
}

let seconds = 0;
let language: Language = 'en';
export const say = (key: Key, vars: Record<string, string> = {}) =>
  Object.entries(vars).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, value),
    WORDS[language][key],
  );

/** The phone's clock `by` seconds on: the next tap is never in the bounce window of the last. */
export function later(app: LaunchedApp, by = 1): void {
  seconds += by;
  app.setNow(new Date(TEST_NOW.getTime() + seconds * 1000));
}

/** The match opened by the route; `prepare` sets the fakes first (a phone with no connection). */
export async function open(
  seed: FakeMatchSeed,
  inLanguage: Language = 'en',
  prepare?: (fakes: FakePorts) => void,
) {
  seconds = 0;
  language = inLanguage;
  const app = await launchApp({
    scoringSeed: seed,
    kvSeed: inMatch(seed),
    deviceLanguages: [inLanguage],
    prepare,
  });
  await flush(200);
  return app;
}

export async function press(app: LaunchedApp, name: string, where: HTMLElement = document.body) {
  later(app);
  act(() => fireEvent.click(within(where).getByRole('button', { name })));
  await flush(400);
}

/** `ms` of the phone's time, a second at a time, as the ticking parts see it. */
export async function pass(app: LaunchedApp, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
    later(app);
    await flush(1000);
  }
}

export type Side = 'first' | 'second';
export const column = (side: Side) => screen.getByTestId(`column-${side}`);
export const board = () => screen.getByTestId('period-board');
export const clockBar = () => screen.getByTestId('clock-bar');
export const strength = () => screen.queryByTestId('clock-strength')?.textContent ?? null;
export const marks = (side: Side) =>
  within(column(side))
    .queryAllByTestId('suspension-tag')
    .map((tag) => [tag.getAttribute('aria-label'), tag.textContent]);
export const buttonNames = (side: Side) =>
  within(column(side))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));
/** End of period, by its held name: "Hold for End Q1". */
export const heldTool = (name: string) =>
  within(screen.getByTestId('tool-row')).getByRole('button', { name });
/** Another scorer's event, and the nudge that has this phone read it. */
export async function elsewhere(app: LaunchedApp, { type, payload }: FakeSeedEvent) {
  app.scoring.addOtherScorerEvent(type, payload);
  act(() => app.realtime.ping());
  await flush(1000);
}
/** What the match holds past the seed's events: this phone's own, and any from elsewhere. */
export const sent = async (app: LaunchedApp, seed: FakeMatchSeed) => {
  const events = await app.scoring.events(LINK, seed.fixtureId, 0);
  return (Array.isArray(events) ? events : [])
    .slice((seed.events ?? []).length)
    .map(({ type, payload }) => ({ type, payload }));
};
