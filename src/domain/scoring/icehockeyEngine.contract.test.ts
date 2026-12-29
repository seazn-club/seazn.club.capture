import { foldMatch } from '@seazn/engine/core';
import { icehockeyPadRules } from '@seazn/engine/pad';
import { icehockey } from '@seazn/engine/sports/icehockey';
import { describe, expect, it } from 'vitest';
import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import {
  orderedClasses,
  outcomesOf,
  periodCfg,
  periodRefusalOf,
} from '@/domain/scoring/periodEngine';
import { periodLengths } from '@/domain/scoring/periodTime';
import type { PeriodCfg } from '@/domain/scoring/periodTypes';
import { envelopeOf } from '@/domain/scoring/setBasedEngine';
import { teamSheetOf } from '@/domain/scoring/teamSheet';
import {
  AWAY,
  HOME,
  IIHF,
  RECREATIONAL,
  TO_OVERTIME,
  TO_SHOOTOUT,
  advance,
  at,
  attempt,
  clock,
  goal,
  ledgerOf,
  penalty,
  start,
  type Spec,
} from '../../../test/iceHockeyLedger';

/**
 * What the phone relies on of the engine's ice hockey (13.0.0; S2-8 design §6), held here so an engine bump that moves one
 * of these fails before a scorer meets it. Every expected value is a literal from the design or the IIHF's rules.
 */
const FIXTURE = 'fx-ih-1';
const LINEUPS = { home: teamSheetOf(HOME).lineup, away: teamSheetOf(AWAY).lineup };
const envelopes = (specs: readonly Spec[]) =>
  ledgerOf(specs).map((event) => envelopeOf(FIXTURE, event));

const stateAfter = (specs: readonly Spec[], raw: unknown = IIHF) =>
  foldMatch(icehockey, icehockey.configSchema.parse(raw), LINEUPS, envelopes(specs));
const summaryAfter = (specs: readonly Spec[], raw: unknown = IIHF) =>
  icehockey.summary(stateAfter(specs, raw));
const strengthAfter = (specs: readonly Spec[], raw: unknown = IIHF) =>
  (summaryAfter(specs, raw).detail as { readonly strength: string | null }).strength;
/** Whose suspensions still run, by class and player. */
const runningAfter = (specs: readonly Spec[]) =>
  stateAfter(specs).suspensions.map(({ classKey, person }) => [classKey, person ?? null]);

function cfgOf(raw: unknown): PeriodCfg {
  const cfg = periodCfg(ICE_HOCKEY, raw);
  if (cfg === null) throw new Error('the schema refused the test’s config');
  return cfg;
}
const refusalAfter = (specs: readonly Spec[], raw: unknown = IIHF) =>
  periodRefusalOf(
    ICE_HOCKEY,
    { fixtureId: FIXTURE, cfg: cfgOf(raw), lineups: LINEUPS },
    envelopes(specs),
  );

describe('goals', () => {
  it('a goal needs no kind, and names two assists at most', () => {
    const goalWith = (...assists: string[]) =>
      refusalAfter([start(), goal('H', { person: 'H-p9', assists })]);
    expect(refusalAfter([start(), goal('H')])).toBeNull();
    expect(goalWith('H-p7', 'H-p4')).toBeNull();
    expect(goalWith('H-p7', 'H-p4', 'H-p5')).not.toBeNull();
  });
});

describe('a goal against ends a minor (ruling 283)', () => {
  // The first given has the official's five minutes, so it has more time left than the second.
  const LONG = penalty('H', 'minor', { person: 'H-p2', minutes: 5, at: at('P1', 60) });
  const SHORT = penalty('H', 'minor', { person: 'H-p3', at: at('P1', 100) });

  it('the one with the least time left, whatever the goal’s kind', () => {
    for (const kind of [undefined, 'pp'])
      expect(runningAfter([start(), LONG, SHORT, goal('A', { kind, at: at('P1', 150) })])).toEqual([
        ['minor', 'H-p2'],
      ]);
  });

  it('a bench minor ends as a minor does', () => {
    const bench = penalty('H', 'bench_minor', { servedBy: 'H-p8', at: at('P1', 60) });
    expect(runningAfter([start(), bench, goal('A', { at: at('P1', 90) })])).toEqual([]);
  });

  it('none when the goal has no time, nor one given with none', () => {
    expect(runningAfter([start(), LONG, SHORT, goal('A', { kind: 'pp' })])).toHaveLength(2);
    const untimed = penalty('H', 'minor', { person: 'H-p2' });
    expect(runningAfter([start(), untimed, goal('A', { kind: 'pp', at: at('P1', 150) })])).toEqual([
      ['minor', 'H-p2'],
    ]);
  });

  it('none of the team that scored it', () => {
    expect(runningAfter([start(), SHORT, goal('H', { kind: 'sh', at: at('P1', 150) })])).toEqual([
      ['minor', 'H-p3'],
    ]);
  });

  // Ruling 335 (engine 13): a goal ends a penalty only when the team it is scored against is the one short.
  it('none at 4 v 4', () => {
    const theirs = penalty('A', 'major', { person: 'A-p2', at: at('P1', 60) });
    expect(runningAfter([start(), theirs, SHORT, goal('A', { at: at('P1', 150) })])).toEqual([
      ['major', 'A-p2'],
      ['minor', 'H-p3'],
    ]);
  });

  it('none on a penalty shot', () => {
    expect(runningAfter([start(), SHORT, goal('A', { kind: 'ps', at: at('P1', 150) })])).toEqual([
      ['minor', 'H-p3'],
    ]);
  });

  it('a double minor’s first minor ends at the goal, and its second runs two minutes from there', () => {
    const given = penalty('H', 'double_minor', { person: 'H-p2', at: at('P1', 60) });
    // Home's own goals end nothing of home's: they are only the next stamped event. The second minor is 1:30 to 3:30.
    const next = (seconds: number) => goal('H', { at: at('P1', seconds) });
    const first = goal('A', { at: at('P1', 90) });
    expect(runningAfter([start(), given, first, next(209)])).toEqual([['double_minor', 'H-p2']]);
    expect(runningAfter([start(), given, first, next(211)])).toEqual([]);
    expect(runningAfter([start(), given, first, goal('A', { at: at('P1', 150) })])).toEqual([]);
  });

  it('never a major or a match penalty', () => {
    for (const key of ['major', 'match'])
      expect(
        runningAfter([
          start(),
          penalty('H', key, { person: 'H-p2', at: at('P1', 60) }),
          goal('A', { kind: 'pp', at: at('P1', 90) }),
        ]),
      ).toEqual([[key, 'H-p2']]);
  });
});

describe('strength', () => {
  const given = (key: string, side: 'H' | 'A' = 'A') => penalty(side, key);

  it('a penalty that makes a team short reads 5 v 4; a misconduct leaves it even', () => {
    for (const key of ['minor', 'bench_minor', 'double_minor', 'major', 'match'])
      expect(strengthAfter([start(), given(key)]), key).toBe('5v4');
    for (const key of ['misconduct', 'game_misconduct'])
      expect(strengthAfter([start(), given(key)]), key).toBeNull();
  });

  it('three penalties leave 5 v 3: the rest wait', () => {
    expect(strengthAfter([start(), given('minor'), given('minor'), given('major')])).toBe('5v3');
  });

  // The other team gains a skater: a team at three is never reduced.
  it('in overtime one minor reads 4 v 3, two 5 v 3, one each 3 v 3, and a misconduct is even', () => {
    const inOvertime = (...given_: Spec[]) => strengthAfter([...TO_OVERTIME, ...given_]);
    expect(inOvertime()).toBeNull();
    expect(inOvertime(given('minor'))).toBe('4v3');
    expect(inOvertime(given('minor', 'H'))).toBe('3v4');
    expect(inOvertime(given('minor'), given('minor'))).toBe('5v3');
    expect(inOvertime(given('minor'), given('minor', 'H'))).toBe('3v3');
    expect(inOvertime(given('misconduct'))).toBeNull();
  });
});

describe('a suspension’s time', () => {
  it('a minor late in the third period is carried into overtime, and one late in overtime ends past it', () => {
    const carried = stateAfter([
      start(),
      advance('P2'),
      advance('P3'),
      penalty('A', 'minor', { at: at('P3', 1150) }),
    ]);
    expect(carried.suspensions[0]?.expiresAt).toEqual(at('OT', 70));
    const late = stateAfter([...TO_OVERTIME, penalty('A', 'minor', { at: at('OT', 280) })]);
    expect(late.suspensions[0]?.expiresAt).toEqual(at('OT', 400));
  });

  // Ruling 294 has a shoot-out suspension served at once. The engine ends only one that makes the team short: a misconduct
  // given there runs to the end, so its mark shows its class alone and stands until the match is decided.
  it('in the shoot-out a minor is over at once, and a misconduct has no end', () => {
    const minor = [...TO_SHOOTOUT, penalty('H', 'minor', { at: at('SHOOTOUT', 0) })];
    expect(stateAfter(minor).suspensions[0]?.expiresAt).toEqual(at('SHOOTOUT', 0));
    // The next stamped event releases the minor, and nothing ever releases the misconduct.
    const { suspensions } = stateAfter([
      ...minor,
      penalty('A', 'misconduct', { at: at('SHOOTOUT', 0) }),
      attempt('H', true),
    ]);
    expect(suspensions.map(({ classKey }) => classKey)).toEqual(['misconduct']);
    expect(suspensions[0]).not.toHaveProperty('expiresAt');
  });

  it('the phone’s lengths are the engine’s: 20 minutes a period, 5 of overtime', () => {
    const cfg = cfgOf(IIHF);
    const phases = ICE_HOCKEY.module.playPhases(cfg);
    expect(phases).toEqual(['pre', 'P1', 'P2', 'P3', 'OT', 'SHOOTOUT']);
    expect(periodLengths(cfg, phases)).toEqual({ P1: 1200, P2: 1200, P3: 1200, OT: 300 });
  });
});

describe('the official score', () => {
  const LEVEL = [start(), goal('H'), goal('A'), ...TO_SHOOTOUT.slice(1)];
  const lines = (specs: readonly Spec[]) => summaryAfter(specs).perSide.map(({ line }) => line);

  it('a shoot-out win adds one goal to the winner’s, and none before it is won', () => {
    const kicks = [
      attempt('H', true),
      attempt('A', false),
      attempt('H', true),
      attempt('A', false),
    ];
    expect(lines([...LEVEL, ...kicks])).toEqual(['1 (2)', '1 (0)']);
    const won = [...LEVEL, ...kicks, attempt('H', true), attempt('A', false)];
    expect(stateAfter(won).phase).toBe('done');
    expect(lines(won)).toEqual(['2 (3)', '1 (0)']);
    expect(stateAfter(won).goals).toEqual({ home: 1, away: 1 });
  });

  it('a goal in overtime ends the match, with no goal added', () => {
    const won = [...TO_OVERTIME, goal('A', { at: at('OT', 100) })];
    expect(stateAfter(won).phase).toBe('done');
    expect(lines(won)).toEqual(['0', '1']);
  });
});

describe('the outcomes the sheets read from the schemas', () => {
  it('a set piece has a post and no block; a shot a block and no post', () => {
    expect(outcomesOf(ICE_HOCKEY, 'set_piece')).toEqual(['scored', 'saved', 'missed', 'post']);
    expect(outcomesOf(ICE_HOCKEY, 'shot')).toEqual(['scored', 'saved', 'missed', 'blocked']);
  });
});

describe('ice hockey’s facts', () => {
  const LADDER = [
    'minor',
    'bench_minor',
    'double_minor',
    'major',
    'misconduct',
    'game_misconduct',
    'match',
  ];

  it('names the engine’s module, its pad rules and its clock’s events', () => {
    expect(ICE_HOCKEY.module).toBe(icehockey);
    expect(ICE_HOCKEY.rules).toBe(icehockeyPadRules);
    expect([ICE_HOCKEY.key, ICE_HOCKEY.copy]).toEqual(['icehockey', 'iceHockey']);
    expect(ICE_HOCKEY.clock).toEqual({
      clockType: 'icehockey.clock',
      periodType: 'icehockey.period.advance',
    });
    const played = [start(), clock(true, at('P1', 0)), clock(false, at('P1', 30)), advance('P2')];
    expect(refusalAfter(played)).toBeNull();
  });

  it('its ladder is every class the engine lists by default, mildest first', () => {
    expect(ICE_HOCKEY.ladder).toEqual(LADDER);
    expect(orderedClasses(ICE_HOCKEY, cfgOf(IIHF))).toEqual(LADDER);
    expect(orderedClasses(ICE_HOCKEY, cfgOf(RECREATIONAL))).toEqual(['minor', 'bench_minor']);
  });

  it('counts down, asks the scorer first, has no third button and offers penalty shots', () => {
    expect([ICE_HOCKEY.direction, ICE_HOCKEY.goalFirst]).toEqual(['down', 'player']);
    expect([ICE_HOCKEY.corner, ICE_HOCKEY.morePiece]).toEqual([null, 'ps']);
    expect(ICE_HOCKEY.keeperPosition).toBe('G');
    expect(cfgOf(IIHF)).toMatchObject({
      goalKinds: ['fg', 'pp', 'sh', 'ps', 'og'],
      setPieceKinds: ['ps'],
      assists: true,
    });
  });

  it('every class is a word: its length, or its own where a length would mislead', () => {
    for (const key of [...LADDER, 'blue', 'constructor'])
      expect(ICE_HOCKEY.markOf(key), key).toBe('word');
    expect(LADDER.map(ICE_HOCKEY.shortWordOf)).toEqual([
      'minutes',
      'minutes',
      'minutes',
      'minutes',
      'misconduct',
      'game_misconduct',
      'match',
    ]);
  });

  it('a class the organiser added has no short word, one named as every object’s own things too', () => {
    for (const key of ['blue', 'constructor', 'toString', '__proto__'])
      expect(ICE_HOCKEY.shortWordOf(key), key).toBeNull();
  });

  it('nobody is penalised, so the player step is Who serves it?, for a bench minor alone', () => {
    const asked = [...LADDER, 'blue'].filter((key) => ICE_HOCKEY.asksServer(key, null, true));
    expect(asked).toEqual(['bench_minor']);
  });

  it('who serves is asked for a player not known and for a keeper, never for a skater (ruling 292)', () => {
    const player = { personId: 'H-p1', name: 'Home Player 1', number: 1, keeper: true };
    const skater = { ...player, personId: 'H-p2', keeper: false };
    for (const key of LADDER.filter((each) => each !== 'bench_minor')) {
      expect(ICE_HOCKEY.asksServer(key, null, false), key).toBe(true);
      expect(ICE_HOCKEY.asksServer(key, player, true), key).toBe(true);
      expect(ICE_HOCKEY.asksServer(key, skater, true), key).toBe(false);
    }
    expect(ICE_HOCKEY.keeperServes).toBe(false);
  });
});

// A game misconduct is `permanent` in the engine's config; a match penalty is five minutes there, its player "off for good"
// in the engine's own comment alone, so the pad's facts say it (`ICE_HOCKEY.dismissing`).
it('takes a major and a game misconduct to one player in either order, and logs both (ruling R33)', () => {
  for (const keys of [
    ['major', 'game_misconduct'],
    ['game_misconduct', 'major'],
  ]) {
    const both = [
      start(),
      ...keys.map((key) => penalty('H', key, { person: 'H-p9', at: at('P1', 60) })),
    ];
    expect(refusalAfter(both), keys.join()).toBeNull();
    expect(stateAfter(both).cardLog.map(({ classKey }) => classKey)).toEqual(keys);
  }
});

it('the engine names who was sent off in its card log only, and still takes their goal, assist and penalty', () => {
  const { classes } = cfgOf(IIHF).suspensions!;
  expect(Object.keys(classes).filter((key) => classes[key]!.permanent)).toEqual([
    'game_misconduct',
  ]);
  for (const key of ['game_misconduct', 'match']) {
    const off = [start(), penalty('H', key, { person: 'H-p9' })];
    expect(stateAfter(off).cardLog, key).toEqual([{ side: 'home', person: 'H-p9', classKey: key }]);
    for (const next of [
      goal('H', { person: 'H-p9' }),
      goal('H', { person: 'H-p7', assists: ['H-p9'] }),
      penalty('H', 'minor', { person: 'H-p9' }),
    ])
      expect(refusalAfter([...off, next]), key).toBeNull();
  }
});
