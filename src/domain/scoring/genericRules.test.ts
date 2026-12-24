import { describe, expect, it } from 'vitest';
import { genericCfgOf } from '@/domain/scoring/genericEngine';
import { genericRuleRows } from '@/domain/scoring/genericRules';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';

// The rules rows (S2-10 design §6.1), read through the English dictionary: how the result is recorded and whether a draw
// stands, both the match's own config's.

const rowsOf = (raw: Record<string, unknown>) => {
  const cfg = genericCfgOf(raw);
  if (cfg === null) throw new Error('cfg refused');
  const english = createTranslator('en');
  return genericRuleRows(cfg).map(({ label, value }) => [
    translatePad(english, label),
    translatePad(english, value),
  ]);
};

describe('the rules rows', () => {
  it.each([
    ['score', true, 'By score', 'Allowed'],
    ['score', false, 'By score', 'Not allowed'],
    ['win_loss', true, 'Win or loss only', 'Allowed'],
    ['win_loss', false, 'Win or loss only', 'Not allowed'],
  ])('%s, draws %s', (resultMode, allowDraws, result, draw) => {
    expect(rowsOf({ resultMode, allowDraws })).toEqual([
      ['Result', result],
      ['Draw', draw],
    ]);
  });

  it('a timed match and an abandon policy add no row', () => {
    expect(
      rowsOf({ resultMode: 'score', allowDraws: true, timed: true, abandonPolicy: 'share' }),
    ).toEqual([
      ['Result', 'By score'],
      ['Draw', 'Allowed'],
    ]);
  });
});
