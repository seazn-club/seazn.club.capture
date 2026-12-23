import type { CarromCfg } from '@/domain/scoring/carromEngine';
import type { CarromPadKey } from '@/domain/scoring/carromTypes';
import type { PadRuleRow, PadText } from '@/domain/scoring/padView';

type Row = PadRuleRow<CarromPadKey>;
type Value = PadText<CarromPadKey>;

/**
 * The rules rows on the Start screen and in Match details (S2-9 design §6.6): the match, the game, the queen and the boards
 * always; the coins, the house rule and a level game only when the config departs from the plain game. Every number is the
 * config's, never a format's name.
 */
export function carromRuleRows(cfg: CarromCfg): readonly Row[] {
  return [
    row('match', matchValue(cfg)),
    row('game', { key: 'scoring.carrom.rules.firstTo', vars: { points: cfg.gameTo } }),
    row('queen', queenValue(cfg)),
    row('boards', { key: 'scoring.carrom.rules.atMost', vars: { count: cfg.maxBoards } }),
    ...(cfg.pointsPerCoin === 1 ? [] : [row('coins', coinsValue(cfg))]),
    ...(cfg.queenFollowsBoard ? [row('house', { key: 'scoring.carrom.rules.follows' })] : []),
    ...(cfg.tieBoard === 'draw' ? [row('level', { key: 'scoring.carrom.rules.levelDrawn' })] : []),
  ];
}

const matchValue = ({ bestOf }: CarromCfg): Value =>
  bestOf === 1
    ? { key: 'scoring.carrom.rules.oneGame' }
    : { key: 'scoring.carrom.rules.bestOf', vars: { count: bestOf } };

/** What she is worth and the score she stops counting at; one worth nothing has no such score to name. */
const queenValue = ({ queenPoints, queenCapAt }: CarromCfg): Value =>
  queenPoints === 0
    ? { key: 'scoring.carrom.rules.noPoints' }
    : {
        key: 'scoring.carrom.rules.queenUntil.other',
        count: queenPoints,
        vars: { cap: queenCapAt },
      };

const coinsValue = ({ pointsPerCoin }: CarromCfg): Value => ({
  key: 'scoring.carrom.rules.each',
  vars: { points: pointsPerCoin },
});

type RuleName = 'match' | 'game' | 'queen' | 'boards' | 'coins' | 'house' | 'level';

const row = (name: RuleName, value: Value): Row => ({
  label: { key: `scoring.carrom.rules.${name}` },
  value,
});
