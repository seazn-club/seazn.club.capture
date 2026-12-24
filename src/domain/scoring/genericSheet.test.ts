import { describe, expect, it, vi } from 'vitest';
import {
  finalRefusal,
  genericBack,
  genericChoose,
  genericStep,
  type GenericFlow,
} from '@/domain/scoring/genericSheet';
import type { GenericPadKey, GenericWinner } from '@/domain/scoring/genericTypes';
import type { PadVar } from '@/domain/scoring/padView';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { SCORE_NO_DRAWS_CFG, WIN_LOSS_CFG } from '@/services/fakeGenericPad';
import { TEAMS, points, start, withCfg } from '../../../test/genericLedger';
import { displayOf } from '../../../test/genericPadFixtures';

// S2-10 plan Task 7 (design §6.4, §6.5): More, the typed final score and the win/loss confirm. Every display is the real
// engine's fold; every expected word is written out from the plan and read through the English dictionary.

const english = createTranslator('en');
const say = (text: PadVar<GenericPadKey> | null | undefined) =>
  text == null ? null : translatePad(english, text);

const NO_DRAWS = withCfg(TEAMS, SCORE_NO_DRAWS_CFG);
/** Northgate Raiders 3, Riverside Bulls 0. */
const at30 = displayOf([start(), points('H', 3)]);
const at30NoDraws = displayOf([start(), points('H', 3)], NO_DRAWS);
const winLoss = displayOf([start()], withCfg(TEAMS, WIN_LOSS_CFG));

const MORE: GenericFlow = { step: 'more' };
const FINAL: GenericFlow = { step: 'final' };
const confirm = (winner: GenericWinner): GenericFlow => ({ step: 'confirm', winner });
const STAY = { kind: 'stay' };

/** A step of choices as the scorer reads it: each row's id, words, whether it is off, and why. */
const read = (flow: GenericFlow, display = at30) => {
  const sheet = genericStep(flow, display);
  if (sheet.kind !== 'choices') throw new Error('not a step of choices');
  return {
    title: say(sheet.title),
    body: sheet.body,
    rows: sheet.options.map((row) => [
      row.id,
      say(row.label),
      row.disabled === true,
      say(row.note),
    ]),
  };
};

describe('More', () => {
  it('takes a point off either side, or enters the final score', () => {
    const both = displayOf([start(), points('H', 3), points('A', 1)]);
    expect(read(MORE, both)).toEqual({
      title: 'More',
      body: null,
      rows: [
        ['off.first', 'Take a point off · Northgate Raiders', false, null],
        ['off.second', 'Take a point off · Riverside Bulls', false, null],
        ['final', 'Enter final score', false, null],
      ],
    });
  });

  it('has the row of a side at 0 off, with why, and choosing it stays', () => {
    expect(read(MORE).rows).toEqual([
      ['off.first', 'Take a point off · Northgate Raiders', false, null],
      ['off.second', 'Take a point off · Riverside Bulls', true, 'No points to take off'],
      ['final', 'Enter final score', false, null],
    ]);
    expect(genericChoose(MORE, 'off.second', at30)).toEqual(STAY);
    const away = displayOf([start(), points('A', 1)]);
    expect(read(MORE, away).rows.map((row) => row[2])).toEqual([true, false, false]);
    expect(genericChoose(MORE, 'off.first', away)).toEqual(STAY);
  });

  it('takes one point off the side its row names', () => {
    expect(genericChoose(MORE, 'off.first', at30)).toEqual({
      kind: 'tap',
      tap: { kind: 'points', side: 'first', points: -1 },
    });
    const away = displayOf([start(), points('A', 1)]);
    expect(genericChoose(MORE, 'off.second', away)).toEqual({
      kind: 'tap',
      tap: { kind: 'points', side: 'second', points: -1 },
    });
  });

  it('goes to the final score, with a tally or with none', () => {
    const next = { kind: 'flow', flow: FINAL };
    expect(genericChoose(MORE, 'final', at30)).toEqual(next);
    expect(genericChoose(MORE, 'final', displayOf([start()]))).toEqual(next);
  });
});

describe('the final score', () => {
  it('names the sides, starts at the tally and is bound by the engine’s 500', () => {
    expect(genericStep(FINAL, at30)).toEqual({
      kind: 'final',
      names: ['Northgate Raiders', 'Riverside Bulls'],
      initial: [3, 0],
      bound: 500,
    });
  });

  it.each([
    [3, 3],
    [0, 0],
  ])('at %s–%s says a winner is needed only where no draw is allowed', (first, second) => {
    const score = { first, second };
    expect(say(finalRefusal(at30NoDraws, score))).toBe('Level · this match needs a winner');
    expect(finalRefusal(at30, score)).toBeNull();
  });

  it('takes 4–3 and 3–4 either way, and leaves a score out of range to the field’s own bound', () => {
    for (const display of [at30, at30NoDraws]) {
      expect(finalRefusal(display, { first: 4, second: 3 })).toBeNull();
      expect(finalRefusal(display, { first: 3, second: 4 })).toBeNull();
    }
    expect(finalRefusal(at30NoDraws, { first: 501, second: 3 })).toBeNull();
  });
});

describe('the engine’s word on a level score', () => {
  // The fields are read on every render, and each question folds the whole ledger.
  it('is asked once a display, whatever is typed, and only for a level score', () => {
    const takes = vi.fn(at30NoDraws.takes);
    const display = { ...at30NoDraws, takes };
    finalRefusal(display, { first: 4, second: 3 });
    expect(takes).not.toHaveBeenCalled();
    for (const level of [3, 3, 30, 0])
      finalRefusal({ ...display }, { first: level, second: level });
    expect(takes).toHaveBeenCalledTimes(1);
  });

  it('is the same at every level score', () => {
    for (const level of [0, 1, 30, 500]) {
      const tap = { kind: 'final', score: { first: level, second: level } } as const;
      expect([at30.takes(tap), at30NoDraws.takes(tap)]).toEqual([true, false]);
    }
  });
});

describe('the win/loss confirm', () => {
  it.each<[GenericWinner, string]>([
    ['first', 'Record Northgate Raiders won?'],
    ['second', 'Record Riverside Bulls won?'],
    ['draw', 'Record a draw?'],
  ])('asks of %s, and records it', (winner, title) => {
    expect(read(confirm(winner), winLoss)).toEqual({
      title,
      body: null,
      rows: [['record', 'Record', false, null]],
    });
    expect(genericChoose(confirm(winner), 'record', winLoss)).toEqual({
      kind: 'tap',
      tap: { kind: 'result', winner },
    });
  });
});

describe('every step', () => {
  it('stays on an id it does not offer', () => {
    for (const flow of [MORE, FINAL, confirm('first')]) {
      expect(genericChoose(flow, 'elsewhere', at30)).toEqual(STAY);
    }
    expect(genericChoose(MORE, 'record', at30)).toEqual(STAY);
    expect(genericChoose(FINAL, 'final', at30)).toEqual(STAY);
    expect(genericChoose(confirm('first'), 'final', at30)).toEqual(STAY);
  });

  it('goes back from the final score to More, and closes from the others', () => {
    expect(genericBack(FINAL)).toEqual(MORE);
    expect(genericBack(MORE)).toBeNull();
    expect(genericBack(confirm('draw'))).toBeNull();
  });
});
