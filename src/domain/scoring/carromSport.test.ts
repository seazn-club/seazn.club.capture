import { describe, expect, it } from 'vitest';
import { carromSport } from '@/domain/scoring/carromSport';
import { CLUB29_CFG } from '@/services/fakeCarromPad';
import {
  AWAY,
  PHONE_LINK,
  SINGLES,
  abandon,
  adjust,
  board,
  forfeit,
  judgedLedgerOf,
  queuedOf,
  start,
  timeCalled,
  toss,
  withCfg,
  type Spec,
} from '../../../test/carromLedger';
import { displayOf } from '../../../test/carromPadFixtures';

// Carrom behind the runtime's port (S2-9 plan Task 7), over the real fold. Every expected value is written out from the
// design or a match scored by hand.

/** The match scored by hand: 29–17, then 29–12. */
const G1: readonly Spec[] = [
  board('H', 4, 'H'),
  board('A', 6, 'A'),
  board('H', 7),
  board('A', 1, 'A'),
  board('H', 8, 'H'),
];
const WHOLE: readonly Spec[] = [
  start(),
  ...G1,
  board('A', 7, 'A'),
  board('H', 9, 'H'),
  board('H', 5, 'H'),
  board('H', 3, 'H'),
  adjust('H', 2, 'due_coins'),
];

const inputOf = (specs: readonly Spec[]) => ({
  bootstrap: SINGLES,
  ledger: judgedLedgerOf(SINGLES, specs),
  queued: [],
  ownEventIds: [],
  toss: null,
});

describe('carromSport', () => {
  it('is the bootstrap’s carrom', () => {
    expect(carromSport.key).toBe('carrom');
  });

  it('folds through the engine, once for one match and afresh for another', () => {
    const input = inputOf(WHOLE);
    const a = carromSport.fold(input);
    expect(a.kind === 'folded' && a.history).toHaveLength(2);
    expect(carromSport.fold({ ...input, ledger: [...input.ledger] })).toBe(a);
    const b = carromSport.fold(inputOf([start(), board('H', 4)]));
    expect(b.kind === 'folded' && b.display.score).toEqual({ first: 4, second: 0 });
  });

  it('answers unfoldable for an empty seat', () => {
    const bootstrap = { ...SINGLES, sides: { home: SINGLES.sides.home, away: null } };
    expect(carromSport.fold({ ...inputOf([]), bootstrap })).toEqual({
      kind: 'unfoldable',
      reason: 'sides',
    });
  });

  it('makes a tap carrom’s event, and sends it as queued', () => {
    const tap = { kind: 'board', winner: 'second', coins: 4, queen: null } as const;
    const event = carromSport.eventFor(tap, {
      bootstrap: SINGLES,
      display: displayOf([start()]),
    });
    expect(event).toEqual({
      type: 'carrom.board.summary',
      payload: { winner: AWAY, opponentCoinsLeft: 4 },
    });
    const queued = queuedOf('k1', board('A', 4));
    const send = { bootstrap: SINGLES, ownEventIds: [PHONE_LINK] };
    expect(carromSport.payloadForSend(queued, [], false, send)).toEqual({
      winner: AWAY,
      opponentCoinsLeft: 4,
    });
  });

  it('keeps the side a toss names, and no other tap’s', () => {
    expect(carromSport.tossOf({ kind: 'toss', side: 'second' })).toBe('second');
    expect(carromSport.tossOf({ kind: 'start' })).toBeNull();
    const adjusting = { kind: 'adjust', side: 'first', delta: 1, reason: 'foul' } as const;
    expect(carromSport.tossOf(adjusting)).toBeNull();
  });

  it('refuses any tap as not now', () => {
    expect(carromSport.refusalFor({ kind: 'start' })).toBe('notNow');
    expect(carromSport.refusalFor({ kind: 'board', winner: 'first', coins: 9, queen: null })).toBe(
      'notNow',
    );
  });

  it.each([
    ['not started', [], [true, false]],
    ['under way', [start()], [false, false]],
    ['won', WHOLE, [false, true]],
    ['given away before the start', [forfeit('A', 'walkover')], [false, true]],
    ['abandoned', [start(), abandon()], [false, true]],
  ])('reads a match %s, and never waits on an ending', (_name, specs, phases) => {
    const display = displayOf(specs);
    expect([carromSport.notStarted(display), carromSport.decided(display)]).toEqual(phases);
    expect(carromSport.awaitingEnding(display)).toBe(false);
  });

  it('writes the games over, first side first, for Home’s card', () => {
    expect(carromSport.resultLine(displayOf(WHOLE))).toBe('29–17, 29–12');
    expect(carromSport.resultLine(displayOf([forfeit('A', 'walkover')]))).toBe('');
    // A game retired from is not over, so only the first is written.
    const retired = displayOf([start(), ...G1, board('H', 4), forfeit('H', 'retired')]);
    expect(carromSport.resultLine(retired)).toBe('29–17');
  });

  it('writes a drawn game as it stood', () => {
    // 9 and 9 to the first with 2 added, 9, 9 and 2 to the second: 20–20 after the fifth and last board.
    const cfg = { ...CLUB29_CFG, bestOf: 1, maxBoards: 5, tieBoard: 'draw' };
    const boards = [board('H', 9), board('A', 9), board('H', 9), board('A', 9)];
    const level = [...boards, adjust('H', 2), board('A', 2)];
    const display = displayOf([start(), ...level], withCfg(SINGLES, cfg));
    expect(carromSport.resultLine(display)).toBe('20–20');
  });

  it('writes the score a Time counted', () => {
    // 29–17, then 0–12: 29–29 over every game.
    const cfg = { ...CLUB29_CFG, timed: true };
    const specs = [start(), ...G1, board('A', 7, 'A'), timeCalled()];
    expect(carromSport.resultLine(displayOf(specs, withCfg(SINGLES, cfg)))).toBe('29–29');
  });

  it('names a board or an adjustment Undo took back, and shows it once', () => {
    const played = displayOf([start(), board('A', 4)]);
    const tap = carromSport.undoneOf(played);
    expect(tap).toMatchObject({ kind: 'board', side: 'second' });
    if (tap === null) return;
    const shown = carromSport.showUndone(played, tap);
    expect(shown).toEqual({ ...played, lastTap: { kind: 'undone', tap } });
    expect(carromSport.undoneOf(shown)).toBeNull();
    expect(carromSport.undoneOf(displayOf([start(), adjust('H', 1)]))).toMatchObject({
      kind: 'adjust',
    });
  });

  it('names no start, no ending and nothing before the first event', () => {
    expect(carromSport.undoneOf(displayOf([]))).toBeNull();
    expect(carromSport.undoneOf(displayOf([start()]))).toBeNull();
    expect(carromSport.undoneOf(displayOf([toss('A')]))).toBeNull();
    expect(
      carromSport.undoneOf(displayOf([start(), board('H', 4), forfeit('A', 'retired')])),
    ).toBeNull();
  });

  it('draws carrom’s pad, with the transport’s word', () => {
    const view = carromSport.pad(displayOf([start()]), { kind: 'sending', count: 1 });
    expect(view.start).toBeNull();
    expect(view.halves[0].label).toBe('Meena Arora');
    expect(view.sync).toEqual({ kind: 'sending', count: 1 });
  });
});
