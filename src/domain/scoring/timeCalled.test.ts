import { describe, expect, it } from 'vitest';
import { badmintonSport } from '@/domain/scoring/badmintonSport';
import type { QueuedEvent } from '@/domain/scoring/queue';
import { tableTennisSport } from '@/domain/scoring/tableTennisSport';
import { tennisSport } from '@/domain/scoring/tennisSport';
import type { Bootstrap } from '@/domain/scoring/wire';
import * as bd from '../../../test/badmintonLedger';
import * as tt from '../../../test/tableTennisLedger';
import * as tn from '../../../test/tennisLedger';

// Engine 12: `core.time_called` ends a timed americano/mexicano match at the score played. The organiser's console sends
// it, never this phone. Every expected score and word below is written out from the ledger above it, never computed.

const TIME = { type: 'core.time_called', payload: {} };
const timed = (bootstrap: Bootstrap): Bootstrap => ({ ...bootstrap, cfg: { timed: true } });
const input = (
  bootstrap: Bootstrap,
  specs: readonly bd.Spec[],
  queued: readonly QueuedEvent[] = [],
) => ({
  bootstrap: timed(bootstrap),
  ledger: bd.ledgerOf(specs),
  queued,
  ownEventIds: [],
  toss: null,
});

const SPORTS = [
  { name: 'badminton', sport: badmintonSport, bootstrap: bd.SINGLES, point: 'badminton.rally' },
  {
    name: 'table tennis',
    sport: tableTennisSport,
    bootstrap: tt.SINGLES,
    point: 'tabletennis.rally',
  },
] as const;

describe.each(SPORTS)('core.time_called on $name', ({ sport, bootstrap, point }) => {
  const rally = (by: 'H' | 'A') => ({
    type: point,
    payload: { wonBy: by === 'H' ? bd.HOME : bd.AWAY },
  });
  const rallies = (winners: string) => [...winners].map((one) => rally(one === 'H' ? 'H' : 'A'));
  const play = (specs: readonly bd.Spec[], queued: readonly QueuedEvent[] = []) => {
    const result = sport.fold(input(bootstrap, specs, queued));
    if (result.kind !== 'folded') throw new Error(`did not fold: ${result.reason}`);
    return { ...result, view: sport.pad(result.display as never, { kind: 'synced' }) };
  };

  it('closes the pad on the side ahead, with the score time was called at', () => {
    const { view, display, history } = play([bd.start(), ...rallies('AAHA'), TIME]);
    expect(view.card).toEqual({
      kind: 'resultRecorded',
      undoLeft: null,
      title: { key: 'scoring.time.won', vars: { side: 'L. Chen', score: '3–1' } },
    });
    expect(view.lastTap).toEqual({
      text: { key: 'scoring.time.called', vars: { score: '1–3' } },
      undo: false,
    });
    expect(history[0]?.rows[0]).toMatchObject({
      said: { key: 'scoring.time.called', vars: { score: '1–3' } },
      score: null,
      by: 'otherScorer',
    });
    expect(view.halves.map((half) => half.tappable)).toEqual([false, false]);
    expect(view.halves.map((half) => half.serving)).toEqual([null, null]);
    expect(view.tools).toEqual([]);
    expect(sport.decided(display as never)).toBe(true);
    expect(sport.resultLine(display as never)).toBe('1–3');
  });

  it('a level score is a draw', () => {
    const { view } = play([bd.start(), ...rallies('HA'), TIME]);
    expect(view.card).toMatchObject({
      title: { key: 'scoring.time.draw', vars: { score: '1–1' } },
    });
  });

  it('adds up every game, and keeps the last game on the board when time came between games', () => {
    const game = `${'HA'.repeat(15)}HHHHHH`;
    const won = point === 'badminton.rally' ? game : `${'HA'.repeat(5)}HHHHHH`;
    const between = play([bd.start(), ...rallies(won), TIME]);
    const top = point === 'badminton.rally' ? 21 : 11;
    const bottom = point === 'badminton.rally' ? 15 : 5;
    expect(between.view.halves.map((half) => half.value)).toEqual([String(top), String(bottom)]);
    expect(sport.resultLine(between.display as never)).toBe(`${top}–${bottom}`);

    const later = play([bd.start(), ...rallies(won), ...rallies('AAAHH'), TIME]);
    expect(later.view.card).toMatchObject({
      title: { vars: { side: 'A. Sharma', score: `${top + 2}–${bottom + 3}` } },
    });
  });

  it('takes no tap queued after it', () => {
    const queued = [bd.queuedOf('k-1', rally('H'))];
    expect(play([bd.start(), rally('H'), TIME], queued).legalQueued).toEqual([]);
  });

  it('opens the match again when the organiser takes the Time back', () => {
    const { view, display } = play([bd.start(), rally('H'), TIME, bd.voiding(3)]);
    expect(view.card).toBeNull();
    expect(view.halves[0].tappable).toBe(true);
    expect(sport.decided(display as never)).toBe(false);
    expect(view.lastTap).toBeNull();
  });
});

describe('core.time_called on tennis: the score is games', () => {
  const play = (specs: readonly tn.Spec[]) => {
    const result = tennisSport.fold(input(tn.SINGLES, specs));
    if (result.kind !== 'folded') throw new Error(`did not fold: ${result.reason}`);
    return { ...result, view: tennisSport.pad(result.display, { kind: 'synced' }) };
  };
  const games = (winners: string) =>
    [...winners].flatMap((one) => tn.game(one === 'H' ? 'H' : 'A'));

  it('closes the pad on the side with more games, the set under way boxed', () => {
    const { view, display, history } = play([tn.start(), ...games('AAH'), tn.point('H'), TIME]);
    expect(view.card).toEqual({
      kind: 'resultRecorded',
      undoLeft: null,
      title: { key: 'scoring.time.won', vars: { side: 'Bea Lund', score: '2–1' } },
    });
    expect(view.lastTap).toEqual({
      text: { key: 'scoring.time.called', vars: { score: '1–2' } },
      undo: false,
    });
    expect(history[0]?.rows[0]).toMatchObject({
      said: { key: 'scoring.time.called', vars: { score: '1–2' } },
      score: null,
    });
    expect(view.halves.map((half) => half.tappable)).toEqual([false, false]);
    expect(view.halves.map((half) => half.serving?.shown.key ?? null)).toEqual([
      null,
      'scoring.tennis.board.won',
    ]);
    expect(view.halves.map((half) => half.finalBoard?.boxes.map((box) => box.value))).toEqual([
      ['1', '0'],
      ['2', '0'],
    ]);
    expect(view.tools).toEqual([]);
    expect(view.strip[0]?.text).toEqual({ key: 'scoring.tennis.final' });
    expect(tennisSport.decided(display)).toBe(true);
    expect(tennisSport.resultLine(display)).toBe('1–2');
  });

  it('level games are a draw, and neither side is marked the winner', () => {
    const { view } = play([tn.start(), ...games('HA'), TIME]);
    expect(view.card).toMatchObject({
      title: { key: 'scoring.time.draw', vars: { score: '1–1' } },
    });
    expect(view.halves.map((half) => half.serving)).toEqual([null, null]);
    expect(view.halves.map((half) => half.finalBoard?.boxes.at(-1)?.tone)).toEqual([
      'plain',
      'plain',
    ]);
  });

  it('wins on games across sets though the sets are level', () => {
    const { view } = play([
      tn.start(),
      ...games('HHHHHH'),
      ...games('AAAAAA'),
      ...games('A'),
      TIME,
    ]);
    expect(view.card).toMatchObject({
      title: { vars: { side: 'Bea Lund', score: '7–6' } },
    });
  });

  it('opens the match again when the organiser takes the Time back', () => {
    const { view } = play([tn.start(), tn.point('H'), TIME, tn.voiding(3)]);
    expect(view.card).toBeNull();
    expect(view.halves[0].tappable).toBe(true);
  });
});
