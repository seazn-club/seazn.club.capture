import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE, playedTo, scored, START } from '@/hooks/useGenericMatch.testkit';
import { SCORE_NO_DRAWS_CFG, teamsSeed } from '@/services/fakeGenericPad';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import type { FakePorts } from '../../../test/fakePorts';
import { screenIsHeld, type HoldLog } from '../../../test/heldScreen';
import { layOut } from '../../../test/layOut';
import {
  column,
  elsewhere,
  later,
  open,
  pass,
  press,
  say,
  sent,
  type Side,
} from '../../../test/periodPadScreen';
import { edgeOf, fillOf } from '../../../test/pressState';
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

// S2-10 plan Task 9: the score pad in play (design §6.2, the approved mockup's screen 2), on the fake server with the real
// runner, queue, sender and fold under it. How a match ends is GenericPadScreen.ending.test.tsx's. Each test reads what the
// scorer sees, written by hand. Colours as drawn, a press's feedback, the fit of real text and TalkBack are the device's.

const RAIDERS = 'Northgate Raiders';
const BULLS = 'Riverside Bulls';
const SIDES: readonly Side[] = ['first', 'second'];

const buttons = (side: Side) => within(column(side)).getAllByRole('button');
const names = (side: Side) => buttons(side).map((one) => one.getAttribute('aria-label'));
const scoreShown = (side: Side) => within(column(side)).getByTestId('column-value').textContent;
const off = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
const bar = () => screen.queryByTestId('generic-bar');
const barLines = () => [...bar()!.children].map((line) => line.textContent);
const sentence = () => screen.getByTestId('last-tap-sentence').textContent;

/** What a scorer reads and hears in each language, written out from the glossary's words. */
const WORDS = {
  en: {
    bar: ['In play', 'Running score · Draws allowed'],
    noDraws: 'Running score · No draws',
    first: [1, 2, 3, 5].map((n) => `Add ${n}, ${RAIDERS}, 24`),
    second: [1, 2, 3, 5].map((n) => `Add ${n}, ${BULLS}, 21`),
  },
  fr: {
    bar: ['En cours', 'Score cumulé · Nuls autorisés'],
    noDraws: 'Score cumulé · Pas de match nul',
    first: [1, 2, 3, 5].map((n) => `Ajouter ${n}, ${RAIDERS}, 24`),
    second: [1, 2, 3, 5].map((n) => `Ajouter ${n}, ${BULLS}, 21`),
  },
  nl: {
    bar: ['Bezig', 'Lopende stand · Gelijkspel toegestaan'],
    noDraws: 'Lopende stand · Geen gelijkspel',
    first: [1, 2, 3, 5].map((n) => `${n} toevoegen, ${RAIDERS}, 24`),
    second: [1, 2, 3, 5].map((n) => `${n} toevoegen, ${BULLS}, 21`),
  },
} as const;

describe.each(['en', 'fr', 'nl'] as const)('the score pad in %s', (lang) => {
  const words = WORDS[lang];

  it('the bar: In play over how the match is recorded, heard as one', async () => {
    await open(LIVE, lang);
    expect(barLines()).toEqual(words.bar);
    expect(bar()!.getAttribute('aria-label')).toBe(words.bar.join(', '));
  });

  it('a match with no draws says so in the bar', async () => {
    await open(playedTo(24, 21, SCORE_NO_DRAWS_CFG), lang);
    expect(barLines()[1]).toBe(words.noDraws);
  });

  it('each side: its name, its score over +1, the keys +2, +3 and +5, and a spoken name for each', async () => {
    await open(LIVE, lang);
    expect(within(column('first')).getByText(RAIDERS)).toBeTruthy();
    expect(within(column('second')).getByText(BULLS)).toBeTruthy();
    for (const [side, score] of [
      ['first', '24'],
      ['second', '21'],
    ] as const) {
      expect(buttons(side).map((one) => one.textContent)).toEqual([`${score}+1`, '+2', '+3', '+5']);
      expect(names(side)).toEqual(words[side]);
    }
  });

  it('each square and key adds its own points to its own side', async () => {
    const app = await open(LIVE, lang);
    for (const side of SIDES)
      for (const at of [0, 1, 2, 3]) {
        later(app);
        act(() => fireEvent.click(buttons(side)[at]!));
        await flush(400);
      }
    expect(await sent(app, LIVE)).toEqual(
      SIDES.flatMap((side) => [1, 2, 3, 5].map((points) => scored(side, points))),
    );
    expect(SIDES.map(scoreShown)).toEqual(['35', '32']);
    expect(sentence()).toBe(`+5 · ${BULLS} · 35–32`);
  });
});

describe('a touch', () => {
  it('the same key twice at once counts once and says so; another key at once counts too', async () => {
    const app = await open(LIVE);
    later(app);
    for (const at of [2, 2, 1]) act(() => fireEvent.click(buttons('first')[at]!));
    await flush(400);
    expect(await sent(app, LIVE)).toEqual([scored('first', 3), scored('first', 2)]);
    expect(scoreShown('first')).toBe('29');
  });

  it('Undo takes the last point back, then waits 3 s', async () => {
    const app = await open(LIVE);
    await press(app, `Add 3, ${RAIDERS}, 24`);
    await press(app, 'Undo');
    expect(scoreShown('first')).toBe('24');
    expect(sentence()).toBe(`Undone · +3 · ${RAIDERS}`);
    expect(screen.getByTestId('undo-countdown').textContent).toBe('UNDO (3s)');
  });
});

describe('the board', () => {
  it('the square is the one lime plate of a side; its keys are outlined', async () => {
    await open(LIVE);
    const [square, two] = buttons('first');
    expect(getComputedStyle(square!).backgroundColor).toBe(fillOf(colour.lime));
    expect(getComputedStyle(two!).borderTopColor).toBe(edgeOf(colour.ink3));
  });

  it('draws no strip, no marks’ row and no note under a side', async () => {
    await open(LIVE);
    expect(screen.queryByTestId('pad-strip')).toBeNull();
    expect(screen.queryByTestId('column-marks-room')).toBeNull();
    expect(screen.queryByTestId('column-note-room')).toBeNull();
    expect(screen.getByTestId('tally').textContent).toBe('');
  });

  it('a board too short for two lines of name sets it on one; one with the room does not', async () => {
    await open(LIVE);
    const nameRoom = () => declaredStyle(within(column('first')).getByText(RAIDERS), 'min-height');
    layOut(screen.getByTestId('generic-board'), { width: 288, height: 309 });
    expect(nameRoom()).toBe('30px');
    layOut(screen.getByTestId('generic-board'), { width: 288, height: 310 });
    expect(nameRoom()).toBe('60px');
  });

  it('keeps the screen on while the pad takes taps', async () => {
    await open(LIVE);
    expect(screenIsHeld(holds)).toBe(true);
  });
});

describe('the start', () => {
  it.each([
    ['en', ['Result', 'By score', 'Draw', 'Not allowed']],
    ['fr', ['Résultat', 'Au score', 'Match nul', 'Non autorisé']],
    ['nl', ['Uitslag', 'Op score', 'Gelijkspel', 'Niet toegestaan']],
  ] as const)('%s: the rules, no question, and Start match ready at once', async (lang, rules) => {
    const seed = teamsSeed({ cfg: SCORE_NO_DRAWS_CFG });
    const app = await open(seed, lang);
    const start = within(screen.getByTestId('start-screen'));
    for (const word of rules) expect(start.getAllByText(word).length, word).toBeGreaterThan(0);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(start.queryByText(say('scoring.generic.start.ask'))).toBeNull();
    const button = start.getByRole('button', { name: say('scoring.start.confirm') });
    expect(off(button)).toBe(false);
    // On screen under what scrolls, never in it.
    expect(within(screen.getByTestId('start-scroll')).queryByRole('button')).toBeNull();
    await press(app, say('scoring.start.confirm'));
    expect(await sent(app, seed)).toEqual([START]);
    expect(SIDES.map(scoreShown)).toEqual(['0', '0']);
    expect(sentence()).toBe(say('scoring.generic.last.start'));
  });

  it('draws no score and no last tap of a point another scorer wrote before the start; both show after it', async () => {
    const seed = teamsSeed({ events: [scored('first', 47)] });
    const app = await open(seed);
    expect(screen.queryByTestId('generic-board')).toBeNull();
    expect(screen.queryByTestId('last-tap')).toBeNull();
    expect(screen.getByTestId('pad-content').textContent).not.toContain('47');
    expect(screen.getByTestId('tally').getAttribute('aria-label')).not.toContain('47');
    await press(app, say('scoring.start.confirm'));
    expect(SIDES.map(scoreShown)).toEqual(['47', '0']);
  });
});

describe('the sheets over it', () => {
  it('Match details shows the rules; History its rows, a long sentence never cut; the pad is hidden meanwhile', async () => {
    const app = await open(LIVE);
    const hidden = () => screen.getByTestId('pad-content').getAttribute('aria-hidden') === 'true';
    expect(hidden()).toBe(false);
    await press(app, 'Match details');
    expect(screen.getByText('By score')).toBeTruthy();
    expect(hidden()).toBe(true);
    await press(app, 'Close');
    await press(app, 'History');
    const history = within(screen.getByTestId('history'));
    expect(history.getByText('Match')).toBeTruthy();
    const row = history.getByText(`+21 · ${BULLS} · 24–21`);
    expect(declaredStyle(row, '-webkit-line-clamp')).toBe('');
    await press(app, 'Close');
    expect(hidden()).toBe(false);
  });

  it('a point added elsewhere while this phone was offline: the question, and Discard asks again', async () => {
    const app = await open(LIVE);
    app.scoring.goOffline(true);
    await press(app, `Add 3, ${RAIDERS}, 24`);
    await pass(app, 5000);
    const theirs = scored('second', 2);
    app.scoring.addOtherScorerEvent(theirs.type, theirs.payload);
    app.scoring.goOffline(false);
    act(() => app.realtime.ping());
    await pass(app, 2000);
    expect(screen.getByText('1 score added elsewhere before your taps were sent')).toBeTruthy();
    await press(app, 'Discard them');
    await press(app, 'Discard');
    await pass(app, 2000);
    expect(await sent(app, LIVE)).toEqual([theirs]);
    expect(SIDES.map(scoreShown)).toEqual(['24', '23']);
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

it('a view-only card: every square and key is off, a tap sends nothing, and the screen may sleep', async () => {
  const app = await open(LIVE, 'en', finalised);
  expect(within(screen.getByTestId('pad-card')).getByText('View only')).toBeTruthy();
  for (const side of SIDES) {
    expect(buttons(side).map(off)).toEqual([true, true, true, true]);
    later(app);
    act(() => fireEvent.click(buttons(side)[1]!));
  }
  await flush(400);
  expect(await sent(app, LIVE)).toEqual([]);
  expect(screenIsHeld(holds)).toBe(false);
});

it('another scorer’s point shows on the square, its keys saying the new score', async () => {
  const app = await open(LIVE);
  await elsewhere(app, scored('second', 5));
  expect(names('second')[3]).toBe(`Add 5, ${BULLS}, 26`);
});
