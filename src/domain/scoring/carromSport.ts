import { foldEpochOf } from '@seazn/engine/sport';
import { carromEventFor, carromPayloadForSend } from '@/domain/scoring/carromEvents';
import { foldCarrom, undoneTap } from '@/domain/scoring/carromFold';
import { carromPad } from '@/domain/scoring/carromPad';
import type { CarromTypes } from '@/domain/scoring/carromTypes';
import { memoFold } from '@/domain/scoring/scoringMatchFold';
import type { ScoringSport } from '@/domain/scoring/scoringSport';
import { scoreText } from '@/domain/scoring/setBasedSides';

/**
 * Carrom, as the match runtime scores it (`ScoringSport`; S2-9 plan Task 7): the fold, the events and the pad are carrom's
 * own modules; the rest reads its display and its taps. It declares no ending: the organiser's forfeit, abandon and settle
 * are the web's, so nothing here ever waits on one.
 */
export const carromSport: ScoringSport<CarromTypes> = {
  key: 'carrom',
  epoch: foldEpochOf('carrom'),
  fold: memoFold(foldCarrom),
  eventFor: carromEventFor,
  payloadForSend: carromPayloadForSend,
  /** Who breaks first: the Start screen's pick, which the match keeps until the start. */
  tossOf: (tap) => (tap.kind === 'toss' ? tap.side : null),
  refusalFor: () => 'notNow',
  notStarted: (display) => display.phase === 'notStarted',
  /** Won, drawn or ended by the organiser: either way the match is over. */
  decided: (display) => display.phase === 'decided' || display.phase === 'ended',
  /** The games over ("29–17, 29–12"); a match a Time ended, the points it counted. */
  resultLine: (display) =>
    display.timed ? scoreText(display.timed) : display.games.map(scoreText).join(', '),
  awaitingEnding: () => false,
  /** The last tap, unless it is an Undo already; the start and the organiser's are never named (`undoneTap`). */
  undoneOf: ({ lastTap }) =>
    lastTap === null || lastTap.kind === 'undone' ? null : undoneTap(lastTap),
  showUndone: (display, tap) => ({ ...display, lastTap: { kind: 'undone', tap } }),
  pad: carromPad,
};
