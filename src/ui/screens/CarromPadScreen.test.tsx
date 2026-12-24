import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWAY_ENTRANT, HOME_ENTRANT, singlesSeed } from '@/services/fakeCarromPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';
import { colour } from '@/ui/theme/tokens';
import { declaredStyle } from '../../../test/declaredStyle';
import type { FakePorts } from '../../../test/fakePorts';
import { layOut } from '../../../test/layOut';
import {
  column,
  later,
  open,
  pass,
  press,
  say,
  sent,
  type Side,
} from '../../../test/periodPadScreen';
import { edgeOf } from '../../../test/pressState';
import { flush } from '../../../test/routedApp';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// S2-9 plan Task 9: the carrom pad (design §6, the approved mockup), on the fake server with the real runner, queue, sender
// and fold under it. Each test reads what the scorer sees; copy is the dictionary's, names are the fake's, and scores are
// written by hand from Club 29's rules. Colours as drawn, a press's feedback, the fit of real text and TalkBack are the
// device check's.

const MEENA = 'Meena Arora';
const RAVI = 'Ravi Anand';

const toss = (entrant: string): FakeSeedEvent => ({
  type: 'carrom.toss',
  payload: { firstBreak: entrant },
});
const START: FakeSeedEvent = { type: 'core.start', payload: {} };
const boardOf = (winner: string, opponentCoinsLeft: number, queenTo?: string): FakeSeedEvent => ({
  type: 'carrom.board.summary',
  payload: { winner, opponentCoinsLeft, ...(queenTo === undefined ? {} : { queenTo }) },
});
const queened = boardOf(HOME_ENTRANT, 9, HOME_ENTRANT);
/** Meena's game in three boards: 14, 28, 29. Meena breaks first, so Ravi breaks game 2's first board and its third. */
const GAME_ONE = [toss(HOME_ENTRANT), START, queened, queened, boardOf(HOME_ENTRANT, 1)];
const FRESH = singlesSeed({ events: [toss(HOME_ENTRANT), START] });
/** The mockup's pad: game 2, board 3, 8–2, a game to Meena, Ravi to break. */
const MOCKUP = singlesSeed({
  events: [...GAME_ONE, boardOf(HOME_ENTRANT, 3, HOME_ENTRANT), boardOf(AWAY_ENTRANT, 2)],
});
/** Two boards short of the match: 1–0 in games, 14–0 in game 2. */
const NEARLY = singlesSeed({ events: [...GAME_ONE, queened] });
const WON = singlesSeed({ events: [...GAME_ONE, queened, queened, boardOf(HOME_ENTRANT, 1)] });

const square = (side: Side) => within(column(side)).getByTestId('goal-square');
/** The square's drawn lines, top to bottom. */
const drawn = (side: Side) => [...square(side).children].map((line) => line.textContent);
const breakRow = (side: Side) => within(column(side)).getByTestId('carrom-break');
const off = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
const sheetRows = () => within(screen.getByTestId('step-options')).getAllByRole('button');
const bar = () => screen.queryByTestId('carrom-bar');

/** What a scorer hears and reads in each language, written out from the glossary's words. */
const WORDS = {
  en: {
    bar: ['Game 2 · Board 3', 'Best of 3 · First to 29'],
    said: ['Won board, Meena Arora, 8 points, 1 game', 'Won board, Ravi Anand, 2 points, 0 games'],
    mark: 'Break',
    notes: ['Meena Arora+5 · board scores 8', 'Ravi Anandboard scores 3', 'Nobodyboard scores 3'],
  },
  fr: {
    bar: ['Manche 2 · Plateau 3', 'Au meilleur des 3 · Premier à 29'],
    said: [
      'Plateau gagné, Meena Arora, 8 points, 1 manche',
      'Plateau gagné, Ravi Anand, 2 points, 0 manche',
    ],
    mark: 'Casse',
    notes: [
      'Meena Arora+5 · le plateau vaut 8',
      'Ravi Anandle plateau vaut 3',
      'Personnele plateau vaut 3',
    ],
  },
  nl: {
    bar: ['Partij 2 · Bord 3', 'Best of 3 · Eerst naar 29'],
    said: [
      'Bordwinst, Meena Arora, 8 punten, 1 partij',
      'Bordwinst, Ravi Anand, 2 punten, 0 partijen',
    ],
    mark: 'Breakt',
    notes: [
      'Meena Arora+5 · bord telt voor 8',
      'Ravi Anandbord telt voor 3',
      'Niemandbord telt voor 3',
    ],
  },
} as const;

describe.each(['en', 'fr', 'nl'] as const)('the pad in %s', (lang) => {
  const words = WORDS[lang];

  it('the bar: the place over the format, heard as one', async () => {
    await open(MOCKUP, lang);
    expect([...bar()!.children].map((line) => line.textContent)).toEqual(words.bar);
    expect(bar()!.getAttribute('aria-label')).toBe(words.bar.join(', '));
  });

  it('the two squares: the score, the games won in brackets, the word, and one spoken name each', async () => {
    await open(MOCKUP, lang);
    const word = say('scoring.carrom.column.won');
    expect([drawn('first'), drawn('second')]).toEqual([
      ['8', '(1)', word],
      ['2', '(0)', word],
    ]);
    expect(
      [square('first'), square('second')].map((one) => one.getAttribute('aria-label')),
    ).toEqual(words.said);
    expect(within(column('first')).getByText(MEENA)).toBeTruthy();
    expect(within(column('second')).getByText(RAVI)).toBeTruthy();
  });

  it('the Break mark is on the side whose break it is, its row as tall on both', async () => {
    await open(MOCKUP, lang);
    expect([breakRow('first').textContent, breakRow('second').textContent]).toEqual([
      '',
      words.mark,
    ]);
    expect(
      [breakRow('first'), breakRow('second')].map((row) => declaredStyle(row, 'height')),
    ).toEqual(['18px', '18px']);
  });

  it('a board in three taps: the square, the coins, the queen with what each row comes to', async () => {
    const app = await open(FRESH, lang);
    await press(app, square('first').getAttribute('aria-label')!);
    const team = { team: MEENA };
    expect(screen.getByText(say('scoring.carrom.sheet.boardTo', team))).toBeTruthy();
    expect(screen.getByTestId('number-keys-sheet').textContent).toContain(
      say('scoring.carrom.sheet.coinsLeft', { team: RAVI }),
    );
    await press(app, '3', screen.getByTestId('number-keys'));
    expect(screen.getByTestId('step-sheet').textContent).toContain(
      say('scoring.carrom.sheet.whoQueen'),
    );
    expect(
      screen.getByText(say('scoring.carrom.sheet.boardCoins.other', { ...team, count: '3' })),
    ).toBeTruthy();
    expect(sheetRows().map((row) => row.textContent)).toEqual(words.notes);
    // At most 60% of the row, so a name keeps its share (carromFit.test.ts holds the numbers).
    const sideNote = within(sheetRows()[0]!).getByText(/^\+5/);
    expect(declaredStyle(sideNote, 'max-width')).toBe('60%');
    later(app);
    act(() => fireEvent.click(sheetRows()[0]!));
    await flush(400);
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(drawn('first')[0]).toBe('8');
    expect(await sent(app, FRESH)).toEqual([boardOf(HOME_ENTRANT, 3, HOME_ENTRANT)]);
  });

  it('More: a side at 0 has its deduct row greyed, with the reason', async () => {
    const app = await open(FRESH, lang);
    await press(app, say('scoring.carrom.tool.more'));
    expect(sheetRows().map(off)).toEqual([false, false, true, true]);
    const nothing = say('scoring.carrom.sheet.nothingOff');
    expect(sheetRows().map((row) => row.textContent!.endsWith(nothing))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
});

describe('the bar', () => {
  it('a level game past its last board is on an extra board, and a match of one game says so', async () => {
    const cfg = { gameTo: 29, queenPoints: 5, queenCapAt: 24, maxBoards: 2, bestOf: 1 };
    await open(
      singlesSeed({
        cfg,
        events: [toss(HOME_ENTRANT), START, boardOf(HOME_ENTRANT, 4), boardOf(AWAY_ENTRANT, 4)],
      }),
    );
    expect([...bar()!.children].map((line) => line.textContent)).toEqual([
      'Game 1 · Extra board',
      'One game · First to 29',
    ]);
    // The third board of the game is its opener's again, extra or not (ruling 313).
    expect([breakRow('first').textContent, breakRow('second').textContent]).toEqual(['Break', '']);
  });

  it('is lime over lilac', async () => {
    await open(FRESH);
    const [place, format] = [...bar()!.children] as HTMLElement[];
    expect(getComputedStyle(place!).color).toBe(edgeOf(colour.lime));
    expect(getComputedStyle(format!).color).toBe(edgeOf(colour.ink3));
  });
});

describe('the Break mark', () => {
  it('is lime, its dot hidden from a screen reader', async () => {
    await open(MOCKUP);
    const [dot, word] = [...breakRow('second').children] as HTMLElement[];
    expect(dot!.getAttribute('aria-hidden')).toBe('true');
    expect(word!.textContent).toBe('Break');
    expect(getComputedStyle(word!).color).toBe(edgeOf(colour.lime));
  });

  it('goes to the other side with the next board', async () => {
    const app = await open(FRESH);
    expect(breakRow('first').textContent).toBe('Break');
    await press(app, 'Won board, Ravi Anand, 0 points, 0 games');
    await press(app, '4', screen.getByTestId('number-keys'));
    later(app);
    act(() => fireEvent.click(sheetRows()[2]!));
    await flush(400);
    expect([breakRow('first').textContent, breakRow('second').textContent]).toEqual(['', 'Break']);
    // The square tapped is the side whose board it was.
    expect([drawn('first')[0], drawn('second')[0]]).toEqual(['0', '4']);
  });
});

describe('the frame', () => {
  it('has no strip and draws no tally: each square carries its games', async () => {
    await open(MOCKUP);
    expect(screen.queryByTestId('pad-strip')).toBeNull();
    expect(screen.getByTestId('tally').textContent).toBe('');
  });

  it('a board too short for two lines of name sets it on one; one with the room does not', async () => {
    await open(MOCKUP);
    const nameRoom = () => declaredStyle(within(column('first')).getByText(MEENA), 'min-height');
    expect(nameRoom()).toBe('60px');
    layOut(screen.getByTestId('carrom-board'), { width: 288, height: 301 });
    expect(nameRoom()).toBe('30px');
    layOut(screen.getByTestId('carrom-board'), { width: 288, height: 302 });
    expect(nameRoom()).toBe('60px');
  });
});

describe('the sheets', () => {
  it('two touches on a coin key pick no queen row: nothing is sent', async () => {
    const app = await open(FRESH);
    await press(app, 'Won board, Meena Arora, 0 points, 0 games');
    later(app);
    act(() => fireEvent.click(screen.getByRole('button', { name: '3' })));
    act(() => fireEvent.click(sheetRows()[0]!));
    await flush(400);
    expect(sheetRows()).toHaveLength(3);
    expect(await sent(app, FRESH)).toEqual([]);
  });

  it('Cancel on the coins and on the queen closes with nothing sent', async () => {
    const app = await open(FRESH);
    await press(app, 'Won board, Meena Arora, 0 points, 0 games');
    await press(app, 'Cancel');
    expect(screen.queryByTestId('number-keys-sheet')).toBeNull();
    await press(app, 'Won board, Meena Arora, 0 points, 0 games');
    await press(app, '3');
    await press(app, 'Cancel');
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(await sent(app, FRESH)).toEqual([]);
  });

  it('hides the pad from a screen reader while it shows; Cancel on the second step closes it, never a step back', async () => {
    const app = await open(MOCKUP);
    const hidden = () => screen.getByTestId('pad-content').getAttribute('aria-hidden') === 'true';
    expect(hidden()).toBe(false);
    await press(app, 'More');
    expect(hidden()).toBe(true);
    await press(app, 'Add points · Meena Arora');
    expect(screen.getByTestId('number-keys-sheet')).toBeTruthy();
    await press(app, 'Cancel');
    expect(screen.queryByTestId('step-sheet')).toBeNull();
    expect(hidden()).toBe(false);
  });

  it('a board added elsewhere while this phone was offline: the question, and Discard asks again before it drops the tap', async () => {
    const app = await open(FRESH);
    app.scoring.goOffline(true);
    await press(app, 'Won board, Meena Arora, 0 points, 0 games');
    await press(app, '3');
    later(app);
    act(() => fireEvent.click(sheetRows()[2]!));
    await pass(app, 5000);
    const theirs = boardOf(AWAY_ENTRANT, 2);
    app.scoring.addOtherScorerEvent(theirs.type, theirs.payload);
    app.scoring.goOffline(false);
    act(() => app.realtime.ping());
    await pass(app, 2000);
    expect(screen.getByText('1 score added elsewhere before your taps were sent')).toBeTruthy();
    await press(app, 'Discard them');
    expect(screen.getByText('Discard your 1 tap?')).toBeTruthy();
    await press(app, 'Discard');
    expect(screen.queryByText('Discard your 1 tap?')).toBeNull();
    await pass(app, 2000);
    expect(await sent(app, FRESH)).toEqual([theirs]);
    expect([drawn('first')[0], drawn('second')[0]]).toEqual(['0', '2']);
  });

  it('a deduction: the row, the points on offer, then why', async () => {
    const app = await open(MOCKUP);
    await press(app, 'More');
    await press(app, 'Deduct points · Ravi Anand');
    const keys = within(screen.getByTestId('number-keys')).getAllByRole('button');
    expect(keys.map((key) => key.textContent)).toEqual(['1', '2']);
    await press(app, '1');
    expect(screen.getByText('Deduct 1 point · Ravi Anand')).toBeTruthy();
    expect(sheetRows().map((row) => row.textContent)).toEqual(['Due coins', 'Foul', 'Other']);
    await press(app, 'Foul');
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe('−1 · Ravi Anand · foul');
    expect(drawn('second')[0]).toBe('1');
  });

  it('an addition: 1 to the game’s target on offer, then why', async () => {
    const app = await open(MOCKUP);
    await press(app, 'More');
    await press(app, 'Add points · Ravi Anand');
    // Up to the game's target, 29.
    const added = within(screen.getByTestId('number-keys')).getAllByRole('button');
    expect(added.map((key) => key.textContent)).toEqual(
      Array.from({ length: 29 }, (_, at) => String(at + 1)),
    );
    await press(app, '3');
    expect(screen.getByText('Add 3 points · Ravi Anand')).toBeTruthy();
    await press(app, 'Due coins');
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe('+3 · Ravi Anand · due coins');
    expect(drawn('second')[0]).toBe('5');
  });

  it('Match details shows the rules; History its rows, a long sentence never cut', async () => {
    const app = await open(MOCKUP);
    await press(app, 'Match details');
    expect(screen.getByText('5 points, until 24')).toBeTruthy();
    await press(app, 'Close');
    await press(app, 'History');
    const history = within(screen.getByTestId('history'));
    expect(history.getByText('Game 2')).toBeTruthy();
    const sentence = history.getByText('Board · Meena Arora · 3 coins + queen · 8 points');
    expect(declaredStyle(sentence, '-webkit-line-clamp')).toBe('');
  });
});

describe('the start', () => {
  it('asks who breaks first; Start match waits for the pick, and sends the toss before the start', async () => {
    const seed = singlesSeed();
    const app = await open(seed);
    expect(screen.queryByTestId('carrom-board')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Who breaks first?' })).toBeTruthy();
    const start = () => screen.getByRole('button', { name: say('scoring.start.confirm') });
    expect(off(start())).toBe(true);
    later(app);
    act(() => fireEvent.click(screen.getByRole('radio', { name: RAVI })));
    await flush(400);
    expect(off(start())).toBe(false);
    await press(app, say('scoring.start.confirm'));
    expect(breakRow('second').textContent).toBe('Break');
    expect(await sent(app, seed)).toEqual([toss(AWAY_ENTRANT), START]);
  });

  it('a toss that stands is not asked again: its side has the mark, and Start match is ready', async () => {
    const seed = singlesSeed({ events: [toss(AWAY_ENTRANT)] });
    const app = await open(seed);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByTestId('start-side-second').getAttribute('aria-label')).toBe(
      'Ravi Anand, Break',
    );
    await press(app, say('scoring.start.confirm'));
    expect(await sent(app, seed)).toEqual([START]);
  });
});

describe('the match over', () => {
  it('the card stands in the bar’s place, then both squares whole, in one scroll', async () => {
    await open(WON);
    const scroll = within(screen.getByTestId('pad-body-scroll'));
    const card = scroll.getByTestId('pad-card');
    expect(within(card).getByText('Meena Arora won 2–0')).toBeTruthy();
    expect(bar()).toBeNull();
    const board = scroll.getByTestId('carrom-board');
    expect(card.compareDocumentPosition(board)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Their own height: nothing on the way down caps it or shares out the room's.
    expect(declaredStyle(board, 'flex-grow')).toBe('');
    for (const side of ['first', 'second'] as const)
      expect(declaredStyle(column(side), 'max-height')).toBe('');
  });

  it('keeps the full tier, however short the board is laid out', async () => {
    await open(WON);
    layOut(screen.getByTestId('carrom-board'), { width: 288, height: 238 });
    expect(declaredStyle(within(column('first')).getByText(MEENA), 'min-height')).toBe('60px');
  });

  it('the squares are off and keep the last game’s score and the games won; no side has the break', async () => {
    await open(WON);
    expect([drawn('first').slice(0, 2), drawn('second').slice(0, 2)]).toEqual([
      ['29', '(2)'],
      ['0', '(0)'],
    ]);
    expect([off(square('first')), off(square('second'))]).toEqual([true, true]);
    expect([breakRow('first').textContent, breakRow('second').textContent]).toEqual(['', '']);
  });

  it('this phone’s last board counts Undo down on the card; Undo brings the pad back, and waits 3 s before the next', async () => {
    const app = await open(NEARLY);
    expect(screen.queryByTestId('pad-body-scroll')).toBeNull();
    expect(declaredStyle(column('first'), 'max-height')).toBe('100%');
    // A board of this phone's before the last, so the second Undo has something to take back.
    await press(app, 'Won board, Meena Arora, 14 points, 1 game');
    await press(app, '9');
    later(app);
    act(() => fireEvent.click(sheetRows()[0]!));
    await flush(400);
    await press(app, 'Won board, Meena Arora, 28 points, 1 game');
    await press(app, '1');
    later(app);
    act(() => fireEvent.click(sheetRows()[2]!));
    await flush(400);
    expect(screen.getByTestId('last-tap-sentence').textContent).toBe(
      'Board · Meena Arora · 1 coin · 1 point · game and match',
    );
    const left = () =>
      Number(/\d+/.exec(screen.getByTestId('pad-card-countdown').textContent!)![0]);
    const before = left();
    expect(before).toBeGreaterThan(40);
    await pass(app, 3000);
    expect(left()).toBe(before - 3);
    await press(app, 'Undo');
    expect(screen.queryByTestId('pad-card')).toBeNull();
    expect([...bar()!.children][0]!.textContent).toBe('Game 2 · Board 3');
    expect(drawn('first').slice(0, 2)).toEqual(['28', '(1)']);
    const undo = () => screen.getByRole('button', { name: 'Undo' });
    expect(screen.getByTestId('undo-countdown').textContent).toBe('UNDO (3s)');
    expect(off(undo())).toBe(true);
    await pass(app, 3000);
    expect(screen.queryByTestId('undo-countdown')).toBeNull();
    expect(off(undo())).toBe(false);
    await press(app, 'Undo');
    expect(drawn('first').slice(0, 2)).toEqual(['14', '(1)']);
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

it('a view-only card stands over squares that are off, and a tap on one opens nothing', async () => {
  const app = await open(MOCKUP, 'en', finalised);
  expect(within(screen.getByTestId('pad-card')).getByText('View only')).toBeTruthy();
  expect([off(square('first')), off(square('second'))]).toEqual([true, true]);
  later(app);
  act(() => fireEvent.click(square('first')));
  await flush(400);
  expect(screen.queryByTestId('number-keys-sheet')).toBeNull();
});
