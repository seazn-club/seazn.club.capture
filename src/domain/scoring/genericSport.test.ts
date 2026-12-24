import { describe, expect, it } from 'vitest';
import { tallyOf, type Tally } from '@/domain/scoring/genericEngine';
import { genericSport } from '@/domain/scoring/genericSport';
import type { GenericTap } from '@/domain/scoring/genericTypes';
import { isWithdrawal } from '@/domain/scoring/scoringSport';
import { SCORE_CFG, WIN_LOSS_CFG } from '@/services/fakeGenericPad';
import {
  AWAY,
  HOME,
  TEAMS,
  abandon,
  draw,
  final,
  forfeit,
  judgedLedgerOf,
  points,
  queuedOf,
  settle,
  start,
  timeCalled,
  voiding,
  withCfg,
  won,
  type Spec,
} from '../../../test/genericLedger';
import { displayOf } from '../../../test/genericPadFixtures';

// Generic behind the runtime's port (S2-10 plan Task 7), over the real fold. Every expected value is written out from the
// plan or a match scored by hand.

const SIDES = { home: HOME, away: AWAY };
const WIN_LOSS = withCfg(TEAMS, WIN_LOSS_CFG);
const TIMED = withCfg(TEAMS, { ...SCORE_CFG, timed: true });
/** 24–21, to the first side. */
const PLAYED: readonly Spec[] = [start(), points('H', 24), points('A', 21)];
const live = displayOf(PLAYED);
const endAt = (first: number, second: number): GenericTap => ({
  kind: 'end',
  at: { first, second },
});

const inputOf = (specs: readonly Spec[], bootstrap = TEAMS) => ({
  bootstrap,
  ledger: judgedLedgerOf(bootstrap, specs),
  queued: [],
  ownEventIds: [],
  toss: null,
});

describe('genericSport', () => {
  it('is the bootstrap’s generic', () => {
    expect(genericSport.key).toBe('generic');
  });

  it('folds through the engine, once for one match and afresh for another', () => {
    const input = inputOf(PLAYED);
    const a = genericSport.fold(input);
    expect(a.kind === 'folded' && a.display.score).toEqual({ first: 24, second: 21 });
    expect(genericSport.fold({ ...input, ledger: [...input.ledger] })).toBe(a);
    const b = genericSport.fold(inputOf([start(), points('H', 1)]));
    expect(b.kind === 'folded' && b.display.score).toEqual({ first: 1, second: 0 });
  });

  it('makes a tap generic’s event, End match with the tally it was held at', () => {
    const context = { bootstrap: TEAMS, display: live };
    expect(genericSport.eventFor({ kind: 'points', side: 'second', points: 3 }, context)).toEqual({
      type: 'generic.score',
      payload: { by: AWAY, points: 3 },
    });
    expect(genericSport.eventFor(endAt(24, 21), context)).toEqual({
      type: 'generic.result',
      payload: {},
      base: 24_000_021,
    });
  });

  it('withdraws an End match at its send once the score has moved, and only then', () => {
    const held = { ...queuedOf('k', settle()), base: 24_000_021, sides: SIDES };
    const send = { bootstrap: TEAMS, ownEventIds: [] };
    const sent = (specs: readonly Spec[]) =>
      genericSport.payloadForSend(held, judgedLedgerOf(TEAMS, specs), false, send);
    expect(sent(PLAYED)).toEqual({});
    expect(isWithdrawal(sent([...PLAYED, points('A', 1)]))).toBe(true);
  });

  it('says the score changed for an End whose score moved under the finger, while the match is live', () => {
    expect(genericSport.staleTap?.(endAt(24, 20), live)).toBe('scoreChanged');
    expect(genericSport.staleTap?.(endAt(24, 21), live)).toBeNull();
    expect(genericSport.staleTap?.({ kind: 'points', side: 'first', points: 1 }, live)).toBeNull();
    const over = displayOf([...PLAYED, points('A', 1), settle()]);
    expect(genericSport.staleTap?.(endAt(24, 21), over)).toBeNull();
  });

  it('refuses every tap the match does not take as not now, an End on a match that has ended too', () => {
    const taps: readonly GenericTap[] = [
      { kind: 'start' },
      { kind: 'points', side: 'first', points: 3 },
      endAt(24, 21),
      { kind: 'final', score: { first: 30, second: 30 } },
      { kind: 'result', winner: 'draw' },
    ];
    expect(taps.map((tap) => genericSport.refusalFor(tap))).toEqual(taps.map(() => 'notNow'));
  });

  it('has no toss: no tap picks a side', () => {
    expect(genericSport.tossOf({ kind: 'start' })).toBeNull();
    expect(genericSport.tossOf({ kind: 'points', side: 'second', points: 1 })).toBeNull();
    expect(genericSport.tossOf({ kind: 'result', winner: 'first' })).toBeNull();
  });

  it.each([
    ['not started', [], [true, false]],
    ['under way', PLAYED, [false, false]],
    ['won', [...PLAYED, settle()], [false, true]],
    ['drawn', [start(), final(30, 30)], [false, true]],
    ['given away before the start', [forfeit('A', 'walkover')], [false, true]],
    ['abandoned', [start(), abandon()], [false, true]],
  ])('reads a match %s, and never waits on an ending', (_name, specs, phases) => {
    const display = displayOf(specs);
    expect([genericSport.notStarted(display), genericSport.decided(display)]).toEqual(phases);
    expect(genericSport.awaitingEnding(display)).toBe(false);
  });

  it('writes the score, home first, for Home’s card, and nothing while the match is on', () => {
    const line = (specs: readonly Spec[], bootstrap = TEAMS) =>
      genericSport.resultLine(displayOf(specs, bootstrap));
    expect(line([start(), points('H', 27), points('A', 31), settle()])).toBe('27–31');
    expect(line([start(), final(30, 30)])).toBe('30–30');
    expect(line([...PLAYED, forfeit('A', 'retired')])).toBe('24–21');
    expect(line([...PLAYED, timeCalled()], TIMED)).toBe('24–21');
    expect(line(PLAYED)).toBe('');
    // No score to write: a walkover with no tally, and a match only won or lost, a web pad's tally or not.
    expect(line([forfeit('A', 'walkover')])).toBe('');
    expect(line([start(), won('A')], WIN_LOSS)).toBe('');
    expect(line([start(), points('H', 2), won('H')], WIN_LOSS)).toBe('');
    expect(line([start(), draw()], WIN_LOSS)).toBe('');
  });

  it('names a tap Undo took back, and shows it once', () => {
    const tap = genericSport.undoneOf(live);
    expect(tap).toMatchObject({ kind: 'points', side: 'second', points: 21 });
    if (tap === null) return;
    const shown = genericSport.showUndone(live, tap);
    expect(shown).toEqual({ ...live, lastTap: { kind: 'undone', tap } });
    expect(genericSport.undoneOf(shown)).toBeNull();
    expect(genericSport.undoneOf(displayOf([...PLAYED, settle()]))).toMatchObject({
      kind: 'ended',
    });
  });

  it('names no start, no ending and nothing before the first event', () => {
    expect(genericSport.undoneOf(displayOf([]))).toBeNull();
    expect(genericSport.undoneOf(displayOf([start()]))).toBeNull();
    expect(genericSport.undoneOf(displayOf([...PLAYED, forfeit('A', 'retired')]))).toBeNull();
  });

  it('draws generic’s pad, with the transport’s word', () => {
    const view = genericSport.pad(live, { kind: 'sending', count: 1 });
    expect(view.halves[0].label).toBe('Northgate Raiders');
    expect(view.sync).toEqual({ kind: 'sending', count: 1 });
  });
});

/**
 * The tally End match is held at is the fold's; the one it is checked against at the send is `tallyOf`'s. If the two ever
 * read one ledger differently, no End could be sent.
 */
describe('the score on the pad is the ledger’s tally and this phone’s queued points', () => {
  it.each<[string, readonly Spec[], readonly Spec[], Tally, Tally]>([
    ['no point', [start()], [], { first: 0, second: 0 }, { first: 0, second: 0 }],
    ['points', PLAYED, [], { first: 24, second: 21 }, { first: 24, second: 21 }],
    [
      'queued points on top, one of them off',
      PLAYED,
      [points('H', 3), points('A', -1)],
      { first: 24, second: 21 },
      { first: 27, second: 20 },
    ],
    [
      'a point taken back, and points written before the start',
      [points('A', 2), start(), points('H', 5), voiding(3)],
      [points('H', 2)],
      { first: 0, second: 2 },
      { first: 2, second: 2 },
    ],
    [
      'a typed score taken back',
      [...PLAYED, final(42, 38), voiding(4)],
      [points('A', 1)],
      { first: 24, second: 21 },
      { first: 24, second: 22 },
    ],
  ])('%s', (_name, specs, taps, ledgers, shown) => {
    const input = inputOf(specs);
    const fold = genericSport.fold({
      ...input,
      queued: taps.map((tap, at) => queuedOf(`k${at}`, tap)),
    });
    expect(tallyOf(input.ledger, SIDES)).toEqual(ledgers);
    expect(fold.kind === 'folded' && fold.display.score).toEqual(shown);
  });
});
