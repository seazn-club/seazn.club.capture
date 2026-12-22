import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodClockBar, periodMoreItems } from '@/domain/scoring/periodBoard';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { Bootstrap } from '@/domain/scoring/wire';
import {
  LEAGUE,
  MATCH,
  abandon,
  advance,
  at,
  clock,
  start,
  suspension,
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

  it('out of play the face stays where the last stamp left it, with no button', () => {
    const played = [
      ...PUSH_BACK,
      advance('Q2'),
      advance('Q3'),
      advance('Q4'),
      advance('FT', at('Q4', 905)),
    ];
    expect(periodClockBar(HOCKEY, displayOf(played), 0)).toMatchObject({
      time: '15:05',
      period: { key: 'scoring.hockey.period.SHOOTOUT' },
      action: null,
    });
    const league = displayOf(played, withCfg(MATCH, LEAGUE));
    expect(periodClockBar(HOCKEY, league, 0)).toMatchObject({
      time: '15:05',
      period: null,
      paused: null,
      action: null,
    });
    expect(timeOf(DOWN, league, 0)).toBe('0:00');
    expect(periodClockBar(HOCKEY, displayOf([]), 0)).toMatchObject({
      time: '0:00',
      period: null,
      action: null,
    });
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
