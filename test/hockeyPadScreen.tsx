import { act, fireEvent, screen, within } from '@testing-library/react';
import { encodeSavedCode } from '@/domain/mode/savedCode';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { hockeySeed } from '@/services/fakeHockeyPad';
import type { FakeMatchSeed } from '@/services/fakeScoringPort';
import { STORE_KEYS } from '@/services/modeStore';
import { TEST_NOW } from './fakePorts';
import { at, suspension, type Spec } from './hockeyLedger';
import { PUSH_BACK } from './hockeyPadFixtures';
import { flush, launchApp, type LaunchedApp } from './routedApp';
import { LINK, linkKey } from './scoringHomeFixtures';

/**
 * The field hockey pad opened through the app's own route on the fake server (S2-8 plan Task 8), and what the scorer sees
 * of it, for the pad's two test files. Copy is read from the dictionary of the language it was opened in.
 */
export const HOME = 'Riverside HC';
export const AWAY = 'Harbour HC';
export const WORDS = { en, es, fr, nl } as const;
export type Language = keyof typeof WORDS;
type Key = keyof typeof en;

export const home = (n: number) => `ent-home-p${n}`;
export const away = (n: number) => `ent-away-p${n}`;
export const seedOf = (
  specs: readonly Spec[],
  more: Parameters<typeof hockeySeed>[0] = {},
): FakeMatchSeed =>
  hockeySeed({ ...more, events: specs.map(({ type, payload }) => ({ type, payload })) });
export const Q1 = (elapsed: number) => at('Q1', elapsed);
export const card = (by: 'H' | 'A', kind: string, person?: string) =>
  suspension({ by, class: kind, person, at: Q1(0) });

export const LIVE = seedOf(PUSH_BACK);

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
      scoring: { fixtureId: seed.fixtureId, label: `${HOME} v ${AWAY}` },
    }),
    [linkKey(seed.fixtureId)]: JSON.stringify({ ...LINK, sportKey: 'hockey' }),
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

export async function open(seed: FakeMatchSeed, inLanguage: Language = 'en') {
  seconds = 0;
  language = inLanguage;
  const app = await launchApp({
    scoringSeed: seed,
    kvSeed: inMatch(seed),
    deviceLanguages: [inLanguage],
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
export const periodButton = (word: string) =>
  within(screen.getByTestId('tool-row')).getByRole('button', {
    name: say('scoring.hockey.hold.name', { label: word }),
  });
/** What this phone sent, past the seed's events. */
export const sent = async (app: LaunchedApp, seed: FakeMatchSeed) => {
  const events = await app.scoring.events(LINK, seed.fixtureId, 0);
  return (Array.isArray(events) ? events : [])
    .slice((seed.events ?? []).length)
    .map(({ type, payload }) => ({ type, payload }));
};
