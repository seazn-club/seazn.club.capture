import { AWARD_REASONS } from '@seazn/engine/core';
import { describe, expect, it } from 'vitest';
import { endingKindOf, undoneTap } from '@/domain/scoring/genericFold';
import type { GenericDone, GenericTap } from '@/domain/scoring/genericTypes';
import {
  SCORE_CFG,
  SCORE_NO_DRAWS_CFG,
  WIN_LOSS_CFG,
  WIN_LOSS_NO_DRAWS_CFG,
} from '@/services/fakeGenericPad';
import {
  AWAY,
  HOME,
  PHONE_LINK,
  TEAMS,
  abandon,
  draw,
  eventId,
  final,
  forfeit,
  judgedLedgerOf,
  ledgerOf,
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
import { displayOf, folded, folding } from '../../../test/genericPadFixtures';

// Generic's fold (S2-10 plan Task 6; design §5 to §7). Every expected value is written out from the design, the plan or a
// match scored by hand, never read back from the fold.

const NO_DRAWS = withCfg(TEAMS, SCORE_NO_DRAWS_CFG);
const WIN_LOSS = withCfg(TEAMS, WIN_LOSS_CFG);
const KNOCKOUT = { ...TEAMS, needsWinner: true } as const;
const WIN_LOSS_NO_DRAWS = withCfg(TEAMS, WIN_LOSS_NO_DRAWS_CFG);

/** A match scored by hand, 9–6. */
const PLAYED: readonly Spec[] = [
  start(),
  points('H', 1),
  points('H', 3),
  points('A', 2),
  points('H', 5),
  points('A', 5),
  points('A', -1),
];
const ENDED: readonly Spec[] = [...PLAYED, settle()];
const at = (home: number, away: number): readonly Spec[] => [
  start(),
  points('H', home),
  points('A', away),
];

const END: GenericTap = { kind: 'end', at: { first: 0, second: 0 } };
const finalOf = (first: number, second: number): GenericTap => ({
  kind: 'final',
  score: { first, second },
});
const pointTo = (side: 'first' | 'second', count: number): GenericTap => ({
  kind: 'points',
  side,
  points: count,
});
const winFor = (winner: 'first' | 'second' | 'draw'): GenericTap => ({ kind: 'result', winner });

/** One of every tap a pad makes. */
const EVERY_TAP: readonly GenericTap[] = [
  { kind: 'start' },
  pointTo('first', 1),
  pointTo('second', -1),
  END,
  finalOf(10, 6),
  winFor('first'),
  winFor('draw'),
];

describe('a match scored by hand', () => {
  it('has the score after each point', () => {
    const scores = PLAYED.slice(1).map((_, i) => {
      const { score, scored, phase } = displayOf(PLAYED.slice(0, i + 2));
      return [`${score.first}–${score.second}`, scored, phase];
    });
    expect(scores).toEqual([
      ['1–0', true, 'live'],
      ['4–0', true, 'live'],
      ['4–2', true, 'live'],
      ['9–2', true, 'live'],
      ['9–7', true, 'live'],
      ['9–6', true, 'live'],
    ]);
  });

  it('is 0–0 with nothing scored before a point, and not started before the start', () => {
    expect(displayOf([])).toMatchObject({
      phase: 'notStarted',
      score: { first: 0, second: 0 },
      scored: false,
      winner: null,
      ending: null,
      timed: null,
      moves: 0,
      own: 0,
      lastTap: null,
      undoable: false,
    });
    expect(displayOf([start()])).toMatchObject({
      phase: 'live',
      score: { first: 0, second: 0 },
      scored: false,
      lastTap: { kind: 'start' },
    });
  });

  it('says each point with the score after it', () => {
    expect(displayOf(PLAYED.slice(0, 3)).lastTap).toEqual({
      kind: 'points',
      side: 'first',
      points: 3,
      after: { first: 4, second: 0 },
    });
    expect(displayOf(PLAYED).lastTap).toEqual({
      kind: 'points',
      side: 'second',
      points: -1,
      after: { first: 9, second: 6 },
    });
  });

  it('is decided by End match, at the score it was ended at', () => {
    expect(displayOf(ENDED)).toMatchObject({
      phase: 'decided',
      winner: 'first',
      ending: null,
      score: { first: 9, second: 6 },
      scored: true,
      lastTap: { kind: 'ended', score: { first: 9, second: 6 } },
    });
  });

  it('is live again at 9–6 with the result taken back, and takes a point', () => {
    const display = displayOf([...ENDED, voiding(8)]);
    expect(display).toMatchObject({
      phase: 'live',
      winner: null,
      score: { first: 9, second: 6 },
      scored: true,
      lastTap: { kind: 'undone', tap: { kind: 'ended', score: { first: 9, second: 6 } } },
    });
    expect(display.takes(pointTo('first', 1))).toBe(true);
    expect(displayOf([...ENDED, voiding(8), points('H', 1)]).score).toEqual({
      first: 10,
      second: 6,
    });
  });

  it('stays decided once the organiser finalizes it, with the last tap still its end', () => {
    const finalize: Spec = { type: 'core.finalize', payload: {} };
    expect(displayOf([...ENDED, finalize])).toMatchObject({
      phase: 'decided',
      winner: 'first',
      score: { first: 9, second: 6 },
      lastTap: { kind: 'ended' },
    });
  });

  it('is the engine’s result again when a point under it is taken back', () => {
    // 1–0, 1–1, 2–1, ended, and the last point voided: 1–1, a draw where one is allowed.
    const specs = [start(), points('H', 1), points('A', 1), points('H', 1), settle(), voiding(4)];
    expect(displayOf(specs)).toMatchObject({
      phase: 'decided',
      winner: null,
      score: { first: 1, second: 1 },
    });
  });
});

describe('takes: the engine’s word on a tap', () => {
  it('before a point: no End match, and a typed 0–0 only where a draw is allowed', () => {
    const allowed = displayOf([start()]);
    expect(allowed.takes(END)).toBe(false);
    expect(allowed.takes(finalOf(0, 0))).toBe(true);
    const none = displayOf([start()], NO_DRAWS);
    expect(none.takes(END)).toBe(false);
    expect(none.takes(finalOf(0, 0))).toBe(false);
  });

  it('at 30–30: End match only where a draw is allowed', () => {
    expect(displayOf(at(30, 30)).takes(END)).toBe(true);
    expect(displayOf(at(30, 30), NO_DRAWS).takes(END)).toBe(false);
    expect(displayOf(at(31, 30), NO_DRAWS).takes(END)).toBe(true);
  });

  it('in a knockout: no level End match and no level final score, though the config allows draws', () => {
    expect(displayOf(at(30, 30), KNOCKOUT).takes(END)).toBe(false);
    expect(displayOf(at(30, 30), KNOCKOUT).takes(finalOf(30, 30))).toBe(false);
    expect(displayOf(at(31, 30), KNOCKOUT).takes(END)).toBe(true);
  });

  it('a level result a void left standing in a knockout still folds, as the server holds it', () => {
    const display = displayOf([...at(30, 30), settle()], KNOCKOUT);
    expect(display).toMatchObject({
      phase: 'decided',
      winner: null,
      score: { first: 30, second: 30 },
    });
  });

  it('a point off only for a side that has one', () => {
    const display = displayOf([start(), points('H', 1)]);
    expect(display.takes(pointTo('first', -1))).toBe(true);
    expect(display.takes(pointTo('second', -1))).toBe(false);
  });

  it('the start only once', () => {
    expect(displayOf([]).takes({ kind: 'start' })).toBe(true);
    expect(displayOf([start()]).takes({ kind: 'start' })).toBe(false);
  });

  it('no tap that is no event at all', () => {
    // 51 is past the most one tap may move.
    expect(displayOf([start()]).takes(pointTo('first', 51))).toBe(false);
  });

  it.each([
    ['a result', ENDED, TEAMS],
    ['a win', [start(), won('H')], WIN_LOSS],
    ['a Time', [...PLAYED, timeCalled()], withCfg(TEAMS, { ...SCORE_CFG, timed: true })],
    ['an abandon', [...PLAYED, abandon()], TEAMS],
    ['a retirement', [...PLAYED, forfeit('H', 'retired')], TEAMS],
  ])('nothing after %s', (_name, specs, bootstrap) => {
    const { takes } = displayOf(specs, bootstrap);
    expect(EVERY_TAP.map((tap) => takes(tap))).toEqual(EVERY_TAP.map(() => false));
  });

  it('is judged over this phone’s queued taps too', () => {
    const { display } = folded({
      ledger: judgedLedgerOf(TEAMS, [start()]),
      queued: [queuedOf('tap', points('A', 1))],
    });
    expect(display.takes(pointTo('second', -1))).toBe(true);
    expect(display.takes(END)).toBe(true);
  });

  it('judges the tap alone, not again the stored event before it', () => {
    // The engine replays a stored line-up change, and would refuse a new one: this sport has none.
    const on = { personId: 'ent-home-p9', slot: 'starting', orderNo: 1 };
    const change = { side: HOME, off: 'ent-home-p1', on };
    const swap: Spec = { type: 'core.lineup.substitution', payload: change };
    const { display } = folded({ ledger: ledgerOf([start(), swap]) });
    expect(display.takes(pointTo('first', 1))).toBe(true);
  });

  it('answers false, and never throws, when the ledger’s bytes turn bad under it', () => {
    let bad = false;
    const scored = points('H', 1).payload as Record<string, unknown>;
    const payload = new Proxy(scored, {
      ownKeys: (target) => {
        if (bad) throw new TypeError('damaged');
        return Reflect.ownKeys(target);
      },
      get: (target, key) => {
        if (bad) throw new TypeError('damaged');
        return Reflect.get(target, key) as unknown;
      },
    });
    const { display } = folded({ ledger: ledgerOf([start(), { type: 'generic.score', payload }]) });
    expect(display.takes(pointTo('first', 1))).toBe(true);
    bad = true;
    expect(display.takes(pointTo('first', 1))).toBe(false);
  });
});

describe('a typed final score', () => {
  const typed = [...at(24, 21), final(42, 38)];

  it('stands over the tally, which comes back when it is taken back', () => {
    expect(displayOf(typed)).toMatchObject({
      phase: 'decided',
      winner: 'first',
      score: { first: 42, second: 38 },
      lastTap: { kind: 'ended', score: { first: 42, second: 38 } },
    });
    expect(displayOf([...typed, voiding(4)])).toMatchObject({
      phase: 'live',
      score: { first: 24, second: 21 },
      lastTap: { kind: 'undone', tap: { kind: 'ended', score: { first: 42, second: 38 } } },
    });
  });

  it('is won by the second side when theirs is higher', () => {
    expect(displayOf([start(), final(3, 8)])).toMatchObject({
      winner: 'second',
      score: { first: 3, second: 8 },
      scored: true,
    });
  });

  it('level is a draw: decided, with no winner', () => {
    expect(displayOf([start(), final(30, 30)])).toMatchObject({
      phase: 'decided',
      winner: null,
      ending: null,
      score: { first: 30, second: 30 },
    });
  });
});

describe('a match won or lost', () => {
  it('is won by the second side, with no score to show', () => {
    expect(displayOf([start(), won('A')], WIN_LOSS_NO_DRAWS)).toMatchObject({
      phase: 'decided',
      winner: 'second',
      score: { first: 0, second: 0 },
      scored: false,
      lastTap: { kind: 'result', winner: 'second' },
    });
  });

  it('is drawn', () => {
    expect(displayOf([start(), draw()], WIN_LOSS)).toMatchObject({
      phase: 'decided',
      winner: null,
      scored: false,
      lastTap: { kind: 'result', winner: 'draw' },
    });
  });

  it('takes either side or a draw, the draw only where one is allowed', () => {
    const choices = [winFor('first'), winFor('second'), winFor('draw')];
    const taken = (display: ReturnType<typeof displayOf>) =>
      choices.map((tap) => display.takes(tap));
    expect(taken(displayOf([start()], WIN_LOSS))).toEqual([true, true, true]);
    expect(taken(displayOf([start()], WIN_LOSS_NO_DRAWS))).toEqual([true, true, false]);
    // A web pad's 2–0 (P11): the engine refuses what it contradicts.
    expect(taken(displayOf([start(), points('H', 2)], WIN_LOSS))).toEqual([true, false, false]);
  });

  it('says who won, not a score, whatever tally the win settled', () => {
    expect(displayOf([start(), points('H', 2), won('H')], WIN_LOSS)).toMatchObject({
      winner: 'first',
      score: { first: 2, second: 0 },
      scored: true,
      lastTap: { kind: 'result', winner: 'first' },
    });
  });

  it('is live again with the win taken back', () => {
    expect(displayOf([start(), won('A'), voiding(2)], WIN_LOSS)).toMatchObject({
      phase: 'live',
      winner: null,
      lastTap: { kind: 'undone', tap: { kind: 'result', winner: 'second' } },
    });
  });
});

describe('the organiser’s endings', () => {
  it('a retirement at 9–6 names the side at fault and keeps the score', () => {
    expect(displayOf([...PLAYED, forfeit('H', 'retired')])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'retired', side: 'first' },
      winner: 'second',
      score: { first: 9, second: 6 },
      lastTap: { kind: 'ending', ending: { kind: 'retired', side: 'first' } },
    });
  });

  it('a walkover before the start is 0–0', () => {
    expect(displayOf([forfeit('A', 'walkover')])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'walkover', side: 'second' },
      winner: 'first',
      score: { first: 0, second: 0 },
      scored: false,
    });
  });

  it.each(['disqualified', 'withdrew'] as const)('%s, in the engine’s own word', (kind) => {
    expect(displayOf([...PLAYED, forfeit('A', kind)])).toMatchObject({
      phase: 'ended',
      ending: { kind, side: 'second' },
      lastTap: { kind: 'ending', ending: { kind, side: 'second' } },
    });
  });

  it('a double walkover is a walkover with no side', () => {
    const both: Spec = { type: 'core.forfeit', payload: { by: 'both', reason: 'walkover' } };
    expect(displayOf([both])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'walkover', side: null },
      winner: null,
      lastTap: { kind: 'ending', ending: { kind: 'walkover', side: null } },
    });
  });

  it('has a word for every reason the engine lists (a new one fails here and is read on purpose)', () => {
    expect([...AWARD_REASONS]).toEqual(['walkover', 'retired', 'disqualified', 'withdrew', 'bye']);
  });

  it('a bye, and a reason this build does not know, are a walkover', () => {
    expect(['bye', 'sabbatical', '', 'toString'].map(endingKindOf)).toEqual([
      'walkover',
      'walkover',
      'walkover',
      'walkover',
    ]);
  });

  it.each([
    ['one that shares nothing', TEAMS],
    [
      'one the division shares the points of, a draw to the engine',
      withCfg(TEAMS, { ...SCORE_CFG, abandonPolicy: 'share' }),
    ],
  ])('an abandoned match is abandoned: %s', (_name, bootstrap) => {
    expect(displayOf([...PLAYED, abandon()], bootstrap)).toMatchObject({
      phase: 'ended',
      ending: { kind: 'abandoned', side: null },
      winner: null,
      score: { first: 9, second: 6 },
      lastTap: { kind: 'ending', ending: { kind: 'abandoned', side: null } },
    });
  });

  it('an abandoned match the organiser settled stays abandoned, with the winner settled on', () => {
    const lots: Spec = { type: 'core.settle', payload: { winner: AWAY, method: 'lot' } };
    expect(displayOf([...PLAYED, abandon(), lots])).toMatchObject({
      phase: 'ended',
      ending: { kind: 'abandoned', side: null },
      winner: 'second',
      score: { first: 9, second: 6 },
    });
  });

  it('an abandon taken back leaves the match live, with no line for it', () => {
    expect(displayOf([...PLAYED, abandon(), voiding(8)])).toMatchObject({
      phase: 'live',
      ending: null,
      lastTap: null,
    });
  });

  it('a Time decides the match at the score played, though the engine still says live', () => {
    const timed = withCfg(TEAMS, { ...SCORE_CFG, timed: true });
    expect(displayOf([...PLAYED, timeCalled()], timed)).toMatchObject({
      phase: 'decided',
      timed: { winner: 'first', first: 9, second: 6 },
      winner: 'first',
      ending: null,
      score: { first: 9, second: 6 },
      lastTap: { kind: 'timeCalled', winner: 'first', first: 9, second: 6 },
    });
  });
});

describe('a tally written before the start (P16)', () => {
  it('leaves the match not started, and stands after the start', () => {
    expect(displayOf([points('A', 2)])).toMatchObject({ phase: 'notStarted' });
    expect(displayOf([points('A', 2), start()])).toMatchObject({
      phase: 'live',
      score: { first: 0, second: 2 },
      scored: true,
    });
  });
});

describe('whether the match moved on', () => {
  const opened = [start(), points('H', 4)];
  const countsOf = (
    specs: readonly Spec[],
    queued: readonly Spec[] = [],
    ownEventIds: readonly string[] = [],
  ) => {
    const { moves, own } = folded({
      ledger: judgedLedgerOf(TEAMS, specs),
      queued: queued.map((spec, i) => queuedOf(`tap-${i}`, spec)),
      ownEventIds,
    }).display;
    return { moves, own };
  };

  it('neither count changes when this phone’s queued point becomes a ledger event', () => {
    const mine = { ...points('A', 2), link: PHONE_LINK };
    expect(countsOf(opened, [points('A', 2)])).toEqual({ moves: 3, own: 1 });
    expect(countsOf([...opened, mine], [], [eventId(3)])).toEqual({ moves: 3, own: 1 });
  });

  it('another link’s point raises `moves` alone', () => {
    expect(countsOf(opened, [], [eventId(2)])).toEqual({ moves: 2, own: 1 });
    expect(countsOf([...opened, points('A', 2)], [], [eventId(2)])).toEqual({ moves: 3, own: 1 });
  });

  it('this phone’s Undo raises both', () => {
    expect(countsOf(opened, [voiding(2)], [eventId(2)])).toEqual({ moves: 3, own: 2 });
  });

  it('a queued tap refused lowers `own`, though another’s event keeps `moves` as it was', () => {
    expect(countsOf(opened, [points('A', 2)])).toEqual({ moves: 3, own: 1 });
    expect(countsOf([...opened, settle()], [points('A', 2)])).toEqual({ moves: 3, own: 0 });
  });
});

describe('Undo', () => {
  it('keeps the words of the point it took back and the score it had left', () => {
    const { display, history } = folded({
      ledger: judgedLedgerOf(TEAMS, [...PLAYED.slice(0, 5), voiding(5)]),
      ownEventIds: [eventId(5)],
    });
    expect(display).toMatchObject({
      score: { first: 4, second: 2 },
      lastTap: {
        kind: 'undone',
        tap: { kind: 'points', side: 'first', points: 5, after: { first: 9, second: 2 } },
      },
    });
    expect(history[0]?.rows[0]).toEqual({
      said: {
        key: 'scoring.generic.last.points',
        vars: { delta: '+5', team: 'Northgate Raiders', score: '9–2' },
      },
      score: null,
      by: 'thisPhone',
      undone: true,
      sending: false,
    });
    expect(history[0]?.rows[1]).toMatchObject({ undone: false, by: 'otherScorer' });
  });

  it('is there only for this phone’s own last event', () => {
    const ledger = judgedLedgerOf(TEAMS, [start(), points('H', 4)]);
    expect(folded({ ledger, ownEventIds: [eventId(2)] }).display.undoable).toBe(true);
    expect(folded({ ledger, ownEventIds: [eventId(1)] }).display.undoable).toBe(false);
  });

  it('names a point or a result, and nothing else', () => {
    const named: readonly GenericDone[] = [
      { kind: 'points', side: 'first', points: 1, after: { first: 1, second: 0 } },
      { kind: 'ended', score: { first: 1, second: 0 } },
      { kind: 'result', winner: 'draw' },
    ];
    expect(named.map(undoneTap)).toEqual(named);
    const silent: readonly GenericDone[] = [
      { kind: 'start' },
      { kind: 'ending', ending: { kind: 'abandoned', side: null } },
      { kind: 'timeCalled', winner: null, first: 1, second: 1 },
    ];
    expect(silent.map(undoneTap)).toEqual([null, null, null]);
  });
});

describe('History', () => {
  it('is one group, the latest first, whatever happened in the match', () => {
    const { history } = folded({ ledger: judgedLedgerOf(TEAMS, ENDED) });
    expect(history.map((group) => group.heading)).toEqual([
      { key: 'scoring.generic.history.heading' },
    ]);
    expect(history[0]?.rows.map((row) => row.said.key)).toEqual([
      'scoring.generic.last.ended',
      ...Array.from({ length: 6 }, () => 'scoring.generic.last.points'),
      'scoring.generic.last.start',
    ]);
  });
});

describe('this phone’s queued taps', () => {
  it('an illegal one is skipped and the next kept', () => {
    const { display, legalQueued, history } = folded({
      ledger: judgedLedgerOf(TEAMS, [start()]),
      queued: [queuedOf('bad', points('H', -1)), queuedOf('good', points('H', 3))],
    });
    expect(legalQueued).toEqual(['good']);
    expect(display).toMatchObject({ score: { first: 3, second: 0 }, moves: 2, undoable: true });
    expect(history[0]?.rows[0]).toMatchObject({ sending: true, by: 'thisPhone' });
  });

  it('a damaged one alone is skipped too, and the match still folds', () => {
    const refuse = () => {
      throw new TypeError('damaged');
    };
    const payload = new Proxy({}, { get: refuse, ownKeys: refuse });
    const { legalQueued, display } = folded({
      ledger: judgedLedgerOf(TEAMS, [start()]),
      queued: [
        queuedOf('bad', { type: 'generic.score', payload }),
        queuedOf('good', points('H', 3)),
      ],
    });
    expect(legalQueued).toEqual(['good']);
    expect(display.score).toEqual({ first: 3, second: 0 });
  });

  it('an illegal one leaves Undo nothing to take back', () => {
    const { display } = folded({
      ledger: judgedLedgerOf(TEAMS, [start()]),
      queued: [queuedOf('bad', points('H', -1))],
    });
    expect(display.undoable).toBe(false);
  });

  it('an undo of what is already undone is not legal', () => {
    const { legalQueued } = folded({
      ledger: judgedLedgerOf(TEAMS, [start(), points('H', 4), voiding(2)]),
      queued: [queuedOf('again', voiding(2))],
    });
    expect(legalQueued).toEqual([]);
  });

  it('an undo that would leave a side below 0 is not legal', () => {
    const { legalQueued } = folded({
      ledger: judgedLedgerOf(TEAMS, [start(), points('H', 1), points('H', -1)]),
      queued: [queuedOf('undo', voiding(2))],
    });
    expect(legalQueued).toEqual([]);
  });
});

describe('the sides', () => {
  it('are the teams by name, never their players (PF2)', () => {
    // Each team lists three players.
    expect(TEAMS.sides.home?.members).toHaveLength(3);
    expect(displayOf([]).sides).toEqual({
      first: { players: ['Northgate Raiders'] },
      second: { players: ['Riverside Bulls'] },
    });
  });
});

describe('a match that cannot be folded', () => {
  it('has a seat with no entrant', () => {
    const { home } = TEAMS.sides;
    expect(folding({ bootstrap: { ...TEAMS, sides: { home, away: null } } })).toEqual({
      kind: 'unfoldable',
      reason: 'sides',
    });
  });

  it('has a config the engine refuses', () => {
    expect(folding({ bootstrap: withCfg(TEAMS, {}) })).toEqual({
      kind: 'unfoldable',
      reason: 'cfg',
    });
  });

  it('has a ledger the engine refuses, by its code', () => {
    expect(folding({ ledger: ledgerOf([start(), points('H', -1)]) })).toEqual({
      kind: 'unfoldable',
      reason: 'ledger',
      detail: 'engine:INVALID_EVENT',
    });
  });

  it('has damaged data, by the error’s name and not its words, a queued tap on top or not', () => {
    const refuse = () => {
      throw new TypeError('damaged');
    };
    const ledger = ledgerOf([start(), points('H', 4)]).map((event) => ({
      ...event,
      payload: new Proxy({}, { get: refuse, ownKeys: refuse }),
    }));
    const unfoldable = { kind: 'unfoldable', reason: 'ledger', detail: 'damaged:TypeError' };
    expect(folding({ ledger })).toEqual(unfoldable);
    expect(folding({ ledger, queued: [queuedOf('tap', points('H', 4))] })).toEqual(unfoldable);
  });
});
