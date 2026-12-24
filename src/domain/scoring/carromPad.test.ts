import { describe, expect, it } from 'vitest';
import { MORE_TOOL, carromBoard, carromDetails, carromPad } from '@/domain/scoring/carromPad';
import type { CarromDisplay, CarromPadKey } from '@/domain/scoring/carromTypes';
import { withCard, type PadStateCard, type PadText } from '@/domain/scoring/padView';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { CLUB29_CFG } from '@/services/fakeCarromPad';
import {
  AWAY,
  DOUBLES,
  SINGLES,
  abandon,
  adjust,
  board,
  forfeit,
  start,
  timeCalled,
  toss,
  withCfg,
  type Spec,
} from '../../../test/carromLedger';
import { displayOf } from '../../../test/carromPadFixtures';

// Carrom on the pad (S2-9 plan Task 7; design §6). Every display is the real engine's fold of a ledger it took; every
// expected word is read through the English dictionary and written out here from the design.

const english = createTranslator('en');
const say = (text: PadText<CarromPadKey> | null | undefined) =>
  text ? translatePad(english, text) : null;

/** The first game of the match scored by hand, 29–17 to Meena Arora. */
const G1: readonly Spec[] = [
  board('H', 4, 'H'),
  board('A', 6, 'A'),
  board('H', 7),
  board('A', 1, 'A'),
  board('H', 8, 'H'),
];
/** Then 8–2 in the second game: Ravi Anand opened it, so its third board is his to break. */
const UNDER_WAY: readonly Spec[] = [start(), ...G1, board('H', 3, 'H'), board('A', 2)];

/** Two boards a game, so a game is two lines here: won by the first side, by the second, or level. */
const SHORT = withCfg(SINGLES, { ...CLUB29_CFG, maxBoards: 2 });
const DRAWS = withCfg(SINGLES, { ...CLUB29_CFG, maxBoards: 2, tieBoard: 'draw' });
const SHARED = withCfg(SINGLES, { ...CLUB29_CFG, tieBoard: 'draw', abandonPolicy: 'share' });
const TIMED = withCfg(SINGLES, { ...CLUB29_CFG, timed: true });
const HOME_GAME = [board('H', 4), board('H', 4)];
const AWAY_GAME = [board('A', 4), board('A', 4)];
const LEVEL_GAME = [board('H', 4), board('A', 4)];
const DRAWN_MATCH = [start(), ...LEVEL_GAME, ...HOME_GAME, ...AWAY_GAME];
const settle: Spec = { type: 'core.settle', payload: { winner: AWAY, method: 'lot' } };

const live = displayOf(UNDER_WAY);
const won = displayOf([start(), ...HOME_GAME, ...HOME_GAME], SHORT);
const abandoned = displayOf([start(), board('H', 4), abandon()]);
const timed = displayOf(
  [start(), ...G1, board('H', 7, 'H'), board('A', 9), board('A', 7), timeCalled()],
  TIMED,
);

describe('the bar', () => {
  const barOf = (display: CarromDisplay) => {
    const { bar } = carromBoard(display, null);
    return bar && [say(bar.place), say(bar.format)];
  };

  it('is the game and the board, over the format', () => {
    expect(barOf(live)).toEqual(['Game 2 · Board 3', 'Best of 3 · First to 29']);
  });

  it('says Extra board once a level game has played its boards', () => {
    expect(barOf(displayOf([start(), ...HOME_GAME, ...LEVEL_GAME], SHORT))).toEqual([
      'Game 2 · Extra board',
      'Best of 3 · First to 29',
    ]);
  });

  it('says One game for a best of 1', () => {
    const one = withCfg(SINGLES, { ...CLUB29_CFG, bestOf: 1 });
    expect(barOf(displayOf([start(), ...LEVEL_GAME], one))).toEqual([
      'Game 1 · Board 3',
      'One game · First to 29',
    ]);
  });

  it('takes its numbers from the config', () => {
    const icf = withCfg(SINGLES, { ...CLUB29_CFG, bestOf: 5, gameTo: 25 });
    expect(barOf(displayOf([start()], icf))).toEqual([
      'Game 1 · Board 1',
      'Best of 5 · First to 25',
    ]);
  });

  it.each([
    ['decided', won],
    ['ended by the organiser', abandoned],
    ['over on a Time', timed],
  ])('is gone once the match is %s (ruling 312)', (_name, display) => {
    expect(barOf(display)).toBeNull();
  });
});

describe('the columns', () => {
  const columnsOf = (display: CarromDisplay, card: PadStateCard | null = null) =>
    carromBoard(display, card).columns;

  it('carry the name, the score, the games won in brackets and the word', () => {
    const drawn = columnsOf(live).map((one) => [
      one.side,
      one.label,
      one.bar,
      one.score,
      one.games,
      say(one.word),
    ]);
    expect(drawn).toEqual([
      ['first', 'Meena Arora', 'lit', '8', '(1)', 'Won board'],
      ['second', 'Ravi Anand', 'dim', '2', '(0)', 'Won board'],
    ]);
  });

  it('are said as one button, the counts in their own forms', () => {
    expect(columnsOf(live).map((one) => say(one.said))).toEqual([
      'Won board, Meena Arora, 8 points, 1 game',
      'Won board, Ravi Anand, 2 points, 0 games',
    ]);
    expect(say(columnsOf(displayOf([start(), board('A', 1)]))[1].said)).toBe(
      'Won board, Ravi Anand, 1 point, 0 games',
    );
  });

  it('join doubles partners', () => {
    expect(columnsOf(displayOf([start()], DOUBLES)).map((one) => one.label)).toEqual([
      'Meena Arora / Kavya Iyer',
      'Ravi Anand / Dev Bose',
    ]);
  });

  it.each([
    ['the first side’s break', displayOf([start()]), [true, false]],
    ['the second side’s break', live, [false, true]],
    ['an extra board (ruling 313)', displayOf([start(), ...LEVEL_GAME], SHORT), [true, false]],
    [
      'a second extra board',
      displayOf([start(), ...LEVEL_GAME, board('H', 0)], SHORT),
      [false, true],
    ],
    ['a match won', won, [false, false]],
    ['a match abandoned', abandoned, [false, false]],
    ['a match a Time ended', timed, [false, false]],
  ])('mark one side at most: %s', (_name, display, breaks) => {
    expect(columnsOf(display).map((one) => one.breaks)).toEqual(breaks);
  });

  it('take a board only in play, and never under a card', () => {
    const enabled = (display: CarromDisplay, card: PadStateCard | null = null) =>
      columnsOf(display, card).map((one) => one.enabled);
    expect(enabled(live)).toEqual([true, true]);
    expect(enabled(live, { kind: 'viewOnly' })).toEqual([false, false]);
    expect(enabled(live, { kind: 'updateNeeded', unsent: 1 })).toEqual([false, false]);
    for (const display of [displayOf([]), won, abandoned, timed])
      expect(enabled(display)).toEqual([false, false]);
  });

  it('keep the last game’s score and the games won once it is over', () => {
    expect(columnsOf(won).map((one) => [one.score, one.games])).toEqual([
      ['8', '(2)'],
      ['0', '(0)'],
    ]);
  });

  it('stand at 0 for a walkover before any board, with the games it credits', () => {
    const walkover = displayOf([forfeit('A', 'walkover')]);
    expect(columnsOf(walkover).map((one) => [one.score, one.games])).toEqual([
      ['0', '(2)'],
      ['0', '(0)'],
    ]);
  });
});

describe('the result’s card', () => {
  it.each<[string, CarromDisplay]>([
    ['Meena Arora won 2–0', won],
    ['Ravi Anand won 2–1', displayOf([start(), ...AWAY_GAME, ...HOME_GAME, ...AWAY_GAME], SHORT)],
    ['Match drawn 1–1', displayOf(DRAWN_MATCH, DRAWS)],
    ['Time called · Meena Arora won 41–33', timed],
    ['Walkover · Ravi Anand', displayOf([forfeit('A', 'walkover')])],
    ['Retired · Ravi Anand', displayOf([start(), ...G1, forfeit('A', 'retired')])],
    ['Withdrew · Meena Arora', displayOf([...DRAWN_MATCH, forfeit('H', 'withdrew')], DRAWS)],
    ['Abandoned', abandoned],
  ])('is headed "%s", as the carried-forward card is', (title, display) => {
    const { card, result } = carromPad(display);
    expect(card).toMatchObject({ kind: 'resultRecorded', undoLeft: null });
    expect(say(card && 'title' in card ? card.title : null)).toBe(title);
    expect(say(result)).toBe(title);
  });

  it('is Abandoned also where the points are shared, and once the organiser settled it (ruling 310)', () => {
    const specs = [start(), board('H', 4), abandon()];
    expect(say(carromPad(displayOf(specs, SHARED)).result)).toBe('Abandoned');
    expect(say(carromPad(displayOf([...specs, settle])).result)).toBe('Abandoned');
  });

  it('heads a carried-forward match, and is not there while the match is on', () => {
    const carried = withCard(carromPad(won), { kind: 'carriedForward' }).card;
    expect(carried?.kind === 'carriedForward' && say(carried.title)).toBe('Meena Arora won 2–0');
    for (const display of [displayOf([]), live]) {
      expect(carromPad(display).card).toBeNull();
      expect(carromPad(display)).not.toHaveProperty('result');
    }
  });
});

describe('the start', () => {
  const startOf = (specs: readonly Spec[]) => {
    const asked = carromPad(displayOf(specs)).start;
    return (
      asked && {
        ask: say(asked.ask),
        needsToss: asked.needsToss,
        sides: asked.sides.map((one) => [one.side, one.label, say(one.plate)]),
      }
    );
  };

  it('asks who breaks first', () => {
    expect(startOf([])).toEqual({
      ask: 'Who breaks first?',
      needsToss: true,
      sides: [
        ['first', 'Meena Arora', null],
        ['second', 'Ravi Anand', null],
      ],
    });
  });

  it('asks nothing when a toss stands, and marks the side that breaks', () => {
    expect(startOf([toss('A')])).toEqual({
      ask: 'Who breaks first?',
      needsToss: false,
      sides: [
        ['first', 'Meena Arora', null],
        ['second', 'Ravi Anand', 'Break'],
      ],
    });
  });

  it('is gone once the match has started, or was given away before it', () => {
    expect(startOf([start()])).toBeNull();
    expect(startOf([forfeit('A', 'walkover')])).toBeNull();
  });
});

describe('the rest of the pad', () => {
  it('has the names and the scores on its halves, which take a tap only in play', () => {
    const halves = (display: CarromDisplay) =>
      carromPad(display).halves.map((one) => [one.side, one.label, one.value, one.tappable]);
    expect(halves(live)).toEqual([
      ['first', 'Meena Arora', '8', true],
      ['second', 'Ravi Anand', '2', true],
    ]);
    expect(halves(won).map((one) => one[3])).toEqual([false, false]);
    expect(halves(displayOf([])).map((one) => one[3])).toEqual([false, false]);
    expect(carromPad(live).halves.map((one) => one.marks.clock)).toEqual([false, false]);
  });

  it('has an empty strip and draws no tally, which is still said', () => {
    const { strip, tally } = carromPad(live);
    expect(strip).toEqual([]);
    expect(tally.shown).toBe('');
    expect(say(tally.said)).toBe('Games: Meena Arora 1, Ravi Anand 0');
  });

  it('says the last tap in History’s words, with Undo as the match offers it', () => {
    const last = (display: CarromDisplay) => {
      const { lastTap } = carromPad(display);
      return lastTap && [say(lastTap.text), lastTap.undo];
    };
    expect(last({ ...live, undoable: true })).toEqual([
      'Board · Ravi Anand · 2 coins · 2 points',
      true,
    ]);
    expect(last({ ...live, undoable: false })?.[1]).toBe(false);
    expect(last(displayOf([start(), board('H', 4), adjust('H', -1)]))?.[0]).toBe(
      '−1 · Meena Arora · foul',
    );
    expect(last(displayOf([]))).toBeNull();
  });

  it('names what an Undo took back, and leaves Undo for the tap before it', () => {
    const tap = live.lastTap;
    if (tap?.kind !== 'board') throw new Error('the last tap is a board');
    const { lastTap } = carromPad({
      ...live,
      undoable: true,
      lastTap: { kind: 'undone', tap },
    });
    expect([say(lastTap?.text), lastTap?.undo]).toEqual(['Board undone · Ravi Anand', true]);
  });

  it('has More as its one tool, only in play', () => {
    expect(MORE_TOOL).toBe('more');
    const tools = carromPad(live).tools;
    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ id: 'more', kind: 'standard', enabled: true, detail: null });
    expect(say(tools[0]?.label)).toBe('More');
    for (const display of [displayOf([]), won, abandoned, timed])
      expect(carromPad(display).tools).toEqual([]);
  });

  it('carries the transport’s word, synced unless said', () => {
    expect(carromPad(live).sync).toEqual({ kind: 'synced' });
    expect(carromPad(live, { kind: 'offline', count: 2 }).sync).toEqual({
      kind: 'offline',
      count: 2,
    });
  });

  it('has the match’s place and its rules, on the pad and in Match details', () => {
    const details = carromDetails(live);
    expect(carromPad(live).details).toEqual(details);
    expect(details.context).toMatchObject({ competition: 'Spring League 2026', match: 'Match 2' });
    expect(details.rules.map((row) => [say(row.label), say(row.value)])).toEqual([
      ['Match', 'Best of 3 games'],
      ['Game', 'First to 29'],
      ['Queen', '5 points, until 24'],
      ['Boards', 'At most 8 a game'],
    ]);
  });
});
