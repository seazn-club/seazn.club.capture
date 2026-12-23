import { foldMatch } from '@seazn/engine/core';
import { hockeyPadRules } from '@seazn/engine/pad';
import { hockey } from '@seazn/engine/sports/hockey';
import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import {
  orderedClasses,
  periodCfg,
  periodModule,
  periodRefusalOf,
} from '@/domain/scoring/periodEngine';
import { periodLengths } from '@/domain/scoring/periodTime';
import type { PeriodCfg } from '@/domain/scoring/periodTypes';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import { teamSheetOf } from '@/domain/scoring/teamSheet';
import {
  AWAY,
  HOCKEY_SO,
  HOME,
  LEAGUE,
  advance,
  at,
  attempt,
  clock,
  goal,
  ledgerOf,
  setPiece,
  shot,
  start,
  suspension,
  suspensionEnd,
  type At,
  type Spec,
} from '../../../test/hockeyLedger';

/**
 * What the phone relies on of the engine's field hockey (12.1.0; S2-8 design §6), held here so an engine bump that moves
 * one of these fails before a scorer meets it. Every expected value is a literal from the design or the FIH's rules.
 */
const FIXTURE = 'fx-hk-1';
const LINEUPS = { home: teamSheetOf(HOME).lineup, away: teamSheetOf(AWAY).lineup };
const envelopes = (specs: readonly Spec[]) =>
  ledgerOf(specs).map((event) => envelopeOf(FIXTURE, event));

const stateAfter = (specs: readonly Spec[], raw: unknown = LEAGUE) =>
  foldMatch(hockey, hockey.configSchema.parse(raw), LINEUPS, envelopes(specs));
const detailAfter = (specs: readonly Spec[], raw: unknown = LEAGUE) =>
  hockey.summary(stateAfter(specs, raw)).detail;

function cfgOf(raw: unknown): PeriodCfg {
  const cfg = periodCfg(HOCKEY, raw);
  if (cfg === null) throw new Error('the schema refused the test’s config');
  return cfg;
}
const refusalAfter = (specs: readonly Spec[], raw: unknown = LEAGUE) =>
  periodRefusalOf(
    HOCKEY,
    { fixtureId: FIXTURE, cfg: cfgOf(raw), lineups: LINEUPS },
    envelopes(specs),
  );

/** The ends of the periods before the shoot-out: a goalless match of four quarters. */
const TO_SHOOTOUT = [start(), advance('Q2'), advance('Q3'), advance('Q4'), advance('FT')];

describe('goals', () => {
  it('a goal with no kind is refused GOAL_KIND_REQUIRED', () => {
    expect(refusalAfter([start(), goal({ by: 'H' })])).toEqual({
      code: 'GOAL_KIND_REQUIRED',
      reason: null,
    });
    expect(refusalAfter([start(), goal({ by: 'H', kind: 'fg' })])).toBeNull();
  });

  it('an own goal struck by home credits away', () => {
    expect(stateAfter([start(), goal({ by: 'H', kind: 'og' })]).goals).toEqual({
      home: 0,
      away: 1,
    });
  });

  it('a scored shot or stroke moves no goal', () => {
    const state = stateAfter([
      start(),
      shot({ by: 'H', outcome: 'scored' }),
      setPiece({ by: 'H', kind: 'stroke', outcome: 'scored' }),
    ]);
    expect(state.goals).toEqual({ home: 0, away: 0 });
    expect(state.setPieces?.home.stroke).toEqual({ awarded: 1, scored: 1, resolved: 1 });
  });

  it('a corner alone adds one awarded and none resolved', () => {
    const { setPieces } = stateAfter([start(), setPiece({ by: 'H', kind: 'pc' })]);
    expect(setPieces).toEqual({ home: { pc: { awarded: 1, scored: 0, resolved: 0 } }, away: {} });
  });
});

/**
 * The state's optional fields the phone reads. The compiler cannot hold these to the engine (`periodTypes.ts`): one it
 * renamed would read as absent, so each is set by an event and read back here.
 */
describe('the state’s optional fields', () => {
  it('`asOf` holds the last stamp, and an unstamped event leaves it', () => {
    expect(stateAfter([start()])).not.toHaveProperty('asOf');
    const played = [
      start(),
      clock(true, at('Q1', 0)),
      goal({ by: 'H', kind: 'fg', at: at('Q1', 65) }),
    ];
    expect(stateAfter(played).asOf).toEqual({ period: 'Q1', elapsed: 65 });
    expect(stateAfter([...played, goal({ by: 'A', kind: 'fg' })]).asOf).toEqual({
      period: 'Q1',
      elapsed: 65,
    });
  });

  it('a retake stays among the attempts, void', () => {
    const { shootout } = stateAfter(
      [
        ...TO_SHOOTOUT,
        attempt({ by: 'H', scored: true, person: 'H-p9' }),
        attempt({ by: 'A', scored: false, void: true }),
      ],
      HOCKEY_SO,
    );
    expect(shootout?.kicks).toEqual([
      { side: 'home', scored: true, person: 'H-p9' },
      { side: 'away', scored: false, void: true },
    ]);
  });

  it('a card keeps its player, its reason and the minutes the umpire gave', () => {
    const state = stateAfter([
      start(),
      suspension({ by: 'A', class: 'yellow', person: 'A-p7', reason: 'dissent', minutes: 10 }),
    ]);
    const kept = {
      side: 'away',
      classKey: 'yellow',
      person: 'A-p7',
      reason: 'dissent',
      minutes: 10,
    };
    expect(state.cardLog).toEqual([kept]);
    expect(state.suspensions).toEqual([{ ...kept, teamShort: true, permanent: false }]);
  });
});

describe('a suspension’s time', () => {
  it('a yellow at Q1 14:00 ends at Q2 4:00: what is left is carried', () => {
    const state = stateAfter([
      start(),
      suspension({ by: 'H', class: 'yellow', at: at('Q1', 840) }),
    ]);
    expect(state.suspensions).toEqual([
      {
        side: 'home',
        classKey: 'yellow',
        teamShort: true,
        permanent: false,
        startedAt: { period: 'Q1', elapsed: 840 },
        expiresAt: { period: 'Q2', elapsed: 240 },
      },
    ]);
  });

  it('a yellow of 10 minutes at Q1 14:00 ends at Q2 9:00: the umpire’s minutes, not the class’s', () => {
    const { suspensions } = stateAfter([
      start(),
      suspension({ by: 'H', class: 'yellow', minutes: 10, at: at('Q1', 840) }),
    ]);
    expect(suspensions[0]?.expiresAt).toEqual({ period: 'Q2', elapsed: 540 });
  });

  it('one given in the break, stamped at 0 of the next period, is served from its start', () => {
    const { suspensions } = stateAfter([
      start(),
      advance('Q2'),
      suspension({ by: 'H', class: 'yellow', at: at('Q2', 0) }),
    ]);
    expect(suspensions[0]?.expiresAt).toEqual({ period: 'Q2', elapsed: 300 });
  });

  it('one with no time has no expiry, and still runs at the match’s end', () => {
    const state = stateAfter([
      start(),
      suspension({ by: 'H', class: 'yellow' }),
      suspension({ by: 'A', class: 'yellow', at: at('Q1', 60) }),
      advance('Q2'),
      advance('Q3'),
      advance('Q4'),
      advance('FT'),
    ]);
    expect(state.outcome).toEqual({ kind: 'draw' });
    expect(state.suspensions).toHaveLength(1);
    expect(state.suspensions[0]).not.toHaveProperty('expiresAt');
    expect(state.suspensions[0]?.side).toBe('home');
  });

  it('one stamped in the shoot-out is over at once', () => {
    const { suspensions } = stateAfter(
      [...TO_SHOOTOUT, suspension({ by: 'H', class: 'yellow', at: at('SHOOTOUT', 0) })],
      HOCKEY_SO,
    );
    expect(suspensions[0]?.expiresAt).toEqual({ period: 'SHOOTOUT', elapsed: 0 });
  });

  it('a red is permanent, with no expiry', () => {
    const { suspensions } = stateAfter([
      start(),
      suspension({ by: 'H', class: 'red', at: at('Q1', 60) }),
    ]);
    expect(suspensions[0]).toMatchObject({ classKey: 'red', permanent: true });
    expect(suspensions[0]).not.toHaveProperty('expiresAt');
  });

  it('an end with no person ends the first running one of its class, a named one included', () => {
    const { suspensions } = stateAfter([
      start(),
      suspension({ by: 'H', class: 'green', person: 'H-p2' }),
      suspension({ by: 'A', class: 'yellow', person: 'A-p3' }),
      suspension({ by: 'H', class: 'yellow', person: 'H-p4' }),
      suspension({ by: 'H', class: 'yellow' }),
      suspension({ by: 'H', class: 'yellow', person: 'H-p5' }),
      suspensionEnd({ by: 'H', class: 'yellow' }),
    ]);
    expect(suspensions.map(({ classKey, person }) => [classKey, person])).toEqual([
      ['green', 'H-p2'],
      ['yellow', 'A-p3'],
      ['yellow', undefined],
      ['yellow', 'H-p5'],
    ]);
  });
});

/**
 * The phone's `periodLengths` mirrors a table the engine keeps private (design §6.1). A yellow of 300 s that starts
 * late in a period and ends in the next says how long the engine takes the period to be: what was served before the
 * whistle is what is not left after it. Each row's length and expiry are written out from the config.
 */
describe('each period is as long as the engine takes it to be', () => {
  const OVERTIMES = { overtime: { kind: 'periods', count: 2, minutes: 5 } };
  const uniform = { periodSeconds: { Q1: 600, Q2: 600, Q3: 600, Q4: 600 }, ...OVERTIMES };
  const odd = { periodSeconds: { Q2: 720, OT1: 360 }, ...OVERTIMES };

  const REGULATION = ['Q2', 'Q3', 'Q4', 'OT1', 'OT2'];
  const upTo = (period: string): Spec[] =>
    REGULATION.slice(0, REGULATION.indexOf(period) + 1).map((to) =>
      // The fourth quarter ends at full time; the engine opens overtime itself.
      advance(to === 'OT1' ? 'FT' : to),
    );

  it.each<[string, unknown, At, number, At]>([
    ['uniform Q1', uniform, at('Q1', 800), 900, at('Q2', 200)],
    ['uniform Q2', uniform, at('Q2', 800), 900, at('Q3', 200)],
    ['uniform Q3', uniform, at('Q3', 800), 900, at('Q4', 200)],
    ['uniform Q4', uniform, at('Q4', 800), 900, at('OT1', 200)],
    ['uniform OT1', uniform, at('OT1', 200), 300, at('OT2', 200)],
    ['odd Q1', odd, at('Q1', 800), 900, at('Q2', 200)],
    ['odd Q2', odd, at('Q2', 700), 720, at('Q3', 280)],
    ['odd Q3', odd, at('Q3', 800), 900, at('Q4', 200)],
    ['odd Q4', odd, at('Q4', 800), 900, at('OT1', 200)],
    ['odd OT1', odd, at('OT1', 200), 360, at('OT2', 140)],
  ])('%s', (_what, raw, given, length, expires) => {
    const { suspensions } = stateAfter(
      [start(), ...upTo(given.period), suspension({ by: 'H', class: 'yellow', at: given })],
      raw,
    );
    expect(suspensions[0]?.expiresAt).toEqual(expires);
    const cfg = cfgOf(raw);
    expect(periodLengths(cfg, HOCKEY.module.playPhases(cfg))[given.period]).toBe(length);
  });
});

/**
 * Every phase a stamp can name is in the order `restampAt` reads: a phase missing from it would leave a stale stamp
 * where it is. Each match is played to its end, and a card is stamped in every phase on the way.
 */
describe('the order of the phases', () => {
  const HALVES = { periods: { count: 2, minutes: 35 } };
  const sudden = { overtime: { kind: 'sudden_death', minutes: 10 } };
  const fixed = (count: number) => ({ overtime: { kind: 'periods', count, minutes: 5 } });

  it.each<[string, unknown, readonly string[], readonly string[]]>([
    ['quarters', LEAGUE, ['Q2', 'Q3', 'Q4', 'FT'], ['pre', 'Q1', 'Q2', 'Q3', 'Q4']],
    ['two halves', HALVES, ['H2', 'FT'], ['pre', 'H1', 'H2']],
    [
      'three periods',
      { periods: { count: 3, minutes: 20 } },
      ['P2', 'P3', 'FT'],
      ['pre', 'P1', 'P2', 'P3'],
    ],
    [
      'sudden-death overtime',
      sudden,
      ['Q2', 'Q3', 'Q4', 'FT', 'FT'],
      ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'OT'],
    ],
    [
      'fixed overtime',
      { ...HALVES, ...fixed(2) },
      ['H2', 'FT', 'OT2', 'FT'],
      ['pre', 'H1', 'H2', 'OT1', 'OT2'],
    ],
    [
      'one fixed overtime',
      { ...HALVES, ...fixed(1) },
      ['H2', 'FT', 'FT'],
      ['pre', 'H1', 'H2', 'OT'],
    ],
    [
      'a shoot-out',
      HOCKEY_SO,
      ['Q2', 'Q3', 'Q4', 'FT'],
      ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'SHOOTOUT'],
    ],
    [
      'overtime, then a shoot-out',
      { ...sudden, ...HOCKEY_SO },
      ['Q2', 'Q3', 'Q4', 'FT', 'FT'],
      ['pre', 'Q1', 'Q2', 'Q3', 'Q4', 'OT', 'SHOOTOUT'],
    ],
  ])('%s', (_what, raw, ends, order) => {
    expect(HOCKEY.module.playPhases(cfgOf(raw))).toEqual(order);
    const steps = [start(), ...ends.map((to) => advance(to))];
    const visited: string[] = [];
    for (let taken = 0; taken <= steps.length; taken += 1) {
      const before = steps.slice(0, taken);
      // Each step as the server would take it, `to` and all: a replay takes any `to` for the next period.
      expect(refusalAfter(before, raw)).toBeNull();
      const { phase } = stateAfter(before, raw);
      if (phase === 'done') continue;
      visited.push(phase);
      const card = suspension({ by: 'H', class: 'green', at: at(phase, 0) });
      expect(refusalAfter([...before, card], raw)).toBeNull();
    }
    expect(visited).toEqual(order);
  });
});

it('a module that orders no phases is refused, never read as an empty order', () => {
  expect(() => periodModule({ ...hockey, playPhases: undefined })).toThrow('orders no phases');
});

describe('the summary the pad reads', () => {
  it('says the strength, the period to come and who already has a green card', () => {
    const specs = [start(), suspension({ by: 'A', class: 'green', person: 'A-p7' })];
    expect(detailAfter(specs)).toMatchObject({
      strength: '11v10',
      nextAdvance: 'Q2',
      shootoutNext: null,
      escalate: ['A-p7'],
    });
    expect(detailAfter([start()])).toMatchObject({ strength: null, escalate: [] });
  });

  it('gives each side’s score as its own line, home first, a shoot-out’s tally in brackets', () => {
    const goals = [goal({ by: 'A', kind: 'fg' }), goal({ by: 'A', kind: 'fg' })];
    const lines = (specs: readonly Spec[], raw?: unknown) =>
      hockey
        .summary(stateAfter(specs, raw))
        .perSide.map(({ entrantId, line }) => [entrantId, line]);
    const threeTwo = [start(), ...goals, ...[1, 2, 3].map(() => goal({ by: 'H', kind: 'fg' }))];
    expect(lines(threeTwo)).toEqual([
      ['ent-home', '3'],
      ['ent-away', '2'],
    ]);
    const kicks = [
      attempt({ by: 'H', scored: true }),
      attempt({ by: 'A', scored: false }),
      attempt({ by: 'H', scored: true }),
    ];
    const threeAll = [...threeTwo, goal({ by: 'A', kind: 'fg' }), ...TO_SHOOTOUT.slice(1)];
    expect(lines([...threeAll, ...kicks], HOCKEY_SO)).toEqual([
      ['ent-home', '3 (2)'],
      ['ent-away', '3 (0)'],
    ]);
  });

  it('says whose attempt is next, and a retake keeps its team’s turn', () => {
    const next = (...attempts: Spec[]) => detailAfter([...TO_SHOOTOUT, ...attempts], HOCKEY_SO);
    const scored = attempt({ by: 'H', scored: true });
    const retake = attempt({ by: 'A', scored: false, void: true });
    expect(next()).toMatchObject({ shootoutNext: null, nextAdvance: null });
    expect(next(scored)).toMatchObject({ shootoutNext: 'away' });
    expect(next(scored, retake)).toMatchObject({ shootoutNext: 'away' });
    expect(next(scored, retake, attempt({ by: 'A', scored: false }))).toMatchObject({
      shootoutNext: 'home',
      shootout: { home: 1, away: 0 },
    });
  });
});

describe('periodCfg', () => {
  it('reads the engine’s defaults from an empty config: 4 × 15, no overtime, no shoot-out', () => {
    expect(periodCfg(HOCKEY, {})).toMatchObject({
      periods: { count: 4, minutes: 15 },
      overtime: null,
      shootout: null,
      goalKinds: ['fg', 'pc', 'stroke', 'og'],
      setPieceKinds: ['pc', 'stroke'],
      assists: false,
    });
  });

  it('is null for a config the schema refuses', () => {
    expect(periodCfg(HOCKEY, { periods: { count: 5, minutes: 15 } })).toBeNull();
    expect(periodCfg(HOCKEY, null)).toBeNull();
  });
});

describe('orderedClasses', () => {
  const card = { minutes: 2, teamShort: true };
  const classes = (...keys: string[]) => ({
    suspensions: { classes: Object.fromEntries(keys.map((key) => [key, card])) },
  });

  it('lists the ladder’s classes in its order, then the organiser’s own in the config’s', () => {
    const cfg = cfgOf(classes('red', 'blue', 'green', 'yellow', 'bench'));
    expect(orderedClasses(HOCKEY, cfg)).toEqual(['green', 'yellow', 'red', 'blue', 'bench']);
  });

  it('lists only what the match has, and nothing where it tracks no suspensions', () => {
    expect(orderedClasses(HOCKEY, cfgOf(classes('red', 'green')))).toEqual(['green', 'red']);
    expect(orderedClasses(HOCKEY, cfgOf({ suspensions: null }))).toEqual([]);
  });
});

describe('field hockey’s facts', () => {
  it('names the engine’s module, its pad rules and its clock’s events', () => {
    expect(HOCKEY.module).toBe(hockey);
    expect(HOCKEY.rules).toBe(hockeyPadRules);
    expect([HOCKEY.key, HOCKEY.copy]).toEqual(['hockey', 'hockey']);
    expect(HOCKEY.clock).toEqual({
      clockType: 'hockey.clock',
      periodType: 'hockey.period.advance',
    });
    const played = [start(), clock(true, at('Q1', 0)), clock(false, at('Q1', 30)), advance('Q2')];
    expect(refusalAfter(played.slice(0, 3))).toBeNull();
    expect(refusalAfter(played)).toBeNull();
  });

  it('a card is drawn in its colour, and the organiser’s own class as its word', () => {
    expect(HOCKEY.ladder).toEqual(['green', 'yellow', 'red']);
    expect(['green', 'yellow', 'red', 'blue', 'constructor'].map(HOCKEY.markOf)).toEqual([
      'advisory',
      'caution',
      'dismissal',
      'word',
      'word',
    ]);
  });

  it('counts up, asks a goal’s kind first, and never asks who serves', () => {
    expect([HOCKEY.direction, HOCKEY.goalFirst]).toEqual(['up', 'kind']);
    expect(HOCKEY.keeperPosition).toBe('GK');
    expect([HOCKEY.corner, HOCKEY.morePiece]).toEqual(['pc', 'stroke']);
    const keeper = { personId: 'H-p1', name: 'Home Player 1', number: 1, keeper: true };
    expect(HOCKEY.asksServer('green', keeper, true)).toBe(false);
    expect(HOCKEY.asksServer('green', null, false)).toBe(false);
  });
});

// A red card is for the rest of the match, and the engine does not hold a scorer to it: the pad is what leaves them out.
it('a red card’s player stays in the state’s card log, and the engine still takes their goal and another card', () => {
  const red = [start(), suspension({ by: 'H', class: 'red', person: 'H-p9' })];
  expect(stateAfter(red).cardLog).toEqual([{ side: 'home', person: 'H-p9', classKey: 'red' }]);
  expect(
    HOCKEY_CLASSES.filter((key) => cfgOf(LEAGUE).suspensions?.classes[key]?.permanent),
  ).toEqual(['red']);
  for (const next of [
    goal({ by: 'H', kind: 'fg', person: 'H-p9' }),
    suspension({ by: 'H', class: 'green', person: 'H-p9' }),
  ])
    expect(refusalAfter([...red, next])).toBeNull();
});
const HOCKEY_CLASSES = ['green', 'yellow', 'red'];
