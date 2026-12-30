import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENDED, LIVE, playedTo, scored, START } from '@/hooks/useGenericMatch.testkit';
import { SCORE_NO_DRAWS_CFG, teamsSeed } from '@/services/fakeGenericPad';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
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
import { pressIn, pressOut } from '../../../test/press';
import { edgeOf, unpaintedFill } from '../../../test/pressState';
import { backgroundAndBack, flush } from '../../../test/routedApp';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// S2-10 plan Task 9: how a scored match ends on the pad (design §6.3, §6.4): End match and its 3 s hold through the real
// button (`useHold`), More, the typed final score, and the card. What is in play is GenericPadScreen.test.tsx's. The fill's
// motion, the number pad and the press feel are the device check's.

const RAIDERS = 'Northgate Raiders';
const BULLS = 'Riverside Bulls';
const SIDES: readonly Side[] = ['first', 'second'];
const FRESH = teamsSeed({ events: [START] });
const LEVEL = playedTo(30, 30, SCORE_NO_DRAWS_CFG);
const LANGS = ['en', 'fr', 'nl'] as const;

const buttons = (side: Side) => within(column(side)).getAllByRole('button');
const off = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
const tools = () => within(screen.getByTestId('tool-row')).getAllByRole('button');
const endTool = () => tools()[0]!;
const note = () => screen.getByTestId('tool-note').textContent;
const sheetRows = () => within(screen.getByTestId('step-options')).getAllByRole('button');
const refusal = () => screen.queryByTestId('refusal')?.textContent ?? null;

/** End match held for `ms`, then let go; `during` happens under the finger. */
async function hold(app: Parameters<typeof later>[0], ms: number, during?: () => Promise<void>) {
  later(app);
  pressIn(endTool());
  await during?.();
  await flush(ms);
  later(app, 3);
  pressOut(endTool());
  await flush(400);
}

describe.each(LANGS)('End match in %s', (lang) => {
  const label = () => say('scoring.generic.tool.end');
  const held = () => say('scoring.generic.hold.name', { label: label() });

  it.each([
    ['before a point', FRESH, 'scoring.generic.end.noPoints'],
    ['level with no draws', LEVEL, 'scoring.generic.end.level'],
  ] as const)('%s it is off, its reason under it and in its name', async (_when, seed, key) => {
    await open(seed, lang);
    expect(off(endTool())).toBe(true);
    expect(note()).toBe(say(key));
    expect(endTool().getAttribute('aria-label')).toBe(`${held()}, ${say(key)}`);
  });

  it('with a score it is on, and says how it is used', async () => {
    await open(LIVE, lang);
    expect(tools().map(off)).toEqual([false, false]);
    expect(endTool().textContent).toBe(label());
    expect(endTool().getAttribute('aria-label')).toBe(held());
    expect(note()).toBe(say('scoring.generic.hold.note'));
  });
});

describe('End match as drawn', () => {
  // The fill is cream at 35% (`HoldFill`): it shows on night and is lost on a lime plate (review I1).
  const held = () => screen.getByTestId('hold-fill').dataset.holding;

  it('is an outline with full ink, never a lime plate, the fill in it', async () => {
    await open(LIVE);
    const { backgroundColor, borderTopColor } = getComputedStyle(endTool());
    expect(backgroundColor).toBe(unpaintedFill());
    expect(borderTopColor).toBe(edgeOf(colour.ink3));
    expect(getComputedStyle(within(endTool()).getByText('End match')).color).toBe(
      edgeOf(colour.ink),
    );
    expect(held()).toBe('false');
    pressIn(endTool());
    expect(held()).toBe('true');
    pressOut(endTool());
    expect(held()).toBe('false');
  });
});

describe('the hold', () => {
  it.each([2000, 3000])(
    'the app sent to the background %s ms into it: nothing is sent, and a new hold ends the match',
    async (ms) => {
      const app = await open(LIVE);
      await hold(app, 3000 - ms, async () => {
        await flush(ms);
        await backgroundAndBack(app);
      });
      expect(await sent(app, LIVE)).toEqual([]);
      await hold(app, 3000);
      expect(await sent(app, LIVE)).toEqual([ENDED]);
    },
  );

  it.each([2000, 3000])('the pad left %s ms into it: nothing is sent', async (ms) => {
    const app = await open(LIVE);
    later(app);
    pressIn(endTool());
    await flush(ms);
    await press(app, 'Home');
    expect(screen.queryByTestId('pad-content')).toBeNull();
    await flush(3000);
    // The key comes up once its button has gone.
    act(() => fireEvent.keyUp(document.body, { key: 'Enter' }));
    await flush(400);
    expect(await sent(app, LIVE)).toEqual([]);
  });

  it('3 s ends the match once; the letting go acts, and nothing of the board’s score is sent', async () => {
    const app = await open(LIVE);
    later(app);
    pressIn(endTool());
    await flush(3000);
    expect(await sent(app, LIVE)).toEqual([]);
    later(app, 3);
    pressOut(endTool());
    await flush(400);
    expect(await sent(app, LIVE)).toEqual([ENDED]);
  });

  it('2 s, or a tap, ends nothing', async () => {
    const app = await open(LIVE);
    await hold(app, 2000);
    await press(app, 'Hold for End match');
    await flush(3000);
    expect(await sent(app, LIVE)).toEqual([]);
    expect(screen.queryByTestId('pad-card')).toBeNull();
  });

  it('a score that moves under the finger: nothing is recorded, the pad says so, and a second hold ends it', async () => {
    const app = await open(LIVE);
    const theirs = scored('second', 3);
    await hold(app, 3000, () => elsewhere(app, theirs));
    expect(refusal()).toBe('Score changed · hold again');
    expect(screen.queryByTestId('pad-card')).toBeNull();
    expect(await sent(app, LIVE)).toEqual([theirs]);
    await hold(app, 3000);
    expect(await sent(app, LIVE)).toEqual([theirs, ENDED]);
    // Level at 24–24, and a draw stands here.
    expect(within(screen.getByTestId('pad-card')).getByText('Draw 24–24')).toBeTruthy();
  });

  it('a deciding point turns a level End match on', async () => {
    const app = await open(LEVEL);
    await press(app, `Add 1, ${BULLS}, 30`);
    expect(off(endTool())).toBe(false);
    expect(note()).toBe('Hold 3 s');
  });

  it('a knockout the server names: No draws, and a level End match is off, with why', async () => {
    await open(playedTo(30, 30), 'en', ({ scoring }) => scoring.bracket(true, true));
    expect(screen.getByText('Running score · No draws')).toBeTruthy();
    expect(off(endTool())).toBe(true);
    expect(note()).toBe(say('scoring.generic.end.level'));
  });

  it('a knockout the config does not know of: the level result is not recorded, and the pad says why', async () => {
    const app = await open(playedTo(30, 30), 'en', ({ scoring }) => scoring.bracket(true));
    await hold(app, 3000);
    await pass(app, 2000);
    expect(refusal()).toBe('This match needs a winner');
    expect(await sent(app, playedTo(30, 30))).toEqual([]);
    expect(off(endTool())).toBe(false);
  });
});

describe.each(LANGS)('More in %s', (lang) => {
  it('takes a point off a side; one with none has its row off, with why', async () => {
    const seed = teamsSeed({ events: [START, scored('second', 2)] });
    const app = await open(seed, lang);
    await press(app, say('scoring.generic.tool.more'));
    const takeOff = (team: string) => say('scoring.generic.sheet.takeOff', { team });
    expect(sheetRows().map(off)).toEqual([true, false, false]);
    expect(sheetRows().map((row) => row.textContent)).toEqual([
      `${takeOff(RAIDERS)}${say('scoring.generic.sheet.nothingOff')}`,
      takeOff(BULLS),
      say('scoring.generic.sheet.final'),
    ]);
    later(app);
    act(() => fireEvent.click(sheetRows()[1]!));
    await flush(400);
    expect(await sent(app, seed)).toEqual([scored('second', -1)]);
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe(`−1 · ${BULLS} · 0–1`);
  });

  it('Enter final score: the fields are the teams’ and start at the tally; level is refused, a winner is saved', async () => {
    const seed = playedTo(3, 2, SCORE_NO_DRAWS_CFG);
    const app = await open(seed, lang);
    await press(app, say('scoring.generic.tool.more'));
    await press(app, say('scoring.generic.sheet.final'));
    expect(screen.getByText(say('scoring.generic.final.title'))).toBeTruthy();
    const field = (name: string) =>
      within(screen.getByTestId('score-sheet')).getByLabelText<HTMLInputElement>(name);
    expect([RAIDERS, BULLS].map((name) => field(name).value)).toEqual(['3', '2']);
    const save = () => screen.getByRole('button', { name: say('scoring.generic.final.save') });
    const type = (name: string, value: string) =>
      act(() => fireEvent.change(field(name), { target: { value } }));
    type(BULLS, '3');
    expect(off(save())).toBe(true);
    expect(screen.getByTestId('score-refusal').textContent).toBe(
      say('scoring.generic.final.level'),
    );
    type(RAIDERS, '4');
    expect(off(save())).toBe(false);
    expect(screen.getByTestId('score-refusal').textContent).toBe('');
    // Over the engine's bound, and no number at all.
    type(RAIDERS, '501');
    expect(off(save())).toBe(true);
    type(RAIDERS, '');
    expect(off(save())).toBe(true);
    type(RAIDERS, '4');
    await press(app, say('scoring.generic.final.save'));
    expect(await sent(app, seed)).toEqual([
      { type: 'generic.result', payload: { p1Score: 4, p2Score: 3 } },
    ]);
    expect(
      within(screen.getByTestId('pad-card')).getByText(
        say('scoring.generic.result.won', { team: RAIDERS, score: '4–3' }),
      ),
    ).toBeTruthy();
  });
});

describe('the sheets', () => {
  it('Cancel on More and on the final score closes with nothing sent; a 0–0 is saved where a draw stands', async () => {
    const app = await open(FRESH);
    await press(app, 'More');
    await press(app, 'Cancel');
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    await press(app, 'More');
    await press(app, 'Enter final score');
    await press(app, 'Cancel');
    expect(screen.queryByTestId('score-sheet')).toBeNull();
    expect(await sent(app, FRESH)).toEqual([]);
    await press(app, 'More');
    await press(app, 'Enter final score');
    await press(app, 'Save result');
    expect(await sent(app, FRESH)).toEqual([
      { type: 'generic.result', payload: { p1Score: 0, p2Score: 0 } },
    ]);
  });
});

describe('the match over', () => {
  const OVER = playedTo(31, 27);

  it('the card stands in the bar’s place, then both columns whole and off, in one scroll', async () => {
    await open({ ...OVER, events: [...OVER.events, ENDED] });
    const scroll = within(screen.getByTestId('pad-body-scroll'));
    const card = scroll.getByTestId('pad-card');
    expect(within(card).getByText(`${RAIDERS} won 31–27`)).toBeTruthy();
    expect(screen.queryByTestId('generic-bar')).toBeNull();
    const board = scroll.getByTestId('generic-board');
    expect(card.compareDocumentPosition(board)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(declaredStyle(board, 'flex-grow')).toBe('');
    // However short it is laid out, it keeps the full tier: it scrolls.
    layOut(board, { width: 288, height: 238 });
    expect(declaredStyle(within(column('first')).getByText(RAIDERS), 'min-height')).toBe('60px');
    for (const side of SIDES) {
      expect(declaredStyle(column(side), 'max-height')).toBe('');
      expect(buttons(side).map(off)).toEqual([true, true, true, true]);
    }
    expect(
      SIDES.map((side) => within(column(side)).getByTestId('column-value').textContent),
    ).toEqual(['31', '27']);
    expect(screen.queryByTestId('tool-note')).toBeNull();
  });

  it('this phone’s own End counts Undo down on the card; Undo brings the pad back with its tally', async () => {
    const app = await open(OVER);
    expect(screen.queryByTestId('pad-body-scroll')).toBeNull();
    expect(declaredStyle(column('first'), 'max-height')).toBe('100%');
    await hold(app, 3000);
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe('Match ended · 31–27');
    const left = () =>
      Number(/\d+/.exec(screen.getByTestId('pad-card-countdown').textContent!)![0]);
    const before = left();
    expect(before).toBeGreaterThan(40);
    await pass(app, 3000);
    expect(left()).toBe(before - 3);
    await press(app, 'Undo');
    expect(screen.queryByTestId('pad-card')).toBeNull();
    expect(screen.getByTestId('generic-bar')).toBeTruthy();
    expect(buttons('first')[0]!.getAttribute('aria-label')).toBe(`Add 1, ${RAIDERS}, 31`);
    expect(off(endTool())).toBe(false);
  });
});
