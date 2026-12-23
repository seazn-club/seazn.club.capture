import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodDoneOf } from '@/domain/scoring/periodDone';
import { periodLedgerPhase } from '@/domain/scoring/periodFold';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import {
  HOCKEY_SO,
  LEAGUE,
  MATCH,
  NO_SHEET,
  NO_SLOTS,
  abandon,
  advance,
  at,
  attempt,
  clock,
  eventId,
  forfeit,
  goal,
  ledgerOf,
  queuedOf,
  start,
  suspension,
  suspensionEnd,
  voiding,
  withCfg,
  type Spec,
  settle,
} from '../../../test/hockeyLedger';
import {
  A,
  H,
  DRAWN,
  PUSH_BACK,
  TO_SHOOTOUT,
  displayOf,
  folding,
} from '../../../test/hockeyPadFixtures';

/**
 * The fold of the sports played in periods, on field hockey's facts (S2-8 design §4, §6; plan Task 3). Every expected value
 * is written out from the FIH's rules, the design or the plan's rulings, never computed by the fold.
 */
const player = (personId: string, name: string, number: number, keeper = false) => ({
  personId,
  name,
  number,
  keeper,
});

describe('the phase', () => {
  it('an empty ledger is not started, with nothing to undo or advance', () => {
    expect(displayOf([])).toMatchObject({
      phase: 'notStarted',
      enginePhase: 'pre',
      score: { first: 0, second: 0 },
      shootout: null,
      nextAdvance: null,
      lastTap: null,
      undoable: false,
      kickedOff: false,
      ledgerTip: 0,
    });
  });

  it('the start opens the first quarter, the clock stopped at 0', () => {
    const display = displayOf([start()]);
    expect(display).toMatchObject({
      phase: 'play',
      enginePhase: 'Q1',
      nextAdvance: 'Q2',
      kickedOff: false,
      clock: { anchor: null, started: false, asOf: null },
      phases: ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'SHOOTOUT'],
    });
    expect(display.context).toMatchObject({
      round: 'Quarter-final',
      sides: ['Home HC', 'Away HC'],
    });
  });

  it('a running clock is the anchor, and a period end stops it and opens the next', () => {
    const running = displayOf(PUSH_BACK);
    expect(running.clock).toMatchObject({
      anchor: { period: 'Q1', elapsed: 0, running: true, base: 'server' },
      started: true,
      asOf: { period: 'Q1', elapsed: 0 },
    });
    expect(running.kickedOff).toBe(true);
    const ended = displayOf([...PUSH_BACK, advance('Q2', at('Q1', 900))]);
    expect(ended).toMatchObject({
      enginePhase: 'Q2',
      nextAdvance: 'Q3',
      clock: { anchor: null, started: false, asOf: { period: 'Q1', elapsed: 900 } },
    });
  });

  it('an undone Pause leaves the clock running from its Start', () => {
    const undone = [...PUSH_BACK, clock(false, at('Q1', 90)), voiding(eventId(3))];
    expect(displayOf(undone).clock.anchor).toMatchObject({ elapsed: 0, running: true });
  });

  it('a card before the start does not kick off a match', () => {
    const card = suspension({ by: 'H', class: 'green', at: at('pre', 0) });
    expect(displayOf([card])).toMatchObject({ phase: 'notStarted', kickedOff: false });
  });

  it('an undone event does not kick off a match', () => {
    const undone = [start(), goal({ by: 'H', kind: 'fg' }), voiding(eventId(2))];
    expect(displayOf(undone)).toMatchObject({ kickedOff: false, score: { first: 0, second: 0 } });
  });

  it('periodLedgerPhase is the engine’s phase after the ledger alone, or null', () => {
    const phase = periodLedgerPhase(HOCKEY, MATCH, ledgerOf([start(), advance('Q2')]));
    expect(phase).toBe('Q2');
    expect(periodLedgerPhase(HOCKEY, withCfg(MATCH, null), [])).toBeNull();
    expect(periodLedgerPhase(HOCKEY, MATCH, ledgerOf([advance('Q2')]))).toBeNull();
  });
});

describe('the score', () => {
  it('an own goal by away and a stroke by home make it 2–0, and the last tap names the side credited', () => {
    const own = [start(), goal({ by: 'A', kind: 'og', person: A(4), at: at('Q1', 60) })];
    expect(displayOf(own)).toMatchObject({
      score: { first: 1, second: 0 },
      lastTap: {
        kind: 'goal',
        side: 'first',
        goalKind: 'og',
        person: { personId: 'A-p4', name: 'Away Player 4', number: 4 },
        at: { period: 'Q1', elapsed: 60 },
      },
    });
    const both = displayOf([...own, goal({ by: 'H', kind: 'stroke' })]);
    expect(both.score).toEqual({ first: 2, second: 0 });
    expect(both.lastTap).toEqual({
      kind: 'goal',
      side: 'first',
      goalKind: 'stroke',
      person: null,
      at: null,
    });
  });

  it('is the engine’s, with the shoot-out’s tally left out of it', () => {
    const goals = [goal({ by: 'H', kind: 'fg' }), goal({ by: 'A', kind: 'pc' })];
    const taken = [attempt({ by: 'A', scored: true })];
    const display = displayOf([start(), ...goals, ...TO_SHOOTOUT.slice(1), ...taken]);
    expect(display.score).toEqual({ first: 1, second: 1 });
    expect(display.shootout?.scored).toEqual({ first: 0, second: 1 });
  });
});

describe('the teams', () => {
  it('list the whole team sheet, starters first, then the bench, the goalkeeper marked', () => {
    const benchFirst = [...MATCH.sides.home!.lineup].reverse();
    const home = { ...MATCH.sides.home!, lineup: benchFirst };
    const display = displayOf([start()], { ...MATCH, sides: { ...MATCH.sides, home } });
    const { first, second } = display.sides;
    expect(first).toMatchObject({ entrantId: 'ent-home', name: 'Home HC', sheet: true });
    // The sheet's own order within each: 11 down to 1, then 16 down to 12.
    expect(first.players.map((p) => p.number)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 16, 15, 14, 13, 12,
    ]);
    expect(first.players[10]).toEqual(player('H-p1', 'Home Player 1', 1, true));
    expect(first.players[0]).toEqual(player('H-p11', 'Home Player 11', 11));
    expect(second.players).toHaveLength(16);
  });

  it('leave out a coach, who is still named on a card another screen gave', () => {
    const home = MATCH.sides.home!;
    const lineup = home.lineup.map((row) =>
      row.personId === H(16) ? { ...row, role: 'coach' as const } : row,
    );
    const bootstrap = { ...MATCH, sides: { ...MATCH.sides, home: { ...home, lineup } } };
    const display = displayOf(
      [start(), suspension({ by: 'H', class: 'green', person: H(16) })],
      bootstrap,
    );
    expect(display.sides.first.players).toHaveLength(15);
    expect(display.sides.first.players.map((p) => p.personId)).not.toContain('H-p16');
    expect(display.sides.first.suspensions[0]?.person?.name).toBe('Home Player 16');
  });

  it('have no team sheet when the bootstrap sends none', () => {
    expect(displayOf([start()], NO_SHEET).sides.first).toMatchObject({ sheet: false, players: [] });
    expect(displayOf([start()], NO_SLOTS).sides.first.sheet).toBe(false);
  });

  it('say who the engine says already has a green card, on their own side', () => {
    const display = displayOf([
      start(),
      suspension({ by: 'A', class: 'green', person: A(7) }),
      suspension({ by: 'H', class: 'yellow', person: H(7) }),
    ]);
    expect(display.sides.first.escalated).toEqual([]);
    expect(display.sides.second.escalated).toEqual(['A-p7']);
  });
});

describe('suspensions', () => {
  it('a yellow at 0:00 makes it 10 v 11 until 5:00, with no new event', () => {
    const display = displayOf([
      start(),
      suspension({ by: 'A', class: 'yellow', person: A(5), at: at('Q1', 0) }),
    ]);
    expect(display.sides.first.suspensions).toEqual([]);
    expect(display.sides.second.suspensions).toEqual([
      {
        class: 'yellow',
        person: player('A-p5', 'Away Player 5', 5),
        expiresAt: { period: 'Q1', elapsed: 300 },
        permanent: false,
      },
    ]);
    expect(display.strengthAt(at('Q1', 299))).toBe('11v10');
    expect(display.strengthAt(at('Q1', 300))).toBeNull();
    expect(display.strengthAt(null)).toBe('11v10');
  });

  it('one of two that is over leaves the other counted', () => {
    const display = displayOf([
      start(),
      suspension({ by: 'H', class: 'green', at: at('Q1', 0) }),
      suspension({ by: 'H', class: 'yellow', at: at('Q1', 0) }),
    ]);
    expect(display.strengthAt(at('Q1', 119))).toBe('9v11');
    expect(display.strengthAt(at('Q1', 120))).toBe('10v11');
  });

  it('one that runs past its period counts on into the next, until its time is up', () => {
    const card = suspension({ by: 'H', class: 'yellow', at: at('Q1', 800) });
    const display = displayOf([start(), card, advance('Q2', at('Q1', 900))]);
    // Five minutes from 800 of 900: the last 200 s are the second quarter's.
    expect(display.strengthAt(at('Q2', 0))).toBe('10v11');
    expect(display.strengthAt(at('Q2', 199))).toBe('10v11');
    expect(display.strengthAt(at('Q2', 200))).toBeNull();
  });

  it('one given with no time counts at every time, since nothing says when it is over', () => {
    const display = displayOf([start(), suspension({ by: 'H', class: 'green' })]);
    expect(display.sides.first.suspensions[0]).toMatchObject({ expiresAt: null, permanent: false });
    for (const now of [null, at('Q1', 0), at('Q1', 899), at('Q4', 899)]) {
      expect(display.strengthAt(now)).toBe('10v11');
    }
  });

  it('a red is permanent and counts at every later time', () => {
    const display = displayOf([start(), suspension({ by: 'H', class: 'red', at: at('Q1', 60) })]);
    expect(display.sides.first.suspensions).toEqual([
      { class: 'red', person: null, expiresAt: null, permanent: true },
    ]);
    for (const now of [at('Q1', 61), at('Q4', 900), at('SHOOTOUT', 0)]) {
      expect(display.strengthAt(now)).toBe('10v11');
    }
  });

  it('the teams are even with none', () => {
    expect(displayOf([start()]).strengthAt(at('Q1', 0))).toBeNull();
  });
});

describe('untouched (ruling 294, plan P2 as amended)', () => {
  const Q2 = [...PUSH_BACK, goal({ by: 'H', kind: 'fg' }), advance('Q2', at('Q1', 900))];
  const NO_CLOCK = [start(), advance('Q2')];
  const undoneClock = [start(), clock(true, at('Q1', 0)), voiding(eventId(2)), advance('Q2')];
  const lineChange: Spec = {
    type: 'core.lineup.substitution',
    payload: {
      side: 'ent-home',
      off: H(2),
      on: { personId: H(12), slot: 'starting', orderNo: 2 },
    },
  };
  const card = (more: { at?: ReturnType<typeof at> } = {}) =>
    suspension({ by: 'H', class: 'green', ...more });

  it.each<[string, readonly Spec[], boolean]>([
    ['before the start', [], true],
    ['after the start', [start()], true],
    ['after the start, a card with no time before it', [card(), start()], true],
    ['after a period’s end', Q2, true],
    ['after a card at 0', [...Q2, card({ at: at('Q2', 0) })], true],
    [
      'after a card at 0 and its end at 0',
      [
        ...Q2,
        card({ at: at('Q2', 0) }),
        suspensionEnd({ by: 'H', class: 'green', at: at('Q2', 0) }),
      ],
      true,
    ],
    ['after an undone Start', [...Q2, clock(true, at('Q2', 0)), voiding(eventId(5))], true],
    ['after the shoot-out opens', TO_SHOOTOUT, true],
    ['after a card with no time, the clock used before', [...Q2, card()], true],
    ['after a card with no time and no clock in the match', [...NO_CLOCK, card()], false],
    ['after an organiser’s note', [...Q2, { type: 'core.note', payload: { text: 'Rain' } }], true],
    [
      'after an organiser’s note, with no clock in the match',
      [...NO_CLOCK, { type: 'core.note', payload: { text: 'Rain' } }],
      true,
    ],
    ['after a line change', [...Q2, lineChange], true],
    ['after an undone clock, with a card with no time', [...undoneClock, card()], false],
    ['after a card later than 0', [...Q2, card({ at: at('Q2', 1) })], false],
    [
      'after a goal another screen stamped in the period before',
      [...Q2, goal({ by: 'A', kind: 'fg', at: at('Q1', 900) })],
      true,
    ],
    [
      'after a goal of the last period sent without its time, the clock used before',
      [...Q2, goal({ by: 'A', kind: 'fg' })],
      true,
    ],
    [
      'after the same goal with no clock in the match',
      [...NO_CLOCK, goal({ by: 'A', kind: 'fg' })],
      false,
    ],
    ['after a goal at 0', [...Q2, goal({ by: 'A', kind: 'fg', at: at('Q2', 0) })], true],
    ['after a goal later than 0', [...Q2, goal({ by: 'A', kind: 'fg', at: at('Q2', 1) })], false],
    ['after the clock started', [...Q2, clock(true, at('Q2', 0))], false],
    ['after a Start, then a Pause', [...Q2, clock(true, at('Q2', 0)), clock(false)], false],
    ['after an undone period’s end, back in a period played', [...Q2, voiding(eventId(4))], false],
  ])('%s', (_what, specs, untouched) => {
    expect(displayOf(specs).untouched).toBe(untouched);
  });
});

describe('the shoot-out', () => {
  it('a retake keeps its team’s turn and stays in the kicks, void', () => {
    const display = displayOf([
      ...TO_SHOOTOUT,
      attempt({ by: 'H', scored: true }),
      attempt({ by: 'A', scored: false, void: true }),
    ]);
    expect(display.phase).toBe('shootout');
    expect(display.shootout).toEqual({
      kicks: [
        { side: 'first', scored: true, void: false },
        { side: 'second', scored: false, void: true },
      ],
      next: 'second',
      scored: { first: 1, second: 0 },
    });
  });

  it('names no team before the first attempt, and advances no period', () => {
    const display = displayOf(TO_SHOOTOUT);
    expect(display.shootout).toEqual({ kicks: [], next: null, scored: { first: 0, second: 0 } });
    expect(display.nextAdvance).toBeNull();
  });
});

describe('the last tap', () => {
  it('an undone goal is said as undone, with what it was', () => {
    const specs = [start(), goal({ by: 'H', kind: 'fg' }), voiding(eventId(2))];
    expect(displayOf(specs).lastTap).toEqual({
      kind: 'undone',
      tap: { kind: 'goal', side: 'first', goalKind: 'fg', person: null, at: null },
    });
  });

  it('an undone start says nothing: the Start screen is back', () => {
    expect(displayOf([start(), voiding(eventId(1))])).toMatchObject({
      phase: 'notStarted',
      lastTap: null,
    });
  });

  it('a clock event that only moves the time is a correction', () => {
    const corrected = displayOf([...PUSH_BACK, clock(true, at('Q1', 90))]);
    expect(corrected.lastTap).toEqual({ kind: 'clockCorrect', at: { period: 'Q1', elapsed: 90 } });
    const paused = displayOf([...PUSH_BACK, clock(false, at('Q1', 90))]);
    expect(paused.lastTap).toEqual({
      kind: 'clock',
      running: false,
      at: { period: 'Q1', elapsed: 90 },
    });
  });
});

describe('the organiser’s endings', () => {
  const level = [start(), goal({ by: 'H', kind: 'fg' }), goal({ by: 'A', kind: 'fg' })];

  // The engine's official score: FIH credits a forfeit 5–0, a retirement and a disqualification included.
  it.each<[string, readonly Spec[], object, readonly [number, number]]>([
    [
      'a walkover before the start',
      [forfeit('A', 'walkover')],
      { ending: 'walkover', side: 'second' },
      [5, 0],
    ],
    [
      'a walkover by both',
      [forfeit('both', 'walkover')],
      { ending: 'doubleWalkover', side: null },
      [0, 0],
    ],
    [
      'a retirement',
      [...level, forfeit('H', 'retired')],
      { ending: 'retired', side: 'first' },
      [0, 5],
    ],
    [
      'a disqualification',
      [...level, forfeit('A', 'disqualified')],
      { ending: 'disqualified', side: 'second' },
      [5, 0],
    ],
    [
      'a withdrawal',
      [...level, forfeit('H', 'withdrew')],
      { ending: 'withdrew', side: 'first' },
      [0, 5],
    ],
    ['an abandon', [...level, abandon('weather')], { ending: 'abandoned', side: null }, [1, 1]],
  ])('%s decides the match and is named', (_what, specs, named, [first, second]) => {
    const display = displayOf(specs);
    expect(display.phase).toBe('decided');
    expect(display.lastTap).toEqual({ kind: 'ending', ...named });
    expect(display.score).toEqual({ first, second });
  });

  it('an abandon that stands as a draw is still named, never a plain draw', () => {
    const award = withCfg(MATCH, { abandonPolicy: 'award' });
    const display = displayOf([...level, abandon('weather')], award);
    expect(display).toMatchObject({ phase: 'decided', enginePhase: 'done' });
    expect(display.lastTap).toEqual({ kind: 'ending', ending: 'abandoned', side: null });
  });

  it.each<['lot' | 'higher_seed' | 'organiser']>([['lot'], ['higher_seed'], ['organiser']])(
    'a draw settled by %s names who went through and how, the score as played',
    (method) => {
      const display = displayOf([...DRAWN, settle('A', method)], withCfg(MATCH, LEAGUE));
      expect(display).toMatchObject({ phase: 'decided', score: { first: 1, second: 1 } });
      expect(display.lastTap).toEqual({ kind: 'settled', winner: 'second', method });
    },
  );

  it.each<['lot' | 'higher_seed' | 'organiser']>([['lot'], ['higher_seed'], ['organiser']])(
    'an abandoned match settled by %s is named by the settle',
    (method) => {
      const display = displayOf([...level, abandon('weather'), settle('H', method)]);
      expect(display).toMatchObject({ phase: 'decided', score: { first: 1, second: 1 } });
      expect(display.lastTap).toEqual({ kind: 'settled', winner: 'first', method });
    },
  );

  it('a withdrawal over a drawn result shows the score the engine gives the match, and is named', () => {
    const display = displayOf([...DRAWN, forfeit('H', 'withdrew')], withCfg(MATCH, LEAGUE));
    expect(display).toMatchObject({ phase: 'decided', score: { first: 0, second: 5 } });
    expect(display.lastTap).toEqual({ kind: 'ending', ending: 'withdrew', side: 'first' });
  });

  it('a finalized match keeps the last tap that ended it', () => {
    const finalized: Spec = { type: 'core.finalize', payload: {} };
    const display = displayOf(
      [...TO_SHOOTOUT.slice(0, 4), goal({ by: 'H', kind: 'fg' }), advance('FT'), finalized],
      withCfg(MATCH, LEAGUE),
    );
    expect(display).toMatchObject({ phase: 'decided', enginePhase: 'final' });
    expect(display.lastTap).toEqual({ kind: 'period', ended: 'Q4', at: null });
  });
});

describe('an event of an entrant this match does not have', () => {
  it.each<[string, Spec]>([
    ['a shot', { type: 'hockey.shot', payload: { by: 'ent-stranger', outcome: 'saved' } }],
    ['a settle', { type: 'core.settle', payload: { winner: 'ent-stranger', method: 'lot' } }],
  ])('%s has no words, rather than the wrong team’s', (_what, spec) => {
    const [stranger] = ledgerOf([spec]).map((event) => envelopeOf('fixture', event));
    const nobody = { first: new Map(), second: new Map() };
    const people = { entrants: { first: 'ent-home', second: 'ent-away' }, players: nobody };
    expect(periodDoneOf(HOCKEY, people, stranger!, 'Q1')).toBeNull();
  });
});

describe('a match that does not fold', () => {
  it('says why: a missing entrant, a config the engine refuses, a ledger it will not replay', () => {
    const bye = { ...MATCH, sides: { ...MATCH.sides, away: null } };
    expect(folding({ bootstrap: bye })).toEqual({ kind: 'unfoldable', reason: 'sides' });
    const bad = withCfg(MATCH, { ...HOCKEY_SO, periods: { count: 5, minutes: 15 } });
    expect(folding({ bootstrap: bad })).toEqual({ kind: 'unfoldable', reason: 'cfg' });
    const ledger = ledgerOf([goal({ by: 'H', kind: 'fg' })]);
    expect(folding({ ledger })).toEqual({ kind: 'unfoldable', reason: 'ledger' });
  });

  it('a ledger another sport’s event is in is refused, with a tap waiting on it', () => {
    const ledger = ledgerOf([start(), { type: 'icehockey.goal', payload: { by: 'ent-home' } }]);
    const queued = [queuedOf('t1', goal({ by: 'H', kind: 'fg' }))];
    expect(folding({ ledger, queued })).toEqual({ kind: 'unfoldable', reason: 'ledger' });
  });
});

describe('a red card', () => {
  const numbers = (specs: readonly Spec[]) =>
    displayOf(specs).sides.first.players.map(({ number }) => number);
  const card = (key: string) => suspension({ by: 'H', class: key, person: 'H-p9' });

  it('leaves its player out of the lists for the rest of the match; a green or a yellow does not', () => {
    expect(numbers(PUSH_BACK)).toContain(9);
    for (const key of ['green', 'yellow'])
      expect(numbers([...PUSH_BACK, card(key)]), key).toContain(9);
    const red = [...PUSH_BACK, card('red')];
    expect(numbers(red)).toEqual(numbers(PUSH_BACK).filter((number) => number !== 9));
    expect(displayOf(red).sides.second.players).toHaveLength(16);
    // Nor in the card's own step: only ice hockey's rules give one player two (ruling R33).
    const { players, penalised } = displayOf(red).sides.first;
    expect(penalised).toEqual(players);
    expect(numbers([...red, voiding(eventId(red.length))])).toContain(9);
  });
});
