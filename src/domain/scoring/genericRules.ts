import type { GenericCfg } from '@/domain/scoring/genericEngine';
import type { GenericPadKey } from '@/domain/scoring/genericTypes';
import type { PadRuleRow } from '@/domain/scoring/padView';

/**
 * The rules rows on the Start screen and in Match details (S2-10 design §6.1), always both: how the result is recorded, and
 * whether a draw stands. The rest of the config is the organiser's business, and nothing a scorer acts on.
 */
export function genericRuleRows({
  resultMode,
  allowDraws,
}: GenericCfg): readonly PadRuleRow<GenericPadKey>[] {
  return [
    {
      label: { key: 'scoring.generic.rules.result' },
      value: {
        key:
          resultMode === 'score'
            ? 'scoring.generic.rules.byScore'
            : 'scoring.generic.rules.winLoss',
      },
    },
    {
      label: { key: 'scoring.generic.rules.draw' },
      value: {
        key: allowDraws ? 'scoring.generic.rules.allowed' : 'scoring.generic.rules.notAllowed',
      },
    },
  ];
}
