import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PadHistoryGroup } from '@/domain/scoring/padView';
import type { PeriodDone } from '@/domain/scoring/periodDone';
import { periodCfg } from '@/domain/scoring/periodEngine';
import { doneSaid, periodHistory, undoneSaid } from '@/domain/scoring/periodHistory';
import {
  CLASS_WORDS,
  END_WORDS,
  GOAL_KIND_WORDS,
  OUTCOME_WORDS,
  PERIOD_WORDS,
  PIECE_WORDS,
  type PeriodPadKey,
} from '@/domain/scoring/periodPadTypes';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import type { Lang } from '@/i18n/language';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import {
  HOCKEY_SO,
  LEAGUE,
  MATCH,
  abandon,
  advance,
  at,
  attempt,
  clock,
  eventId,
  forfeit,
  goal,
  queuedOf,
  setPiece,
  settle,
  shot,
  suspension,
  suspensionEnd,
  voiding,
  withCfg,
  ledgerOf,
  start,
} from '../../../test/hockeyLedger';
import {
  A,
  DRAWN,
  H,
  PUSH_BACK,
  TO_SHOOTOUT,
  folded,
  historyOf,
} from '../../../test/hockeyPadFixtures';

/**
 * The words of the sports played in periods, and History (S2-8 design §6; S2 ruling 21; plan Task 3). Every line is
 * written out as the scorer reads it.
 */

/** The same facts on a face counting down, under the other sport's words: what a second period sport changes here. */
const COUNTING_DOWN: PeriodSport = { ...HOCKEY, copy: 'iceHockey', direction: 'down' };

const cfgOf = (raw: unknown) => {
  const cfg = periodCfg(HOCKEY, raw);
  if (cfg === null) throw new Error('the schema refused the test’s config');
  return cfg;
};
const NAMES = { first: 'Riverside', second: 'Harbour' };
const OVERTIME = {
  ...HOCKEY_SO,
  overtime: { kind: 'periods', count: 3, minutes: 5 },
};

const say = (
  did: PeriodDone,
  {
    sport = HOCKEY,
    raw = HOCKEY_SO,
    language = 'en',
  }: {
    readonly sport?: PeriodSport;
    readonly raw?: unknown;
    readonly language?: Lang;
  } = {},
) =>
  translatePad(createTranslator(language), doneSaid({ sport, names: NAMES, cfg: cfgOf(raw) }, did));

const SILVA = { personId: 'p-silva', name: 'Silva', number: 10, keeper: false };
const NO_NUMBER = { personId: 'p-okafor', name: 'Okafor', number: null, keeper: false };
const Q1_8_02 = at('Q1', 482);

describe('the last-tap line’s words', () => {
  it.each<[string, PeriodDone, string]>([
    ['the start', { kind: 'start' }, 'Match started'],
    ['a Start', { kind: 'clock', running: true, at: at('Q2', 0) }, 'Clock started · 0:00'],
    ['a Pause', { kind: 'clock', running: false, at: Q1_8_02 }, 'Clock paused · 8:02'],
    ['a Pause with no time', { kind: 'clock', running: false, at: null }, 'Clock paused'],
    ['a correction', { kind: 'clockCorrect', at: Q1_8_02 }, 'Clock corrected · 8:02'],
    [
      'a field goal',
      { kind: 'goal', side: 'first', goalKind: 'fg', person: SILVA, at: Q1_8_02 },
      'Goal · Riverside · #10 Silva 8:02',
    ],
    [
      'a goal of no kind, no scorer and no time',
      { kind: 'goal', side: 'second', goalKind: null, person: null, at: null },
      'Goal · Harbour',
    ],
    [
      'a goal from a corner, by a player with no number',
      { kind: 'goal', side: 'first', goalKind: 'pc', person: NO_NUMBER, at: null },
      'Goal · Riverside · Penalty corner · Okafor',
    ],
    [
      'an own goal, past the period’s length',
      { kind: 'goal', side: 'first', goalKind: 'og', person: SILVA, at: at('Q1', 930) },
      'Goal · Riverside · Own goal · #10 Silva 15:30',
    ],
    [
      'a goal of a kind this build does not know',
      { kind: 'goal', side: 'first', goalKind: 'drag_flick', person: null, at: null },
      'Goal · Riverside · drag_flick',
    ],
    [
      'a card',
      { kind: 'suspension', side: 'second', class: 'yellow', person: SILVA, at: Q1_8_02 },
      'Yellow card · Harbour · #10 Silva 8:02',
    ],
    [
      'a card of a class this build does not know',
      { kind: 'suspension', side: 'second', class: 'blue', person: null, at: null },
      'blue · Harbour',
    ],
    [
      'a card in the shoot-out has no time to say',
      { kind: 'suspension', side: 'first', class: 'red', person: null, at: at('SHOOTOUT', 0) },
      'Red card · Riverside',
    ],
    [
      'a card before the start has none either',
      { kind: 'suspension', side: 'first', class: 'green', person: null, at: at('pre', 0) },
      'Green card · Riverside',
    ],
    [
      'a suspension ended early',
      { kind: 'suspensionEnd', side: 'second', class: 'yellow', person: SILVA, at: Q1_8_02 },
      'Yellow card ended · Harbour · #10 Silva 8:02',
    ],
    [
      'an end that names no class',
      { kind: 'suspensionEnd', side: 'second', class: null, person: null, at: null },
      'Card ended · Harbour',
    ],
    [
      'a corner awarded',
      { kind: 'setPiece', side: 'first', piece: 'pc', outcome: null, person: null, at: Q1_8_02 },
      'Penalty corner awarded · Riverside 8:02',
    ],
    [
      'a stroke saved',
      {
        kind: 'setPiece',
        side: 'first',
        piece: 'stroke',
        outcome: 'saved',
        person: SILVA,
        at: null,
      },
      'Penalty stroke · Riverside · #10 Silva · Saved',
    ],
    [
      'a shot blocked',
      { kind: 'shot', side: 'second', outcome: 'blocked', person: null, at: Q1_8_02 },
      'Shot · Harbour · Blocked 8:02',
    ],
    ['the end of a quarter', { kind: 'period', ended: 'Q3', at: at('Q3', 900) }, 'End Q3 15:00'],
    ['the end of the last one', { kind: 'period', ended: 'Q4', at: null }, 'Full time'],
    [
      'an attempt scored',
      { kind: 'attempt', side: 'first', person: SILVA, scored: true, void: false },
      'Attempt scored · Riverside · #10 Silva',
    ],
    [
      'an attempt missed',
      { kind: 'attempt', side: 'second', person: null, scored: false, void: false },
      'Attempt missed · Harbour',
    ],
    [
      'a retake is no miss',
      { kind: 'attempt', side: 'second', person: null, scored: false, void: true },
      'Retake · Harbour',
    ],
    [
      'a settle by lot names who went through',
      { kind: 'settled', winner: 'first', method: 'lot' },
      'Riverside won · by lot',
    ],
    [
      'a settle by seeding',
      { kind: 'settled', winner: 'second', method: 'higher_seed' },
      'Harbour won · higher seed',
    ],
    [
      'a settle by decision',
      { kind: 'settled', winner: 'second', method: 'organiser' },
      "Harbour won · organiser's decision",
    ],
    ['an abandon', { kind: 'ending', ending: 'abandoned', side: null }, 'Match abandoned'],
    [
      'a forfeit names the side at fault',
      { kind: 'ending', ending: 'retired', side: 'second' },
      'Retired · Harbour',
    ],
    [
      'a forfeit by both',
      { kind: 'ending', ending: 'doubleWalkover', side: null },
      'Double walkover',
    ],
  ])('%s', (_what, did, line) => {
    expect(say(did)).toBe(line);
  });

  it('overtime’s ends, one of them past the words this build has', () => {
    const ended = (phase: string) =>
      say({ kind: 'period', ended: phase, at: null }, { raw: OVERTIME });
    expect(['Q4', 'OT1', 'OT2', 'OT3'].map(ended)).toEqual([
      'Full time',
      'End overtime 1',
      'End overtime 2',
      'End OT3',
    ]);
    const sudden = { overtime: { kind: 'sudden_death', minutes: 10 } };
    expect(say({ kind: 'period', ended: 'OT', at: null }, { raw: sudden })).toBe('End overtime');
  });

  it('two halves end at half-time and full time', () => {
    const raw = { periods: { count: 2, minutes: 35 } };
    expect(say({ kind: 'period', ended: 'H1', at: null }, { raw })).toBe('Half-time');
    expect(say({ kind: 'period', ended: 'H2', at: null }, { raw })).toBe('Full time');
  });

  it('a face counting down says the time left, as the clock does (ruling 287)', () => {
    const goalAt = (elapsed: number): PeriodDone => ({
      kind: 'goal',
      side: 'first',
      goalKind: null,
      person: null,
      at: at('Q1', elapsed),
    });
    const raw = { periods: { count: 4, minutes: 20 } };
    expect(say(goalAt(482), { sport: COUNTING_DOWN, raw })).toBe('Goal · Riverside 11:58');
    expect(say(goalAt(1260), { sport: COUNTING_DOWN, raw })).toBe('Goal · Riverside 0:00');
  });

  it('the other sport says Penalty where this one says Card', () => {
    const ended: PeriodDone = {
      kind: 'suspensionEnd',
      side: 'first',
      class: null,
      person: null,
      at: null,
    };
    expect(say(ended, { sport: COUNTING_DOWN })).toBe('Penalty ended · Riverside');
    expect(
      say(
        { kind: 'suspension', side: 'first', class: 'bench_minor', person: null, at: null },
        { sport: COUNTING_DOWN },
      ),
    ).toBe('Bench minor · Riverside');
  });

  it('an undone event: Undone, then the event', () => {
    const words = { sport: HOCKEY, names: NAMES, cfg: cfgOf(HOCKEY_SO) };
    const did: PeriodDone = {
      kind: 'goal',
      side: 'first',
      goalKind: 'fg',
      person: null,
      at: null,
    };
    expect(translatePad(createTranslator('en'), undoneSaid(words, did))).toBe(
      'Undone — Goal · Riverside',
    );
  });

  it('a card and a stroke read in every language', () => {
    const card: PeriodDone = {
      kind: 'suspension',
      side: 'second',
      class: 'green',
      person: SILVA,
      at: Q1_8_02,
    };
    const lines = (['es', 'fr', 'nl'] as const).map((language) => say(card, { language }));
    expect(lines).toEqual([
      'Tarjeta verde · Harbour · #10 Silva 8:02',
      'Carton vert · Harbour · #10 Silva 8:02',
      'Groene kaart · Harbour · #10 Silva 8:02',
    ]);
  });
});

describe('the dictionaries', () => {
  const ENDINGS = 'walkover retired disqualified withdrew doubleWalkover abandoned by'.split(' ');
  const LAST = [
    'start',
    'clockStart',
    'clockPause',
    'clockCorrected',
    'goal',
    'goalKind',
    'suspension',
    'suspensionEnd',
    'setPiece',
    'setPieceOutcome',
    'shot',
    'period',
    'attemptScored',
    'attemptMissed',
    'attemptRetake',
    'undone',
  ];
  const WORDS = [
    ...[...PERIOD_WORDS, 'unknown'].map((word) => `period.${word}`),
    ...[...END_WORDS, 'fullTime', 'unknown'].map((word) => `end.${word}`),
    ...[...CLASS_WORDS, 'any'].map((word) => `class.${word}`),
    ...GOAL_KIND_WORDS.map((word) => `goalKind.${word}`),
    ...PIECE_WORDS.map((word) => `piece.${word}`),
    ...OUTCOME_WORDS.map((word) => `outcome.${word}`),
    ...ENDINGS.map((word) => `ending.${word}`),
    ...LAST.map((word) => `last.${word}`),
    ...['lot', 'higher_seed', 'organiser', 'by'].map((word) => `settled.${word}`),
  ];

  it.each([
    ['en', en],
    ['es', es],
    ['fr', fr],
    ['nl', nl],
  ])('%s has every word under both sports’ prefixes', (_language, dictionary) => {
    for (const copy of ['hockey', 'iceHockey']) {
      const keys = WORDS.map((word) => `scoring.${copy}.${word}`);
      expect(keys.filter((key) => !(key in dictionary))).toEqual([]);
    }
  });
});

describe('History', () => {
  const english = createTranslator('en');
  type Group = PadHistoryGroup<PeriodPadKey>;
  const headings = (groups: readonly Group[]) =>
    groups.map((group) => translatePad(english, group.heading));
  const rows = (group: Group | undefined) =>
    (group?.rows ?? []).map((row) => [translatePad(english, row.said), row.score]);

  it('one row for each kind under the period it was recorded in, newest first, a goal with its score', () => {
    const groups = historyOf([
      ...PUSH_BACK,
      goal({ by: 'H', kind: 'fg', person: H(9), at: at('Q1', 60) }),
      shot({ by: 'A', outcome: 'saved', at: at('Q1', 70) }),
      setPiece({ by: 'A', kind: 'pc', at: at('Q1', 80) }),
      clock(false, at('Q1', 90)),
      advance('Q2', at('Q1', 900)),
      suspension({ by: 'H', class: 'green', person: H(4), at: at('Q2', 0) }),
      suspensionEnd({ by: 'H', class: 'green', person: H(4), at: at('Q2', 30) }),
      goal({ by: 'H', kind: 'og', at: at('Q2', 40) }),
    ]);
    expect(headings(groups)).toEqual(['2nd quarter', '1st quarter']);
    expect(rows(groups[0])).toEqual([
      ['Goal · Away HC · Own goal 0:40', '1–1'],
      ['Green card ended · Home HC · #4 Home Player 4 0:30', null],
      ['Green card · Home HC · #4 Home Player 4 0:00', null],
    ]);
    expect(rows(groups[1])).toEqual([
      ['End Q1 15:00', null],
      ['Clock paused · 1:30', null],
      ['Penalty corner awarded · Away HC 1:20', null],
      ['Shot · Away HC · Saved 1:10', null],
      ['Goal · Home HC · #9 Home Player 9 1:00', '1–0'],
      ['Clock started · 0:00', null],
      ['Match started', null],
    ]);
  });

  it('the shoot-out is its own group, and an attempt has no score', () => {
    const groups = historyOf([
      ...TO_SHOOTOUT,
      attempt({ by: 'H', scored: true, person: H(9) }),
      attempt({ by: 'A', scored: false, void: true, person: A(9) }),
    ]);
    expect(headings(groups)[0]).toBe('Shoot-out');
    expect(rows(groups[0])).toEqual([
      ['Retake · Away HC · #9 Away Player 9', null],
      ['Attempt scored · Home HC · #9 Home Player 9', null],
    ]);
    expect(rows(groups[1])).toEqual([['Full time', null]]);
  });

  it('an undone event stays in its place, marked, with the score it left; the void is no row', () => {
    const groups = historyOf([
      start(),
      goal({ by: 'H', kind: 'fg' }),
      goal({ by: 'H', kind: 'pc' }),
      voiding(eventId(3)),
      goal({ by: 'A', kind: 'fg' }),
    ]);
    const read = groups[0]?.rows.map((row) => [
      translatePad(english, row.said),
      row.score,
      row.undone,
    ]);
    expect(read).toEqual([
      ['Goal · Away HC', '1–1', false],
      ['Goal · Home HC · Penalty corner', '2–0', true],
      ['Goal · Home HC', '1–0', false],
      ['Match started', null, false],
    ]);
  });

  it('says who recorded each, and which wait to be sent', () => {
    const { history } = folded({
      ledger: ledgerOf([start(), goal({ by: 'H', kind: 'fg' })]),
      ownEventIds: [eventId(1)],
      queued: [queuedOf('t1', setPiece({ by: 'H', kind: 'pc' }))],
    });
    expect(history[0]?.rows.map((row) => [row.by, row.sending])).toEqual([
      ['thisPhone', true],
      ['otherScorer', false],
      ['thisPhone', false],
    ]);
  });

  it('a card before the start is the first period’s', () => {
    const groups = historyOf([suspension({ by: 'H', class: 'green', at: at('pre', 0) }), start()]);
    expect(headings(groups)).toEqual(['1st quarter']);
    expect(rows(groups[0])).toEqual([
      ['Match started', null],
      ['Green card · Home HC', null],
    ]);
  });

  it('the organiser’s abandon is a row in the period it came in, never blank or a draw', () => {
    const groups = historyOf([start(), advance('Q2'), abandon('weather')]);
    expect(headings(groups)).toEqual(['2nd quarter', '1st quarter']);
    expect(rows(groups[0])).toEqual([['Match abandoned', null]]);
  });

  it('what comes after full time stays under the last period played, in order', () => {
    const LAST = ['4th quarter', '3rd quarter', '2nd quarter', '1st quarter'];
    const drawn = withCfg(MATCH, LEAGUE);
    const withdrawn = historyOf([...DRAWN, forfeit('H', 'withdrew')], drawn);
    expect(headings(withdrawn)).toEqual(LAST);
    expect(rows(withdrawn[0])).toEqual([
      ['Withdrew · Home HC', null],
      ['Full time', null],
    ]);
    const settled = historyOf([...DRAWN, settle('A', 'lot')], drawn);
    expect(headings(settled)).toEqual(LAST);
    expect(rows(settled[0])).toEqual([
      ['Away HC won · by lot', null],
      ['Full time', null],
    ]);
  });

  it('an undone settle after an abandon stays under the period the match stopped in', () => {
    const specs = [start(), advance('Q2'), abandon('weather'), settle('H', 'organiser')];
    const groups = historyOf([...specs, voiding(eventId(4))]);
    expect(headings(groups)).toEqual(['2nd quarter', '1st quarter']);
    expect(groups[0]?.rows.map((row) => row.undone)).toEqual([true, false]);
  });

  it('a period this build has no word for is headed as the engine names it', () => {
    const specs = [...TO_SHOOTOUT, advance('OT2'), advance('OT3'), goal({ by: 'H', kind: 'fg' })];
    expect(headings(historyOf(specs, withCfg(MATCH, OVERTIME)))).toEqual([
      'OT3',
      'Overtime 2',
      'Overtime 1',
      '4th quarter',
      '3rd quarter',
      '2nd quarter',
      '1st quarter',
    ]);
  });

  it('nothing recorded, no group', () => {
    const words = { sport: HOCKEY, names: NAMES, cfg: cfgOf({}) };
    expect(periodHistory([], words)).toEqual([]);
    expect(historyOf([])).toEqual([]);
  });
});
