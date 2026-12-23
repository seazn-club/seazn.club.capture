import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodClockBar, periodMoreItems } from '@/domain/scoring/periodBoard';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  HOCKEY_SO,
  LEAGUE,
  MATCH,
  abandon,
  advance,
  at,
  clock,
  eventId,
  forfeit,
  goal,
  settle,
  start,
  suspension,
  voiding,
  withCfg,
  type At,
  type Spec,
} from '../../../test/hockeyLedger';
import { A, BREAK, H, PUSH_BACK, TO_SHOOTOUT, displayOf } from '../../../test/hockeyPadFixtures';

/**
 * The clock bar and the More sheet of the sports played in periods, on field hockey's facts (S2-8 design §6.1, §6.4).
 * Every expected value is written out from the design, the rulings or the dictionary, never computed by the board.
 */

describe('the clock bar (design §6.1, rulings 287 and 288)', () => {
  const DOWN: PeriodSport = { ...HOCKEY, direction: 'down' };
  const THIRDS = withCfg(MATCH, { periods: { count: 3, minutes: 20 } });
  const timeOf = (sport: PeriodSport, display: PeriodDisplay, reading: number) =>
    periodClockBar(sport, display, reading).time;

  it('counting up it says the time played, on past the length', () => {
    const third = [start(), advance('Q2'), advance('Q3'), clock(true, at('Q3', 0))];
    expect(periodClockBar(HOCKEY, displayOf(third), 522)).toEqual({
      time: '8:42',
      period: { key: 'scoring.hockey.period.Q3' },
      said: { key: 'scoring.hockey.clock.said', vars: { time: '8:42' } },
      paused: null,
      action: { kind: 'pause', label: { key: 'scoring.hockey.clock.pause' } },
    });
    expect(timeOf(HOCKEY, displayOf(third), 930)).toBe('15:30');
  });

  it('counting down it says the time left, and stays at 0:00 past the length', () => {
    const first = displayOf([start(), clock(true, at('P1', 0))], THIRDS);
    expect(timeOf(DOWN, first, 0)).toBe('20:00');
    expect(timeOf(DOWN, first, 61)).toBe('18:59');
    expect(timeOf(DOWN, first, 1260)).toBe('0:00');
  });

  it('Start before the first start, Pause while it runs, Resume while stopped after it, tagged paused', () => {
    const action = (specs: readonly Spec[]) => {
      const { action: plate, paused } = periodClockBar(HOCKEY, displayOf(specs), 0);
      return [plate, paused];
    };
    expect(action([start()])).toEqual([
      { kind: 'start', label: { key: 'scoring.hockey.clock.start' } },
      null,
    ]);
    expect(action(PUSH_BACK)[0]).toEqual({
      kind: 'pause',
      label: { key: 'scoring.hockey.clock.pause' },
    });
    expect(action([...PUSH_BACK, clock(false, at('Q1', 90))])).toEqual([
      { kind: 'resume', label: { key: 'scoring.hockey.clock.resume' } },
      { key: 'scoring.hockey.clock.paused' },
    ]);
  });

  it('between periods it shows the one to come, stopped at its start, with no word for the break', () => {
    expect(periodClockBar(HOCKEY, displayOf(BREAK), 0)).toMatchObject({
      time: '0:00',
      period: { key: 'scoring.hockey.period.Q2' },
      paused: null,
      action: { kind: 'start' },
    });
    const next = displayOf([start(), advance('P2', at('P1', 1200))], THIRDS);
    expect(timeOf(DOWN, next, 0)).toBe('20:00');
  });

  it('a period with no word on the phone shows itself', () => {
    const third = withCfg(MATCH, {
      periods: { count: 2, minutes: 15 },
      overtime: { kind: 'periods', count: 3, minutes: 5 },
    });
    const level = [start(), advance('H2'), advance('FT'), advance('OT2'), advance('OT3')];
    expect(periodClockBar(HOCKEY, displayOf(level, third), 0).period).toEqual({
      key: 'scoring.hockey.period.unknown',
      vars: { period: 'OT3' },
    });
  });

  it('before the start it reads 0:00 with no period and no button', () => {
    expect(periodClockBar(HOCKEY, displayOf([]), 0)).toMatchObject({
      time: '0:00',
      period: null,
      action: null,
    });
  });

  it('before the start a clock counting down reads the first period’s whole length', () => {
    expect(timeOf(DOWN, displayOf([], THIRDS), 0)).toBe('20:00');
    const unequal = withCfg(MATCH, { periodSeconds: { Q1: 600, Q2: 900, Q3: 900, Q4: 900 } });
    expect(timeOf(DOWN, displayOf([], unequal), 0)).toBe('10:00');
  });
});

describe('the clock bar once no period is in play (ruling R18)', () => {
  const DOWN: PeriodSport = { ...HOCKEY, direction: 'down' };
  const league = withCfg(MATCH, LEAGUE);
  const upAndDown = (specs: readonly Spec[], bootstrap?: Bootstrap) =>
    [HOCKEY, DOWN].map((sport) => periodClockBar(sport, displayOf(specs, bootstrap), 0).time);
  /** Four quarters ended, the clock used in the first and the last, which ends at `end`. */
  const played = (end: number): readonly Spec[] => [
    ...PUSH_BACK,
    advance('Q2', at('Q1', 900)),
    advance('Q3'),
    advance('Q4'),
    clock(true, at('Q4', 0)),
    advance('FT', at('Q4', end)),
  ];
  const card = suspension({ by: 'H', class: 'green', person: H(7), at: at('SHOOTOUT', 0) });

  it.each<[string, Bootstrap]>([
    ['the shoot-out', MATCH],
    ['full time', league],
  ])('at %s the last period reads finished, the clock used or not', (_when, bootstrap) => {
    expect(upAndDown(played(905), bootstrap)).toEqual(['15:05', '0:00']);
    expect(upAndDown(played(880), bootstrap)).toEqual(['15:00', '0:00']);
    expect(upAndDown(TO_SHOOTOUT, bootstrap)).toEqual(['15:00', '0:00']);
  });

  it('names the shoot-out, and Full time after it (ruling R29), with no button', () => {
    expect(periodClockBar(HOCKEY, displayOf(played(905)), 0)).toMatchObject({
      period: { key: 'scoring.hockey.period.SHOOTOUT' },
      paused: null,
      action: null,
    });
    expect(periodClockBar(HOCKEY, displayOf(played(905), league), 0)).toMatchObject({
      period: { key: 'scoring.hockey.end.fullTime' },
      paused: null,
      action: null,
    });
  });

  it('a card in the shoot-out does not move it, nor does an abandon there', () => {
    expect(upAndDown([...played(905), card])).toEqual(['15:05', '0:00']);
    expect(upAndDown([...TO_SHOOTOUT, card])).toEqual(['15:00', '0:00']);
    expect(upAndDown([...played(905), card, abandon('weather')])).toEqual(['15:05', '0:00']);
  });

  it('a sudden-death goal leaves overtime at its stamp, and with no stamp at its start', () => {
    const overtime = withCfg(MATCH, { overtime: { kind: 'sudden_death', minutes: 5 } });
    const winner = goal({ by: 'H', kind: 'fg', at: at('OT', 100) });
    const timed = [...played(905), clock(true, at('OT', 0)), winner];
    expect(displayOf(timed, overtime).phase).toBe('decided');
    expect(upAndDown(timed, overtime)).toEqual(['1:40', '3:20']);
    const untimed = [...TO_SHOOTOUT, goal({ by: 'H', kind: 'fg' })];
    expect(upAndDown(untimed, overtime)).toEqual(['0:00', '5:00']);
    // Q4's last stamp is not overtime's.
    expect(upAndDown([...played(905), goal({ by: 'H', kind: 'fg' })], overtime)).toEqual([
      '0:00',
      '5:00',
    ]);
  });

  it('overtime ended reads its own length', () => {
    const overtime = withCfg(MATCH, {
      ...HOCKEY_SO,
      overtime: { kind: 'sudden_death', minutes: 5 },
    });
    expect(upAndDown([...TO_SHOOTOUT, advance('FT')], overtime)).toEqual(['5:00', '0:00']);
  });

  it('an abandon or a forfeit in mid-period leaves the period’s newest stamp', () => {
    const paused = [...PUSH_BACK, clock(false, at('Q1', 90))];
    expect(upAndDown([...paused, abandon('weather')])).toEqual(['1:30', '13:30']);
    expect(upAndDown([...paused, forfeit('A', 'retired')])).toEqual(['1:30', '13:30']);
    expect(upAndDown([start(), abandon('weather')])).toEqual(['0:00', '15:00']);
  });

  it('a settle after the end does not move it', () => {
    const settled = [...played(905), settle('H', 'higher_seed')];
    expect(upAndDown(settled, league)).toEqual(['15:05', '0:00']);
  });
});

describe('the word under a final time (ruling R29)', () => {
  const OVERTIME = { overtime: { kind: 'sudden_death', minutes: 5 } };
  const FULL_TIME = { key: 'scoring.hockey.end.fullTime' };
  const wordOf = (specs: readonly Spec[], cfg: object) => {
    const display = displayOf(specs, withCfg(MATCH, cfg));
    const { period, said } = periodClockBar(HOCKEY, display, 0);
    // The face says the time and the bar reads the word after it: the sentence itself names no phase.
    expect(said.key).toBe('scoring.hockey.clock.said');
    return [display.phase, period];
  };
  const played = [start(), advance('Q2'), advance('Q3'), advance('Q4')];
  const won = [...played, goal({ by: 'H', kind: 'fg' }), advance('FT')];
  const drawn = [...played, advance('FT')];
  // Home scores three and Away misses three: a best of five is over with Away's third miss.
  const shot = [1, 2, 3].flatMap((): readonly Spec[] => [
    { type: 'hockey.shootout.attempt', payload: { by: 'ent-home', scored: true } },
    { type: 'hockey.shootout.attempt', payload: { by: 'ent-away', scored: false } },
  ]);

  it.each<[string, readonly Spec[], object]>([
    ['won in regulation', won, LEAGUE],
    ['drawn', drawn, LEAGUE],
    ['drawn, then settled', [...drawn, settle('H', 'lot')], LEAGUE],
    ['won by a sudden-death goal', [...drawn, goal({ by: 'H', kind: 'fg' })], OVERTIME],
    ['won in the shoot-out', [...TO_SHOOTOUT, ...shot], HOCKEY_SO],
    [
      'abandoned by mistake, taken back and played out',
      [start(), abandon('weather'), voiding(eventId(2)), ...won.slice(1)],
      LEAGUE,
    ],
    ['finalized', [...won, { type: 'core.finalize', payload: {} }], LEAGUE],
  ])('%s: Full time', (_how, specs, cfg) => {
    expect(wordOf(specs, cfg)).toEqual(['decided', FULL_TIME]);
  });

  it.each<[string, readonly Spec[], object]>([
    ['abandoned', [...PUSH_BACK, abandon('weather')], LEAGUE],
    ['abandoned, standing as a draw', [start(), abandon('weather')], { abandonPolicy: 'award' }],
    [
      'abandoned, then settled',
      [...PUSH_BACK, abandon('weather'), settle('H', 'organiser')],
      LEAGUE,
    ],
    ['forfeited before the start', [forfeit('A', 'walkover')], LEAGUE],
    ['forfeited in play', [...PUSH_BACK, forfeit('A', 'retired')], LEAGUE],
    ['drawn, then forfeited', [...drawn, forfeit('H', 'withdrew')], LEAGUE],
  ])('%s: no word', (_how, specs, cfg) => {
    expect(wordOf(specs, cfg)).toEqual(['decided', null]);
  });

  it('a break after the last period is overtime’s, not Full time', () => {
    expect(wordOf(drawn, OVERTIME)).toEqual(['play', { key: 'scoring.hockey.period.OT' }]);
  });
});

describe('a match abandoned with its clock stopped and a card running', () => {
  const over = displayOf([
    ...PUSH_BACK,
    suspension({ by: 'H', class: 'green', person: H(7), at: at('Q1', 60) }),
    clock(false, at('Q1', 90)),
    abandon('weather'),
  ]);

  it('is not paused, and has no button', () => {
    expect(periodClockBar(HOCKEY, over, 90)).toMatchObject({
      time: '1:30',
      period: null,
      paused: null,
      action: null,
    });
  });

  it('has Match details alone in More: no End early and no Correct', () => {
    expect(periodMoreItems(HOCKEY, over, at('Q1', 90)).map(({ id }) => id)).toEqual(['details']);
  });
});

describe('More (design §6.4, rulings 286 and 289)', () => {
  const NOW = at('Q1', 500);
  const items = (specs: readonly Spec[], now: At | null = NOW, bootstrap?: Bootstrap) =>
    periodMoreItems(HOCKEY, displayOf(specs, bootstrap), now);
  const ids = (...args: Parameters<typeof items>) => items(...args).map(({ id }) => id);
  const card = (more: Partial<Parameters<typeof suspension>[0]>) =>
    suspension({ by: 'H', class: 'green', at: at('Q1', 450), ...more });

  it('in play: a stroke and a shot for each team, Correct and Match details, and no corner', () => {
    const team = (name: string) => ({ team: name });
    const stroke = { key: 'scoring.hockey.piece.stroke' };
    expect(items(PUSH_BACK)).toEqual([
      {
        id: 'piece.first',
        label: { key: 'scoring.hockey.sheet.of', vars: { what: stroke, ...team('Home HC') } },
      },
      {
        id: 'piece.second',
        label: { key: 'scoring.hockey.sheet.of', vars: { what: stroke, ...team('Away HC') } },
      },
      { id: 'shot.first', label: { key: 'scoring.hockey.sheet.shot', vars: team('Home HC') } },
      { id: 'shot.second', label: { key: 'scoring.hockey.sheet.shot', vars: team('Away HC') } },
      { id: 'correct', label: { key: 'scoring.hockey.more.correct' } },
      { id: 'details', label: { key: 'scoring.hockey.more.details' } },
    ]);
  });

  it('Correct only once this period’s clock has started; Match details always', () => {
    expect(ids([start()])).not.toContain('correct');
    expect(ids(BREAK)).not.toContain('correct');
    expect(ids([])).toEqual(['details']);
    expect(ids(TO_SHOOTOUT, null, withCfg(MATCH, LEAGUE))).toEqual(['details']);
  });

  it('a match that records no stroke is offered none', () => {
    const corners = withCfg(MATCH, { setPieceKinds: ['pc'] });
    expect(ids(PUSH_BACK, NOW, corners)).toEqual([
      'shot.first',
      'shot.second',
      'correct',
      'details',
    ]);
  });

  it('End early only while a card runs, each team’s, a blocked one off with its reason', () => {
    const specs = [
      ...PUSH_BACK,
      card({ person: H(7) }),
      card({}),
      card({ by: 'A', class: 'yellow', person: A(5) }),
    ];
    const ends = items(specs).filter(({ id }) => id.startsWith('end.'));
    expect(ends).toEqual([
      {
        id: 'end.first.green.H-p7',
        label: {
          key: 'scoring.hockey.sheet.endEarly',
          vars: { class: { key: 'scoring.hockey.class.green' }, who: '#7 Home Player 7' },
        },
      },
      {
        id: 'end.first.green.',
        label: {
          key: 'scoring.hockey.sheet.endEarly',
          vars: { class: { key: 'scoring.hockey.class.green' }, who: 'Home HC' },
        },
        disabled: true,
        note: { key: 'scoring.hockey.sheet.endFirst', vars: { who: '#7' } },
      },
      {
        id: 'end.second.yellow.A-p5',
        label: {
          key: 'scoring.hockey.sheet.endEarly',
          vars: { class: { key: 'scoring.hockey.class.yellow' }, who: '#5 Away Player 5' },
        },
      },
    ]);
    // The greens are over at 570; the yellow runs on.
    expect(ids(specs, at('Q1', 570)).filter((id) => id.startsWith('end.'))).toEqual([
      'end.second.yellow.A-p5',
    ]);
  });

  it('in the shoot-out: a Card for each team, and no set piece, shot or Correct', () => {
    expect(items(TO_SHOOTOUT, null)).toEqual([
      {
        id: 'suspension.first',
        label: {
          key: 'scoring.hockey.sheet.of',
          vars: { what: { key: 'scoring.hockey.class.any' }, team: 'Home HC' },
        },
      },
      {
        id: 'suspension.second',
        label: {
          key: 'scoring.hockey.sheet.of',
          vars: { what: { key: 'scoring.hockey.class.any' }, team: 'Away HC' },
        },
      },
      { id: 'details', label: { key: 'scoring.hockey.more.details' } },
    ]);
  });

  it('a match that tracks no suspensions offers no Card in the shoot-out and no End early', () => {
    const none = withCfg(MATCH, { shootout: { attempts: 5 }, suspensions: null });
    expect(ids(TO_SHOOTOUT, null, none)).toEqual(['details']);
  });
});
