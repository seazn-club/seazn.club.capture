import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  carromBack,
  carromChoose,
  carromStep,
  type CarromFlow,
  type CarromStepSheet,
} from '@/domain/scoring/carromSheet';
import type { CarromPadKey, CarromQueenNotes } from '@/domain/scoring/carromTypes';
import type { PadSide, PadVar } from '@/domain/scoring/padView';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { DOUBLES, adjust, board, start } from '../../../test/carromLedger';
import { displayOf } from '../../../test/carromPadFixtures';

// S2-9 plan Task 6 (design §6.3): the sheets a board and an adjustment are entered through, their words read as the scorer
// reads them, through the English dictionary. Every sentence and row is written out from the design.

/** The engine's own rules, but for the two lists a test may change: the design takes both from it, never from us. */
const engine = vi.hoisted(() => ({
  coinsMax: undefined as number | undefined,
  reasons: undefined as readonly string[] | undefined,
}));
vi.mock('@seazn/engine/pad', async (importActual) => {
  const actual = await importActual<typeof import('@seazn/engine/pad')>();
  return {
    ...actual,
    carromPadRules: {
      ...actual.carromPadRules,
      get opponentCoinsMax() {
        return engine.coinsMax ?? actual.carromPadRules.opponentCoinsMax;
      },
      get adjustReasons() {
        return engine.reasons ?? actual.carromPadRules.adjustReasons;
      },
    },
  };
});
afterEach(() => {
  engine.coinsMax = undefined;
  engine.reasons = undefined;
});

const MEENA = 'Meena Arora';
const RAVI = 'Ravi Anand';
/** Meena Arora 0, Ravi Anand 3. */
const at03 = displayOf([start(), board('A', 3)]);

const english = createTranslator('en');
const inEnglish = (text: PadVar<CarromPadKey>) => translatePad(english, text);
const orNull = (text: PadVar<CarromPadKey> | null | undefined) =>
  text == null ? null : inEnglish(text);

/** A step as the scorer reads it. */
const read = (sheet: CarromStepSheet) =>
  sheet.kind === 'numbers'
    ? { title: inEnglish(sheet.title), line: inEnglish(sheet.line), numbers: sheet.numbers }
    : {
        title: inEnglish(sheet.title),
        line: orNull(sheet.body),
        rows: sheet.options.map(({ label }) => inEnglish(label)),
      };
const step = (flow: CarromFlow, display = at03, notes: CarromQueenNotes | null = null) =>
  read(carromStep(flow, display, notes));
const optionsOf = (flow: CarromFlow, display = at03, notes: CarromQueenNotes | null = null) => {
  const sheet = carromStep(flow, display, notes);
  if (sheet.kind !== 'choices') throw new Error('not a step of choices');
  return sheet.options;
};

const COINS: CarromFlow = { step: 'coins', winner: 'second' };
const QUEEN: CarromFlow = { step: 'queen', winner: 'second', coins: 4 };
const MORE: CarromFlow = { step: 'more' };
const points = (side: PadSide, sign: 1 | -1): CarromFlow => ({ step: 'points', side, sign });
const why = (side: PadSide, sign: 1 | -1, count: number): CarromFlow => ({
  step: 'why',
  side,
  sign,
  points: count,
});
const STAY = { kind: 'stay' };
const upTo = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('the coins step', () => {
  it('asks how many the loser has left, 0 to 9', () => {
    expect(step(COINS)).toEqual({
      title: 'Board to Ravi Anand',
      line: 'How many coins has Meena Arora left?',
      numbers: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    });
  });

  it('names the sides the other way round, and a pair by both partners', () => {
    expect(step({ step: 'coins', winner: 'first' })).toMatchObject({
      title: 'Board to Meena Arora',
      line: 'How many coins has Ravi Anand left?',
    });
    const [first, second] = [DOUBLES.sides.home, DOUBLES.sides.away].map((side) =>
      side?.members.map((one) => one.fullName).join(' / '),
    );
    expect(step(COINS, displayOf([start()], DOUBLES))).toMatchObject({
      title: `Board to ${second}`,
      line: `How many coins has ${first} left?`,
    });
  });

  it('takes its top key from the engine, never a 9 of ours', () => {
    engine.coinsMax = 12;
    expect(step(COINS)).toMatchObject({ numbers: upTo(0, 12) });
    expect(carromChoose(COINS, '12', at03)).toEqual({
      kind: 'flow',
      flow: { step: 'queen', winner: 'second', coins: 12 },
    });
  });

  it('goes to the queen with the coins picked, 0 included', () => {
    expect(carromChoose(COINS, '4', at03)).toEqual({ kind: 'flow', flow: QUEEN });
    expect(carromChoose(COINS, '0', at03)).toEqual({
      kind: 'flow',
      flow: { step: 'queen', winner: 'second', coins: 0 },
    });
  });
});

describe('the queen step', () => {
  /** Three different notes, as no real board has, so a row showing another row's is seen. */
  const NOTES: CarromQueenNotes = {
    rows: {
      winner: { scores: 9, queen: 5 },
      opponent: { scores: 4, queen: null },
      nobody: { scores: 3, queen: null },
    },
    fault: null,
  };
  const sideNotes = (notes: CarromQueenNotes | null) =>
    optionsOf(QUEEN, at03, notes).map(({ sideNote }) => orNull(sideNote));

  it('asks who covered her, the winner first, then the opponent, then nobody', () => {
    expect(step(QUEEN)).toEqual({
      title: 'Who covered the queen?',
      line: 'Board to Ravi Anand · 4 coins left',
      rows: [RAVI, MEENA, 'Nobody'],
    });
    expect(step({ step: 'queen', winner: 'first', coins: 1 })).toEqual({
      title: 'Who covered the queen?',
      line: 'Board to Meena Arora · 1 coin left',
      rows: [MEENA, RAVI, 'Nobody'],
    });
  });

  it('says at each row what the board would score', () => {
    expect(sideNotes(NOTES)).toEqual(['+5 · board scores 9', 'board scores 4', 'board scores 3']);
  });

  it('says the preview the match itself gives', () => {
    expect(sideNotes(at03.queenNotes('second', 4))).toEqual([
      '+5 · board scores 9',
      'board scores 4',
      'board scores 4',
    ]);
  });

  it('keeps its three rows with no note when there is no preview', () => {
    for (const notes of [null, { rows: null, fault: 'EngineError' }]) {
      expect(step(QUEEN, at03, notes)).toMatchObject({ rows: [RAVI, MEENA, 'Nobody'] });
      expect(sideNotes(notes)).toEqual([null, null, null]);
    }
  });

  it.each([
    ['winner', 'second'],
    ['opponent', 'first'],
    ['nobody', null],
  ] as const)('%s records the board with the queen to %s', (id, queen) => {
    expect(carromChoose(QUEEN, id, at03)).toEqual({
      kind: 'tap',
      tap: { kind: 'board', winner: 'second', coins: 4, queen },
    });
  });
});

describe('the More step', () => {
  it('offers to add and to deduct, each side', () => {
    expect(step(MORE)).toEqual({
      title: 'More',
      line: null,
      rows: [
        'Add points · Meena Arora',
        'Add points · Ravi Anand',
        'Deduct points · Meena Arora',
        'Deduct points · Ravi Anand',
      ],
    });
  });

  it('greys a deduction from a side at 0, says why, and choosing it stays', () => {
    const rows = optionsOf(MORE).map(({ id, disabled, note }) => [
      id,
      disabled === true,
      orNull(note),
    ]);
    expect(rows).toEqual([
      ['add.first', false, null],
      ['add.second', false, null],
      ['deduct.first', true, 'No points to take off'],
      ['deduct.second', false, null],
    ]);
    expect(carromChoose(MORE, 'deduct.first', at03)).toEqual(STAY);
  });

  it.each([
    ['add.first', 'first', 1],
    ['add.second', 'second', 1],
    ['deduct.second', 'second', -1],
  ] as const)('%s goes to the points', (id, side, sign) => {
    expect(carromChoose(MORE, id, at03)).toEqual({ kind: 'flow', flow: points(side, sign) });
  });
});

describe('the points step', () => {
  it('offers 1 to the points that win a game, to add', () => {
    expect(step(points('first', 1))).toEqual({
      title: 'Add points · Meena Arora',
      line: 'How many points?',
      numbers: upTo(1, 29),
    });
  });

  it('takes the game’s length from the config', () => {
    const icf = displayOf([start()], { ...DOUBLES, cfg: {} });
    expect(step(points('first', 1), icf)).toMatchObject({ numbers: upTo(1, 25) });
  });

  it('offers 1 to the side’s own score, to deduct', () => {
    expect(step(points('second', -1))).toEqual({
      title: 'Deduct points · Ravi Anand',
      line: 'How many points?',
      numbers: [1, 2, 3],
    });
    expect(step(points('first', -1))).toMatchObject({ numbers: [] });
  });

  it('goes to the reason with the points picked, and stays on points it does not offer', () => {
    expect(carromChoose(points('second', -1), '3', at03)).toEqual({
      kind: 'flow',
      flow: why('second', -1, 3),
    });
    expect(carromChoose(points('second', -1), '4', at03)).toEqual(STAY);
    expect(carromChoose(points('second', 1), '0', at03)).toEqual(STAY);
  });

  it('judges the pick on the score now, not when the sheet opened', () => {
    const moved = displayOf([start(), board('A', 3), adjust('A', -2)]);
    expect(carromChoose(points('second', -1), '3', moved)).toEqual(STAY);
  });
});

describe('the reason step', () => {
  it('names what is being done, and the engine’s reasons', () => {
    expect(step(why('first', 1, 2))).toEqual({
      title: 'Why?',
      line: 'Add 2 points · Meena Arora',
      rows: ['Due coins', 'Foul', 'Other'],
    });
    expect(step(why('second', -1, 1))).toMatchObject({ line: 'Deduct 1 point · Ravi Anand' });
  });

  it('records the points added, or taken off', () => {
    expect(carromChoose(why('first', 1, 2), 'foul', at03)).toEqual({
      kind: 'tap',
      tap: { kind: 'adjust', side: 'first', delta: 2, reason: 'foul' },
    });
    expect(carromChoose(why('second', -1, 2), 'due_coins', at03)).toEqual({
      kind: 'tap',
      tap: { kind: 'adjust', side: 'second', delta: -2, reason: 'due_coins' },
    });
  });

  it('shows a reason we have no words for as Other, and sends it as itself', () => {
    engine.reasons = ['foul', 'late_arrival', 'toString'];
    expect(step(why('first', 1, 2))).toMatchObject({ rows: ['Foul', 'Other', 'Other'] });
    expect(carromChoose(why('first', 1, 2), 'late_arrival', at03)).toEqual({
      kind: 'tap',
      tap: { kind: 'adjust', side: 'first', delta: 2, reason: 'late_arrival' },
    });
    expect(carromChoose(why('first', 1, 2), 'due_coins', at03)).toEqual(STAY);
  });
});

describe('every step', () => {
  const FLOWS = [COINS, QUEEN, MORE, points('second', 1), why('first', 1, 2)];

  it.each(FLOWS)('$step stays on an id it does not offer', (flow) => {
    for (const id of ['', 'cancel', '99', '04', '1.5', '-1', 'first', 'toString']) {
      expect(carromChoose(flow, id, at03)).toEqual(STAY);
    }
  });

  it('goes one step back, and closes from the first', () => {
    expect(carromBack(QUEEN)).toEqual(COINS);
    expect(carromBack(why('second', -1, 3))).toEqual(points('second', -1));
    expect(carromBack(points('second', -1))).toEqual(MORE);
    expect(carromBack(COINS)).toBeNull();
    expect(carromBack(MORE)).toBeNull();
  });
});
