import { describe, expect, it } from 'vitest';
import { carromCfgOf } from '@/domain/scoring/carromEngine';
import { carromRuleRows } from '@/domain/scoring/carromRules';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';

// The rules rows (S2-9 design §6.6), read through the English dictionary. The numbers come from the match's config, and
// the expected ones are written out by hand; Club 29 is gameTo 29, queen 5 until 24 (design §7.4).

const CLUB29 = { gameTo: 29, queenPoints: 5, queenCapAt: 24 };

const rowsOf = (raw: Record<string, unknown>) => {
  const cfg = carromCfgOf({ ...CLUB29, ...raw });
  if (cfg === null) throw new Error('cfg refused');
  const english = createTranslator('en');
  return carromRuleRows(cfg).map(({ label, value }) => [
    translatePad(english, label),
    translatePad(english, value),
  ]);
};
const ALWAYS = [
  ['Match', 'Best of 3 games'],
  ['Game', 'First to 29'],
  ['Queen', '5 points, until 24'],
  ['Boards', 'At most 8 a game'],
];

describe('the rules rows', () => {
  it('Club 29: the match, the game, the queen and the boards, nothing more', () => {
    expect(rowsOf({})).toEqual(ALWAYS);
  });

  it('every number is the config’s', () => {
    expect(rowsOf({ bestOf: 5, gameTo: 21, queenPoints: 1, queenCapAt: 18, maxBoards: 6 })).toEqual(
      [
        ['Match', 'Best of 5 games'],
        ['Game', 'First to 21'],
        ['Queen', '1 point, until 18'],
        ['Boards', 'At most 6 a game'],
      ],
    );
  });

  it('a best of 1 is one game', () => {
    expect(rowsOf({ bestOf: 1 })[0]).toEqual(['Match', 'One game']);
  });

  it('a queen worth nothing has no points, and no cap to name', () => {
    expect(rowsOf({ queenPoints: 0 })[2]).toEqual(['Queen', 'No points']);
  });

  it.each([
    ['a coin not worth 1', { pointsPerCoin: 2 }, ['Coins', '2 points each']],
    [
      'the queen that follows the board',
      { queenFollowsBoard: true },
      ['House rule', "The queen goes to the board's winner"],
    ],
    ['a level game drawn', { tieBoard: 'draw' }, ['Level game', 'Drawn']],
  ])('%s adds its own row, and only it', (_name, raw, row) => {
    expect(rowsOf(raw)).toEqual([...ALWAYS, row]);
  });

  it('all three stand in the design’s order', () => {
    const labels = rowsOf({ pointsPerCoin: 2, queenFollowsBoard: true, tieBoard: 'draw' });
    expect(labels.slice(4).map(([label]) => label)).toEqual(['Coins', 'House rule', 'Level game']);
  });
});
