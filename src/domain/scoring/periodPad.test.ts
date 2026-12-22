import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { periodPad, periodResultLine } from '@/domain/scoring/periodPad';
import type { PeriodDisplay, PeriodPadKey } from '@/domain/scoring/periodPadTypes';
import { periodRuleRows } from '@/domain/scoring/periodRules';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import type { Bootstrap } from '@/domain/scoring/wire';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import type { MessageKey } from '@/i18n/messages';
import nl from '@/i18n/nl.json';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import {
  HOCKEY_SO,
  LEAGUE,
  MATCH,
  abandon,
  advance,
  attempt,
  eventId,
  forfeit,
  goal,
  settle,
  start,
  suspension,
  voiding,
  withCfg,
  type Spec,
} from '../../../test/hockeyLedger';
import { DRAWN, H, PUSH_BACK, TO_SHOOTOUT, displayOf } from '../../../test/hockeyPadFixtures';

/**
 * The pad of the sports played in periods, on field hockey's facts (S2-8 design §5, §6; plan Task 6). Every expected
 * view is written out from the design and the dictionary, never computed by the pad.
 */
const padOf = (specs: readonly Spec[], bootstrap?: Bootstrap) =>
  periodPad(HOCKEY, displayOf(specs, bootstrap));
const league = withCfg(MATCH, LEAGUE);

/** 2–2, and Home through 3–2 on attempts: 3 of 4 against 2 of 5. */
const SHOOTOUT_WIN: readonly Spec[] = [
  start(),
  goal({ by: 'H', kind: 'fg' }),
  goal({ by: 'H', kind: 'fg' }),
  goal({ by: 'A', kind: 'fg' }),
  goal({ by: 'A', kind: 'fg' }),
  ...TO_SHOOTOUT.slice(1),
  attempt({ by: 'A', scored: true }),
  attempt({ by: 'H', scored: true }),
  attempt({ by: 'A', scored: true }),
  attempt({ by: 'H', scored: true }),
  attempt({ by: 'A', scored: false }),
  attempt({ by: 'H', scored: true }),
  attempt({ by: 'A', scored: false }),
  attempt({ by: 'H', scored: false }),
  attempt({ by: 'A', scored: false }),
];

describe('the halves', () => {
  it('names each team, home first with the lime bar, with its score, and takes no tap', () => {
    const { halves, tally, strip } = padOf([...PUSH_BACK, goal({ by: 'H', kind: 'fg' })]);
    expect(halves[0]).toEqual({
      side: 'first',
      label: 'Home HC',
      value: '1',
      periods: null,
      sub: null,
      marks: { clock: false, cards: [], said: [] },
      serving: null,
      plate: null,
      action: null,
      bar: 'lit',
      hint: { key: 'scoring.hockey.hint' },
      tappable: false,
    });
    expect(halves[1]).toMatchObject({ side: 'second', label: 'Away HC', value: '0', bar: 'dim' });
    expect(tally).toEqual({
      shown: '',
      said: {
        key: 'scoring.hockey.tallySaid',
        vars: { first: 'Home HC', firstGoals: '1', second: 'Away HC', secondGoals: '0' },
      },
    });
    expect(strip).toEqual([]);
  });

  it('in the shoot-out the score, then the attempts scored', () => {
    const one = [...DRAWN, attempt({ by: 'A', scored: true })];
    expect(padOf(one).halves.map(({ value }) => value)).toEqual(['1 (0)', '1 (1)']);
  });
});

describe('before the start, and Match details', () => {
  it('asks whether the teams are ready, with nothing to pick', () => {
    expect(padOf([]).start).toEqual({
      ask: { key: 'scoring.hockey.start.ask' },
      needsToss: false,
      sides: [
        { side: 'first', label: 'Home HC' },
        { side: 'second', label: 'Away HC' },
      ],
    });
    expect(padOf([start()]).start).toBeNull();
  });

  it('carries the match and its rules', () => {
    const { details } = padOf(PUSH_BACK);
    expect(details.context.competition).toBe('County Cup 2026');
    expect(details.rules[0]).toEqual({
      label: { key: 'scoring.hockey.rules.format' },
      value: { key: 'scoring.hockey.rules.periods', vars: { count: 4, minutes: 15 } },
    });
  });
});

describe('the tools (design §6.4)', () => {
  const more = {
    id: 'more',
    label: { key: 'scoring.hockey.tool.more' },
    detail: null,
    kind: 'standard',
    enabled: true,
  };
  const toolsOf = (specs: readonly Spec[], bootstrap?: Bootstrap) =>
    padOf(specs, bootstrap).tools.map(({ id, label }) => [id, label.key]);

  it('End of period is named for what it ends, then More', () => {
    const third = [start(), advance('Q2'), advance('Q3')];
    expect(padOf(third).tools).toEqual([
      {
        id: 'period',
        label: { key: 'scoring.hockey.end.Q3' },
        detail: null,
        kind: 'standard',
        enabled: true,
      },
      more,
    ]);
    expect(toolsOf([...third, advance('Q4')])[0]).toEqual([
      'period',
      'scoring.hockey.end.fullTime',
    ]);
  });

  it('overtime’s is its own', () => {
    const overtime = withCfg(MATCH, {
      periods: { count: 2, minutes: 15 },
      overtime: { kind: 'sudden_death', minutes: 5 },
    });
    expect(toolsOf([start(), advance('H2'), advance('FT')], overtime)[0]).toEqual([
      'period',
      'scoring.hockey.end.OT',
    ]);
  });

  it('More alone before anything stands after the start, and in the shoot-out', () => {
    expect(padOf([start()]).tools).toEqual([more]);
    expect(padOf(TO_SHOOTOUT).tools).toEqual([more]);
    const undone = [start(), goal({ by: 'H', kind: 'fg' }), voiding(eventId(2))];
    expect(padOf(undone).tools).toEqual([more]);
  });
});

describe('the last tap', () => {
  it('says what it did, and an Undo what it took back', () => {
    const display = displayOf([
      ...PUSH_BACK,
      suspension({ by: 'H', class: 'green', person: H(7) }),
    ]);
    const said = {
      key: 'scoring.hockey.last.suspension',
      vars: {
        class: { key: 'scoring.hockey.class.green' },
        team: 'Home HC',
        who: ' · #7 Home Player 7',
        at: '',
      },
    };
    expect(periodPad(HOCKEY, { ...display, undoable: true }).lastTap).toEqual({
      text: said,
      undo: true,
    });
    expect(periodPad(HOCKEY, display).lastTap).toEqual({ text: said, undo: false });
    const { lastTap } = display;
    if (lastTap === null || lastTap.kind === 'undone') throw new Error('no last tap');
    const undone: PeriodDisplay = {
      ...display,
      undoable: true,
      lastTap: { kind: 'undone', tap: lastTap },
    };
    expect(periodPad(HOCKEY, undone).lastTap).toEqual({
      text: { key: 'scoring.hockey.last.undone', vars: { what: said } },
      undo: false,
    });
    expect(padOf([]).lastTap).toBeNull();
  });

  it('carries the transport’s word', () => {
    const sync = { kind: 'offline', count: 2 } as const;
    expect(periodPad(HOCKEY, displayOf(PUSH_BACK), sync).sync).toEqual(sync);
    expect(padOf(PUSH_BACK).sync).toEqual({ kind: 'synced' });
  });
});

describe('the finished card, and Home’s line', () => {
  const RECORDED = { kind: 'resultRecorded', undoLeft: null };
  const finished = (specs: readonly Spec[], bootstrap?: Bootstrap) => {
    const display = displayOf(specs, bootstrap);
    return [periodPad(HOCKEY, display).card, periodResultLine(display)];
  };
  const settledBy = (side: string, method: string) => ({
    ...RECORDED,
    title: {
      key: 'scoring.hockey.settled.by',
      vars: { side, how: { key: `scoring.hockey.settled.${method}` } },
    },
  });
  const level = [...PUSH_BACK, goal({ by: 'H', kind: 'fg' }), goal({ by: 'A', kind: 'fg' })];

  it('nothing while the match goes on, its shoot-out too', () => {
    expect(finished([])).toEqual([null, '']);
    expect(finished(level)).toEqual([null, '']);
    expect(finished(TO_SHOOTOUT)).toEqual([null, '']);
  });

  it('a result, a draw and a forfeit are recorded, at the engine’s score', () => {
    const won = [start(), goal({ by: 'H', kind: 'fg' }), ...DRAWN.slice(1)];
    expect(finished(won, league)).toEqual([RECORDED, '2–1']);
    expect(finished(DRAWN, league)).toEqual([RECORDED, '1–1']);
    expect(finished([...level, forfeit('A', 'retired')])).toEqual([RECORDED, '5–0']);
  });

  it('a shoot-out’s attempts come after the score', () => {
    expect(finished(SHOOTOUT_WIN)).toEqual([RECORDED, '2–2 (3–2)']);
  });

  it('a win the engine counts as one more goal reads so', () => {
    const display = displayOf(SHOOTOUT_WIN);
    expect(periodResultLine({ ...display, score: { first: 3, second: 2 } })).toBe('3–2 (3–2)');
  });

  it('an abandoned match decided nothing: cancelled, and no line', () => {
    expect(finished([...level, abandon('weather')])).toEqual([{ kind: 'cancelled' }, '']);
  });

  it('an abandoned match the organiser settled names the settle, never a cancelled match', () => {
    const specs = [...level, abandon('weather'), settle('A', 'lot')];
    expect(displayOf(specs).enginePhase).toBe('abandoned');
    expect(finished(specs)).toEqual([settledBy('Away HC', 'lot'), '1–1']);
  });

  it('a settle still stands behind a later last tap or an Undo’s line, and goes when it is taken back', () => {
    const specs = [...level, abandon('weather'), settle('A', 'lot')];
    const display = displayOf(specs);
    const later: PeriodDisplay = { ...display, lastTap: { kind: 'start' } };
    expect(periodPad(HOCKEY, later).card).toEqual(settledBy('Away HC', 'lot'));
    expect(finished([...specs, voiding(eventId(specs.length))])).toEqual([
      { kind: 'cancelled' },
      '',
    ]);
  });

  it('a settled draw names who went through, at the score played, on a carried-forward card too', () => {
    const specs = [...DRAWN, settle('H', 'higher_seed')];
    expect(finished(specs, league)).toEqual([settledBy('Home HC', 'higher_seed'), '1–1']);
    expect(padOf(specs, league).result).toEqual(settledBy('Home HC', 'higher_seed').title);
    expect(padOf(DRAWN, league).result).toBeUndefined();
  });

  it('no half takes a tap and no tool stands under it', () => {
    const { halves, tools } = padOf(DRAWN, league);
    expect([halves[0].tappable, halves[1].tappable, tools]).toEqual([false, false, []]);
  });
});

describe('the rules rows, in English', () => {
  const english = createTranslator('en');
  const rowsOf = (cfg: unknown, sport: PeriodSport = HOCKEY) =>
    periodRuleRows(sport, displayOf([], withCfg(MATCH, cfg)).cfg).map(({ label, value }) => [
      translatePad(english, label),
      translatePad(english, value),
    ]);
  const ADULT = [
    ['Green card', '2 min'],
    ['Yellow card', '5 min'],
    ['Red card', 'Rest of match'],
  ];

  it('the FIH’s league: four quarters of 15, a draw stands', () => {
    expect(rowsOf(LEAGUE)).toEqual([
      ['Format', '4 × 15 min'],
      ['Overtime', 'None'],
      ['Shoot-out', 'None'],
      ...ADULT,
    ]);
    expect(rowsOf(HOCKEY_SO)[2]).toEqual(['Shoot-out', '5 attempts each']);
    expect(rowsOf({ shootout: { attempts: 1 } })[2]).toEqual(['Shoot-out', '1 attempt each']);
  });

  it('a youth match: shorter quarters and shorter cards, mildest first whatever the order they came in', () => {
    const youth = {
      periods: { count: 4, minutes: 10 },
      strength: { base: 7, min: 4 },
      suspensions: {
        classes: {
          red: { minutes: null, teamShort: true, permanent: true },
          green: { minutes: 1, teamShort: true },
          yellow: { minutes: 3, teamShort: true },
          blue: { minutes: 7, teamShort: true },
        },
      },
    };
    expect(rowsOf(youth)).toEqual([
      ['Format', '4 × 10 min'],
      ['Overtime', 'None'],
      ['Shoot-out', 'None'],
      ['Green card', '1 min'],
      ['Yellow card', '3 min'],
      ['Red card', 'Rest of match'],
      ['blue', '7 min'],
    ]);
  });

  it('two halves, and halves of unequal length', () => {
    expect(rowsOf({ periods: { count: 2, minutes: 35 } })[0]).toEqual(['Format', '2 × 35 min']);
    const unequal = { periods: { count: 2, minutes: 35 }, periodSeconds: { H1: 2100, H2: 1800 } };
    expect(rowsOf(unequal)[0]).toEqual(['Format', '35 + 30 min']);
  });

  it('overtime: sudden death, or periods played out', () => {
    const sudden = { overtime: { kind: 'sudden_death', minutes: 5 } };
    expect(rowsOf(sudden)[1]).toEqual(['Overtime', '5 min, first goal wins']);
    const played = { overtime: { kind: 'periods', count: 2, minutes: 7 } };
    expect(rowsOf(played).slice(0, 2)).toEqual([
      ['Format', '4 × 15 min'],
      ['Overtime', '2 × 7 min'],
    ]);
  });

  it('no suspensions tracked is said, in each sport’s word', () => {
    expect(rowsOf({ suspensions: null }).slice(3)).toEqual([['Cards', 'None']]);
    const penalties = rowsOf({ suspensions: null }, { ...HOCKEY, copy: 'iceHockey' });
    expect(penalties.slice(3)).toEqual([['Penalties', 'None']]);
  });
});

describe('the words', () => {
  type Tail<K> = K extends `scoring.hockey.${infer T}` ? T : never;
  type Family =
    'clock' | 'column' | 'correct' | 'hold' | 'mark' | 'more' | 'rules' | 'start' | 'tool';
  type PadWord = Extract<Tail<PeriodPadKey>, `${Family}.${string}` | 'tallySaid' | 'hint'>;
  // Every word by name: one the pad gains does not compile until it is here.
  const WORDS: Record<PadWord, true> = {
    'clock.start': true,
    'clock.pause': true,
    'clock.resume': true,
    'clock.paused': true,
    'clock.said': true,
    'column.goal': true,
    'column.suspension': true,
    'column.corner': true,
    'column.scored': true,
    'column.missed': true,
    'column.goalSaid': true,
    'column.suspensionSaid': true,
    'column.cornerSaid': true,
    'column.scoredSaid': true,
    'column.missedSaid': true,
    'correct.title': true,
    'correct.set': true,
    'correct.floor': true,
    'correct.back60': true,
    'correct.back10': true,
    'correct.fwd10': true,
    'correct.fwd60': true,
    'hold.name': true,
    'mark.more': true,
    'mark.minutes': true,
    'mark.misconduct': true,
    'mark.game_misconduct': true,
    'mark.match': true,
    'mark.said': true,
    'mark.saidLeft': true,
    'more.correct': true,
    'more.details': true,
    'rules.format': true,
    'rules.periods': true,
    'rules.minutes': true,
    'rules.overtime': true,
    'rules.suddenDeath': true,
    'rules.shootout': true,
    'rules.shootoutAttempts.other': true,
    'rules.suspensions': true,
    'rules.class': true,
    'rules.restOfMatch': true,
    'rules.none': true,
    'start.ask': true,
    'tool.more': true,
    tallySaid: true,
    hint: true,
  };

  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ])('%s has every one under both sports’ prefixes', (_language, dictionary) => {
    for (const copy of ['hockey', 'iceHockey']) {
      const keys = [...Object.keys(WORDS), 'rules.shootoutAttempts.one'];
      const missing = keys.map((word) => `scoring.${copy}.${word}`);
      expect(missing.filter((key) => !(key in dictionary))).toEqual([]);
    }
  });

  it('every key the pad can name is a dictionary key: a compile error if not', () => {
    const inDictionary: (key: PeriodPadKey) => MessageKey = (key) => key;
    expect(inDictionary('scoring.hockey.column.suspension')).toBe(
      'scoring.hockey.column.suspension',
    );
  });

  it('field hockey says Card, ice hockey Penalty', () => {
    expect(en['scoring.hockey.column.suspension']).toBe('Card');
    expect(en['scoring.iceHockey.column.suspension']).toBe('Penalty');
  });
});
