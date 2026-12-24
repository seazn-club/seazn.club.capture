import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scored, START } from '@/hooks/useGenericMatch.testkit';
import {
  AWAY_ENTRANT,
  HOME_ENTRANT,
  teamsSeed,
  WIN_LOSS_CFG,
  WIN_LOSS_NO_DRAWS_CFG,
} from '@/services/fakeGenericPad';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import type { FakePorts } from '../../../test/fakePorts';
import { screenIsHeld, type HoldLog } from '../../../test/heldScreen';
import { later, open, pass, press, say, sent } from '../../../test/periodPadScreen';
import { fillOf } from '../../../test/pressState';
import { flush } from '../../../test/routedApp';

const holds = vi.hoisted((): HoldLog => []);
vi.mock('@/hooks/keepAwake', async () => {
  const { recordingHold } = await import('../../../test/heldScreen');
  return { holdScreenOn: recordingHold(holds) };
});

beforeEach(() => {
  vi.useFakeTimers();
  holds.length = 0;
});
afterEach(() => vi.useRealTimers());

// S2-10 plan Task 9: the pad of a match only won or lost (design §6.5, the approved mockup's screen 8), on the fake server
// with the real runner, queue, sender and fold under it. Copy is written by hand or read from the dictionary.

const RAIDERS = 'Northgate Raiders';
const BULLS = 'Riverside Bulls';
const LIVE = teamsSeed({ cfg: WIN_LOSS_CFG, events: [START] });
const NO_DRAWS = teamsSeed({ cfg: WIN_LOSS_NO_DRAWS_CFG, events: [START] });
const won = (winnerId: string) => ({ type: 'generic.result', payload: { winnerId } });

const choices = () => within(screen.getByTestId('choice-board')).getAllByRole('button');
const names = () => choices().map((one) => one.getAttribute('aria-label'));
const off = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';

const WORDS = {
  en: {
    bar: ['Who won?', 'Result only · Draws allowed'],
    choices: [`${RAIDERS} won`, `${BULLS} won`, 'Draw'],
    confirm: `Record ${BULLS} won?`,
  },
  fr: {
    bar: ['Qui a gagné\u00a0?', 'Résultat seulement · Nuls autorisés'],
    choices: [`${RAIDERS} gagne`, `${BULLS} gagne`, 'Match nul'],
    confirm: `Enregistrer la victoire de ${BULLS}\u00a0?`,
  },
  nl: {
    bar: ['Wie won?', 'Alleen uitslag · Gelijkspel toegestaan'],
    choices: [`${RAIDERS} wint`, `${BULLS} wint`, 'Gelijkspel'],
    confirm: `Winst van ${BULLS} vastleggen?`,
  },
} as const;

describe.each(['en', 'fr', 'nl'] as const)('the win/loss pad in %s', (lang) => {
  const words = WORDS[lang];

  it('asks Who won? over the rules, with three choices and no tool', async () => {
    await open(LIVE, lang);
    const bar = screen.getByTestId('generic-bar');
    expect([...bar.children].map((line) => line.textContent)).toEqual(words.bar);
    expect(names()).toEqual(words.choices);
    expect(choices().map(off)).toEqual([false, false, false]);
    expect(screen.getByTestId('tool-row').children).toHaveLength(0);
    expect(screen.queryByTestId('tool-note')).toBeNull();
  });

  it('a choice asks before it records; Record sends the winner, and the card has its name', async () => {
    const app = await open(LIVE, lang);
    await press(app, words.choices[1]);
    expect(screen.getByTestId('step-sheet').textContent).toContain(words.confirm);
    expect(await sent(app, LIVE)).toEqual([]);
    await press(app, say('scoring.generic.confirm.record'));
    expect(await sent(app, LIVE)).toEqual([won(AWAY_ENTRANT)]);
    const card = screen.getByTestId('pad-card');
    expect(within(card).getByText(words.choices[1])).toBeTruthy();
  });
});

describe('the choices', () => {
  it('Draw is absent, not off, where none is allowed', async () => {
    await open(NO_DRAWS);
    expect(names()).toEqual([`${RAIDERS} won`, `${BULLS} won`]);
  });

  it('a choice tapped twice at once opens one confirm, and Record tapped twice at once records once', async () => {
    const app = await open(LIVE);
    const twice = async (name: string) => {
      later(app);
      const button = screen.getByRole('button', { name });
      act(() => fireEvent.click(button));
      // The second touch lands where the first did, or on what now stands there.
      const next = screen.queryByRole('button', { name: 'Record' }) ?? button;
      act(() => fireEvent.click(next));
      await flush(400);
    };
    await twice(`${BULLS} won`);
    expect(screen.getAllByTestId('step-sheet')).toHaveLength(1);
    expect(await sent(app, LIVE)).toEqual([]);
    await twice('Record');
    expect(await sent(app, LIVE)).toEqual([won(AWAY_ENTRANT)]);
  });

  it('a side is a lime plate, Draw an outline on the board’s own dark', async () => {
    await open(LIVE);
    expect(choices().map((one) => getComputedStyle(one).backgroundColor)).toEqual([
      fillOf(colour.lime),
      fillOf(colour.lime),
      fillOf(colour.surface),
    ]);
  });

  it('each one opens its own confirm, never a point; Cancel sends nothing', async () => {
    const app = await open(LIVE);
    for (const [at, title] of [
      `Record ${RAIDERS} won?`,
      `Record ${BULLS} won?`,
      'Record a draw?',
    ].entries()) {
      later(app);
      act(() => fireEvent.click(choices()[at]!));
      await flush(400);
      expect(screen.getByTestId('step-sheet').textContent).toContain(title);
      await press(app, 'Cancel');
      expect(screen.queryByTestId('step-sheet')).toBeNull();
    }
    expect(await sent(app, LIVE)).toEqual([]);
    // Nothing on this pad scores: no square, no key.
    expect(screen.queryByTestId('goal-square')).toBeNull();
    expect(screen.queryByTestId('column-keys')).toBeNull();
  });

  it('a draw, and the first side’s win', async () => {
    const drawn = await open(LIVE);
    await press(drawn, 'Draw');
    await press(drawn, 'Record');
    expect(await sent(drawn, LIVE)).toEqual([
      { type: 'generic.result', payload: { isDraw: true } },
    ]);
    expect(within(screen.getByTestId('pad-card')).getByText('Draw')).toBeTruthy();
    await press(drawn, 'Undo');
    await press(drawn, `${RAIDERS} won`);
    await press(drawn, 'Record');
    expect((await sent(drawn, LIVE)).at(-1)).toEqual(won(HOME_ENTRANT));
  });

  it('a tally a web pad wrote turns off what it contradicts, and says the score', async () => {
    const seed = { ...LIVE, events: [START, scored('first', 2)] };
    await open(seed);
    expect(choices().map(off)).toEqual([false, true, true]);
    expect(names()).toEqual([
      `${RAIDERS} won`,
      `${BULLS} won, The score is 2–0`,
      'Draw, The score is 2–0',
    ]);
  });

  it('a level tally with no draws leaves both off, with why', async () => {
    const seed = { ...NO_DRAWS, events: [START, scored('first', 1), scored('second', 1)] };
    await open(seed);
    expect(choices().map(off)).toEqual([true, true]);
    for (const one of choices())
      expect(within(one).getByText('Level · this match needs a winner')).toBeTruthy();
  });

  it('a knockout that takes no draw: it is not recorded, the pad says why, and a winner is', async () => {
    const app = await open(LIVE, 'en', ({ scoring }) => scoring.bracket(true));
    await press(app, 'Draw');
    await press(app, 'Record');
    await pass(app, 2000);
    expect(screen.getByTestId('refusal').textContent).toBe('This match needs a winner');
    expect(await sent(app, LIVE)).toEqual([]);
    await press(app, `${BULLS} won`);
    await press(app, 'Record');
    expect(await sent(app, LIVE)).toEqual([won(AWAY_ENTRANT)]);
  });
});

describe('the frame', () => {
  it('the start: the rules in this match’s words, no question, Start match ready, no last tap', async () => {
    const seed = teamsSeed({ cfg: WIN_LOSS_NO_DRAWS_CFG });
    const app = await open(seed);
    const start = within(screen.getByTestId('start-screen'));
    expect(start.getByText(say('scoring.generic.rules.winLoss'))).toBeTruthy();
    expect(start.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByTestId('last-tap')).toBeNull();
    await press(app, say('scoring.start.confirm'));
    expect(await sent(app, seed)).toEqual([START]);
    expect(choices().map(off)).toEqual([false, false]);
  });

  it('“No result yet” is heard, never drawn; the line says Match started', async () => {
    await open(LIVE);
    expect(screen.getByTestId('tally').getAttribute('aria-label')).toBe('No result yet');
    expect(screen.getByTestId('pad-content').textContent).not.toContain('No result yet');
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe('Match started');
    expect(screenIsHeld(holds)).toBe(true);
  });

  it('the match over: the card for the bar, the choices off in one scroll, and Undo counting back to the question', async () => {
    const app = await open(LIVE);
    expect(screen.queryByTestId('pad-body-scroll')).toBeNull();
    await press(app, `${RAIDERS} won`);
    await press(app, 'Record');
    const scroll = within(screen.getByTestId('pad-body-scroll'));
    expect(scroll.getByTestId('pad-card-countdown').textContent).toMatch(/4\d/);
    expect(screen.queryByTestId('generic-bar')).toBeNull();
    expect(declaredStyle(scroll.getByTestId('generic-board'), 'flex-grow')).toBe('');
    expect(choices().map(off)).toEqual([true, true, true]);
    expect(names()).toEqual([`${RAIDERS} won`, `${BULLS} won`, 'Draw']);
    await press(app, 'Undo');
    expect(screen.getByTestId('generic-bar')).toBeTruthy();
    expect(choices().map(off)).toEqual([false, false, false]);
  });

  it('History names the result', async () => {
    const app = await open(LIVE);
    const hidden = () => screen.getByTestId('pad-content').getAttribute('aria-hidden') === 'true';
    await press(app, 'Draw');
    expect(hidden()).toBe(true);
    await press(app, 'Record');
    expect(hidden()).toBe(false);
    await press(app, 'History');
    const rows = within(screen.getByTestId('history')).getAllByTestId('history-row');
    expect(rows.map((row) => row.getAttribute('aria-label')!.split(', ')[0])).toEqual([
      'Draw',
      'Match started',
    ]);
  });

  it('a result recorded elsewhere while this phone was offline: the question stands over the pad', async () => {
    const app = await open(LIVE);
    app.scoring.goOffline(true);
    await press(app, 'Draw');
    await press(app, 'Record');
    await pass(app, 5000);
    const theirs = won(HOME_ENTRANT);
    app.scoring.addOtherScorerEvent(theirs.type, theirs.payload);
    app.scoring.goOffline(false);
    act(() => app.realtime.ping());
    await pass(app, 2000);
    await press(app, 'Discard them');
    await press(app, 'Discard');
    await pass(app, 2000);
    expect(await sent(app, LIVE)).toEqual([theirs]);
    expect(within(screen.getByTestId('pad-card')).getByText(`${RAIDERS} won`)).toBeTruthy();
  });
});

/** The organiser finalised it with play still open on the ledger: only the bootstrap's status says so. */
function finalised({ scoring }: FakePorts) {
  const { bootstrap } = scoring;
  scoring.bootstrap = async (...asked) => {
    const answer = await bootstrap(...asked);
    if (answer.kind !== 'ok') return answer;
    return { kind: 'ok', bootstrap: { ...answer.bootstrap, status: 'finalized' } };
  };
}

it('a view-only card: every choice is off with no note, a tap opens nothing, and the screen may sleep', async () => {
  const app = await open(LIVE, 'en', finalised);
  expect(within(screen.getByTestId('pad-card')).getByText('View only')).toBeTruthy();
  expect(choices().map(off)).toEqual([true, true, true]);
  expect(names()).toEqual([`${RAIDERS} won`, `${BULLS} won`, 'Draw']);
  later(app);
  act(() => fireEvent.click(choices()[0]!));
  await flush(400);
  expect(screen.queryByTestId('step-sheet')).toBeNull();
  expect(screenIsHeld(holds)).toBe(false);
});
