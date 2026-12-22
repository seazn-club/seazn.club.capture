import { foldEpochOf } from '@seazn/engine/sport';
import { periodEventFor, periodPayloadForSend } from '@/domain/scoring/periodEvents';
import { foldPeriod } from '@/domain/scoring/periodFold';
import { periodPad, periodResultLine } from '@/domain/scoring/periodPad';
import type { PeriodTypes } from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { memoFold } from '@/domain/scoring/scoringMatchFold';
import type { ScoringSport } from '@/domain/scoring/scoringSport';

/**
 * A sport played in periods, as the match runtime scores it (`ScoringSport`; S2-8 design §7), made from its facts. Its
 * fold is remembered, and is this sport's alone. No such sport has a serve or an ending to wait on: the engine decides
 * the match.
 */
export const periodSportOf = (sport: PeriodSport): ScoringSport<PeriodTypes> => ({
  key: sport.key,
  epoch: foldEpochOf(sport.key),
  fold: memoFold(foldPeriod(sport)),
  eventFor: periodEventFor(sport),
  payloadForSend: periodPayloadForSend(sport),
  tossOf: () => null,
  refusalFor: () => 'notNow',
  notStarted: (display) => display.phase === 'notStarted',
  decided: (display) => display.phase === 'decided',
  resultLine: periodResultLine,
  awaitingEnding: () => false,
  /** The last tap, unless it is an Undo already. */
  undoneOf: ({ lastTap }) => (lastTap === null || lastTap.kind === 'undone' ? null : lastTap),
  showUndone: (display, tap) => ({ ...display, lastTap: { kind: 'undone', tap } }),
  pad: (display, sync) => periodPad(sport, display, sync),
});
