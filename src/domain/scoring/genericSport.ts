import { foldEpochOf } from '@seazn/engine/sport';
import {
  genericEventFor,
  genericPayloadForSend,
  genericStaleTap,
} from '@/domain/scoring/genericEvents';
import { foldGeneric, undoneTap } from '@/domain/scoring/genericFold';
import { genericPad } from '@/domain/scoring/genericPad';
import type { GenericDisplay, GenericTypes } from '@/domain/scoring/genericTypes';
import { memoFold } from '@/domain/scoring/scoringMatchFold';
import type { ScoringSport } from '@/domain/scoring/scoringSport';
import { scoreText } from '@/domain/scoring/setBasedSides';

/** Won, drawn or ended by the organiser: either way the match is over. */
const isOver = ({ phase }: GenericDisplay): boolean => phase === 'decided' || phase === 'ended';

/**
 * A sport the engine has no rules for, as the match runtime scores it (`ScoringSport`; S2-10 plan Task 7): the fold, the
 * events and the pads are generic's own modules; the rest reads its display and its taps. It declares no ending: the
 * organiser's forfeit, abandon and settle are the web's, so nothing here ever waits on one.
 */
export const genericSport: ScoringSport<GenericTypes> = {
  key: 'generic',
  epoch: foldEpochOf('generic'),
  fold: memoFold(foldGeneric),
  eventFor: genericEventFor,
  payloadForSend: genericPayloadForSend,
  tossOf: () => null,
  staleTap: genericStaleTap,
  /** An End whose score moved has its own words already (`staleTap`); what is left is a match that takes no such tap. */
  refusalFor: () => 'notNow',
  notStarted: (display) => display.phase === 'notStarted',
  decided: isOver,
  /** The score, home first, as it stood ("31–27"); empty where there is none: a walkover, a match only won or lost. */
  resultLine: (display) =>
    isOver(display) && display.scored && display.cfg.resultMode === 'score'
      ? scoreText(display.timed ?? display.score)
      : '',
  awaitingEnding: () => false,
  /** The last tap, unless it is an Undo already; the start and the organiser's are never named (`undoneTap`). */
  undoneOf: ({ lastTap }) =>
    lastTap === null || lastTap.kind === 'undone' ? null : undoneTap(lastTap),
  showUndone: (display, tap) => ({ ...display, lastTap: { kind: 'undone', tap } }),
  pad: genericPad,
};
