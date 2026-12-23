import { describe, expect, it } from 'vitest';
import { ICE_HOCKEY } from '@/domain/scoring/iceHockeyFacts';
import { iceHockeySport } from '@/domain/scoring/iceHockeySport';
import { periodBoard, periodClockBar } from '@/domain/scoring/periodBoard';
import {
  correctNow,
  correctStep,
  correctedTo,
  type ClockDelta,
} from '@/domain/scoring/periodCorrect';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { periodChoose, periodOpen, periodStep } from '@/domain/scoring/periodSheet';
import type { PeriodFlow, PeriodMove } from '@/domain/scoring/periodSheetParts';
import type { SportFoldInput } from '@/domain/scoring/scoringSport';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import {
  FACE_OFF,
  MATCH,
  NO_SHEET,
  RECREATIONAL,
  TO_OVERTIME,
  TO_SHOOTOUT,
  at,
  attempt,
  clock,
  goal,
  ledgerOf,
  penalty,
  start,
  withCfg,
  type At,
  type Spec,
} from '../../../test/iceHockeyLedger';

/**
 * Ice hockey as the match runtime scores it (S2-8 plan Task 9): the shared pad on its facts, from the button to the event.
 * Every expected value is a literal written from the design (§6), the rulings or the dictionary.
 */
const inputOf = (specs: readonly Spec[], bootstrap = MATCH): SportFoldInput => ({
  bootstrap,
  ledger: ledgerOf(specs),
  queued: [],
  ownEventIds: [],
  toss: null,
});

function foldedAs(specs: readonly Spec[], bootstrap = MATCH) {
  const fold = iceHockeySport.fold(inputOf(specs, bootstrap));
  if (fold.kind !== 'folded') throw new Error(`did not fold: ${fold.reason}`);
  return fold;
}
const displayOf = (specs: readonly Spec[], bootstrap = MATCH): PeriodDisplay =>
  foldedAs(specs, bootstrap).display;

const LIVE = displayOf(FACE_OFF);
const STAMP = at('P1', 500);
const english = createTranslator('en');

const flowOf = (move: PeriodMove): PeriodFlow => {
  if (move.kind !== 'flow') throw new Error(`no step: ${move.kind}`);
  return move.flow;
};
/** Opens `id`, then makes `choices` one after another. */
const walk = (id: string, choices: readonly string[], display: PeriodDisplay = LIVE) =>
  choices.reduce(
    (move, choice) => periodChoose(ICE_HOCKEY, flowOf(move), choice, display),
    periodOpen(ICE_HOCKEY, id, display, STAMP),
  );
const stepAfter = (id: string, choices: readonly string[], display: PeriodDisplay = LIVE) =>
  periodStep(ICE_HOCKEY, flowOf(walk(id, choices, display)), display);
const titleAfter = (...args: Parameters<typeof stepAfter>) =>
  translatePad(english, stepAfter(...args).title);
const idsAfter = (...args: Parameters<typeof stepAfter>) =>
  stepAfter(...args).options.map(({ id }) => id);
/** What the step says is chosen so far, whole. */
const bodyAfter = (...args: Parameters<typeof stepAfter>) =>
  JSON.stringify(stepAfter(...args).body);
/** What the choices send. */
const sentAfter = (id: string, choices: readonly string[], display: PeriodDisplay = LIVE) => {
  const move = walk(id, choices, display);
  if (move.kind !== 'tap') throw new Error(`no tap: ${move.kind}`);
  return iceHockeySport.eventFor(move.tap, { bootstrap: MATCH, display });
};

const P = (side: 'H' | 'A', n: number) => `p.${side}-p${n}`;
const LADDER = [
  'minor',
  'bench_minor',
  'double_minor',
  'major',
  'misconduct',
  'game_misconduct',
  'match',
];

describe('iceHockeySport', () => {
  it('is the bootstrap’s ice hockey, at the engine’s epoch', () => {
    expect([iceHockeySport.key, iceHockeySport.epoch]).toEqual(['icehockey', 3]);
  });

  it('writes Home’s line: a shoot-out win is one goal, whatever the shots', () => {
    const round = [attempt('H', true), attempt('A', false)];
    const won = [...round, ...round, ...round];
    expect(iceHockeySport.resultLine(displayOf([...TO_SHOOTOUT, ...won]))).toBe('1–0 (3–0)');
    expect(iceHockeySport.resultLine(displayOf([...TO_OVERTIME, goal('A')]))).toBe('0–1');
  });

  it('draws the pad in ice hockey’s words: Goal and Penalty, with no third button', () => {
    const pad = iceHockeySport.pad(LIVE, { kind: 'synced' });
    expect(pad.halves[0].hint).toEqual({ key: 'scoring.iceHockey.hint' });
    const [first] = periodBoard(ICE_HOCKEY, LIVE, null).columns;
    expect(first.actions.map(({ id, label }) => [id, translatePad(english, label)])).toEqual([
      ['goal.first', 'Goal'],
      ['suspension.first', 'Penalty'],
    ]);
  });
});

describe('Goal: the scorer first, and the kind only if the scorer says it (ruling 282)', () => {
  it('no kind chosen sends none; the assists are asked, two at most', () => {
    expect(titleAfter('goal.first', [])).toBe('Who scored? · Home IHC');
    expect(idsAfter('goal.first', []).slice(0, 4)).toEqual([
      'kind.pp',
      'kind.sh',
      'kind.ps',
      'emptyNet',
    ]);
    expect(titleAfter('goal.first', [P('H', 9)])).toBe('First assist?');
    expect(titleAfter('goal.first', [P('H', 9), P('H', 7)])).toBe('Second assist?');
    expect(sentAfter('goal.first', [P('H', 9), P('H', 7), P('H', 4)])).toEqual({
      type: 'icehockey.goal',
      payload: { by: 'ent-home', person: 'H-p9', assists: ['H-p7', 'H-p4'], at: STAMP },
    });
    expect(sentAfter('goal.first', [P('H', 9), 'noAssist'])?.payload).toEqual({
      by: 'ent-home',
      person: 'H-p9',
      at: STAMP,
    });
  });

  it('a kind chosen is sent, and one turned off again is not', () => {
    const kindSent = (...choices: string[]) =>
      (sentAfter('goal.first', [...choices, 'dontKnow', 'noAssist'])?.payload as { kind?: string })
        .kind;
    expect(kindSent('kind.pp')).toBe('pp');
    expect(kindSent('kind.pp', 'kind.sh')).toBe('sh');
    expect(kindSent('kind.pp', 'kind.pp')).toBeUndefined();
  });
});

describe('Penalty', () => {
  it('offers the classes the match lists: seven, or a recreational league’s two', () => {
    const recreational = displayOf(FACE_OFF, withCfg(RECREATIONAL));
    expect(titleAfter('suspension.first', [])).toBe('Which penalty? · Home IHC');
    expect(idsAfter('suspension.first', [])).toEqual(LADDER.map((key) => `class.${key}`));
    expect(idsAfter('suspension.first', [], recreational)).toEqual([
      'class.minor',
      'class.bench_minor',
    ]);
  });

  it('a bench minor asks who serves it at once, and sends them with nobody penalised', () => {
    expect(titleAfter('suspension.first', ['class.bench_minor'])).toBe('Who serves it? · Home IHC');
    expect(
      sentAfter('suspension.first', ['class.bench_minor', P('H', 8), 'reason.too_many_men']),
    ).toEqual({
      type: 'icehockey.suspension.start',
      payload: {
        by: 'ent-home',
        class: 'bench_minor',
        servedBy: 'H-p8',
        reason: 'too_many_men',
        at: STAMP,
      },
    });
  });

  it('a skater’s asks nothing more; a goalkeeper’s and one not known ask who serves it', () => {
    const after = (who: string) => titleAfter('suspension.first', ['class.minor', who]);
    expect(after(P('H', 2))).toBe('Reason');
    expect(after(P('H', 1))).toBe('Who serves it? · Home IHC');
    expect(after('dontKnow')).toBe('Who serves it? · Home IHC');
    expect(
      sentAfter('suspension.first', ['class.minor', P('H', 1), P('H', 2), 'noReason'])?.payload,
    ).toEqual({ by: 'ent-home', class: 'minor', person: 'H-p1', servedBy: 'H-p2', at: STAMP });
  });

  it('who serves it lists every skater and no goalkeeper, whoever is penalised (ruling R25)', () => {
    const home = MATCH.sides.home!;
    // Two goalkeepers dress for a match: 1 starts and 16 is on the bench.
    const lineup = home.lineup.map((row) =>
      row.personId === 'H-p16' ? { ...row, positionKey: 'G' } : row,
    );
    const two = { ...MATCH, sides: { ...MATCH.sides, home: { ...home, lineup } } };
    const display = displayOf(FACE_OFF, two);
    const skaters = Array.from({ length: 14 }, (_, i) => P('H', i + 2));
    for (const asked of [
      ['class.bench_minor'],
      ['class.minor', 'dontKnow'],
      ['class.minor', P('H', 1)],
    ])
      expect(idsAfter('suspension.first', asked, display), asked.join()).toEqual([
        ...skaters,
        'dontKnow',
      ]);
    // Who is penalised can be a goalkeeper: that step keeps both.
    expect(idsAfter('suspension.first', ['class.minor'], display)).toContain(P('H', 16));
  });

  it('offers the engine’s nineteen reasons', () => {
    const reasons = idsAfter('suspension.first', ['class.minor', P('H', 2)]).filter((id) =>
      id.startsWith('reason.'),
    );
    expect(reasons).toHaveLength(19);
  });

  it('with no team sheet asks the reason alone', () => {
    const bare = displayOf(FACE_OFF, NO_SHEET);
    expect(titleAfter('suspension.first', ['class.bench_minor'], bare)).toBe('Reason');
  });
});

describe('the clock counts down (ruling 287)', () => {
  const faceOf = (specs: readonly Spec[], reading: number, bootstrap = MATCH) =>
    periodClockBar(ICE_HOCKEY, displayOf(specs, bootstrap), reading).time;

  it('before the start it reads the first period’s whole length', () => {
    expect(faceOf([], 0)).toBe('20:00');
    expect(faceOf([], 0, withCfg({ periods: { count: 3, minutes: 15 } }))).toBe('15:00');
    expect(faceOf([start()], 0)).toBe('20:00');
  });

  it('8:20 left is 700 s played of twenty minutes, and 1:00 left 240 s of a five-minute overtime', () => {
    const correct = (from: At, steps: readonly ClockDelta[], shown: string) => {
      const before = from.period === 'OT' ? TO_OVERTIME : [start()];
      const display = displayOf([...before, clock(true, at(from.period, 0))]);
      const delta = steps.reduce(
        (held, by) => correctStep(ICE_HOCKEY, display, from.elapsed, held, by),
        0,
      );
      expect(correctNow(ICE_HOCKEY, display, from.elapsed, delta).time).toBe(shown);
      const elapsed = correctedTo(display, from.elapsed, delta);
      return iceHockeySport.eventFor(
        { kind: 'clock', running: true, elapsed },
        { bootstrap: MATCH, display },
      );
    };
    // From 9:30 left: a minute off, then ten seconds. From 0:50 left: ten seconds back.
    expect(correct(at('P1', 630), [-60, -10], '8:20')).toMatchObject({
      type: 'icehockey.clock',
      payload: { running: true, at: { period: 'P1', elapsed: 700 } },
    });
    expect(correct(at('OT', 250), [10], '1:00')?.payload).toEqual({
      running: true,
      at: { period: 'OT', elapsed: 240 },
    });
  });
});

describe('strength in overtime, at three a side', () => {
  const minor = (side: 'H' | 'A', elapsed: number) =>
    penalty(side, 'minor', { at: at('OT', elapsed) });
  const strengthOn = (specs: readonly Spec[], elapsed: number) =>
    displayOf(specs).strengthAt(at('OT', elapsed));

  it('one minor reads 4 v 3 until it is over, and nobody goes under three', () => {
    const one = [...TO_OVERTIME, minor('A', 30)];
    expect([strengthOn(one, 30), strengthOn(one, 149), strengthOn(one, 150)]).toEqual([
      '4v3',
      '4v3',
      null,
    ]);
    const three = [...TO_OVERTIME, minor('A', 30), minor('A', 40), minor('A', 50)];
    expect([strengthOn(three, 60), strengthOn(three, 150), strengthOn(three, 160)]).toEqual([
      '5v3',
      '5v3',
      '4v3',
    ]);
  });

  it('one each is 3 v 3 while both run', () => {
    const both = [...TO_OVERTIME, minor('A', 30), minor('H', 50)];
    expect([strengthOn(both, 60), strengthOn(both, 150), strengthOn(both, 170)]).toEqual([
      '3v3',
      '3v4',
      null,
    ]);
  });

  it('a misconduct is even, and a minor carried in from the third period counts till it is over', () => {
    const misconduct = penalty('A', 'misconduct', { at: at('OT', 30) });
    expect(strengthOn([...TO_OVERTIME, misconduct], 60)).toBeNull();
    const carried = [
      ...TO_OVERTIME.slice(0, -1),
      penalty('A', 'minor', { at: at('P3', 1150) }),
      TO_OVERTIME.at(-1)!,
    ];
    expect([strengthOn(carried, 0), strengthOn(carried, 69), strengthOn(carried, 70)]).toEqual([
      '4v3',
      '4v3',
      null,
    ]);
  });
});

describe('a goal’s assists, in the last-tap line and in History', () => {
  const lineOf = (display: PeriodDisplay) =>
    translatePad(english, iceHockeySport.pad(display, { kind: 'synced' }).lastTap!.text!);
  const words = (assists: readonly string[] | undefined, kind?: string) => {
    const specs = [
      ...FACE_OFF,
      goal('H', { kind, person: 'H-p9', ...(assists ? { assists } : {}), at: at('P1', 718) }),
    ];
    const { display, history } = foldedAs(specs);
    const line = lineOf(display);
    expect(translatePad(english, history[0]!.rows[0]!.said)).toBe(line);
    return line;
  };

  it('two by their numbers after the scorer, one alone, and none adds nothing', () => {
    expect(words(['H-p7', 'H-p4'])).toBe('Goal · Home IHC · #9 Home Player 9 (#7, #4) 8:02');
    expect(words(['H-p7'], 'pp')).toBe('Goal · Home IHC · Power play · #9 Home Player 9 (#7) 8:02');
    expect(words(undefined)).toBe('Goal · Home IHC · #9 Home Player 9 8:02');
  });

  it('with no scorer they stand alone, and one the phone cannot name is left out', () => {
    expect(lineOf(displayOf([...FACE_OFF, goal('H', { assists: ['H-p7'] })]))).toBe(
      'Goal · Home IHC · (#7)',
    );
    const unnamed = {
      ...MATCH,
      sides: {
        ...MATCH.sides,
        home: {
          ...MATCH.sides.home!,
          members: MATCH.sides.home!.members.filter(({ personId }) => personId !== 'H-p7'),
        },
      },
    };
    const assisted = goal('H', { person: 'H-p9', assists: ['H-p7', 'H-p4'] });
    expect(lineOf(displayOf([...FACE_OFF, assisted], unnamed))).toBe(
      'Goal · Home IHC · #9 Home Player 9 (#4)',
    );
  });

  // A sheet may give some players no number: such an assist is said by name, so the line can take more than one line.
  it('one with no shirt number is named, beside one with a number and alone', () => {
    const home = MATCH.sides.home!;
    const lineup = home.lineup.map(({ squadNumber, ...row }) =>
      row.personId === 'H-p7' ? row : { ...row, squadNumber },
    );
    const bare = { ...MATCH, sides: { ...MATCH.sides, home: { ...home, lineup } } };
    const said = (assists: readonly string[]) => {
      const goals = [...FACE_OFF, goal('H', { person: 'H-p9', assists, at: at('P1', 718) })];
      const { display, history } = foldedAs(goals, bare);
      return [lineOf(display), translatePad(english, history[0]!.rows[0]!.said)];
    };
    const both = 'Goal · Home IHC · #9 Home Player 9 (Home Player 7, #4) 8:02';
    expect(said(['H-p7', 'H-p4'])).toEqual([both, both]);
    const alone = 'Goal · Home IHC · #9 Home Player 9 (Home Player 7) 8:02';
    expect(said(['H-p7'])).toEqual([alone, alone]);
  });
});

/** The words the engine's own lists meet, read for ice hockey: the web pad's and overlay's, so scorer and viewer read one. */
describe('ice hockey’s words', () => {
  const WORDS = {
    'class.minor': ['Minor', 'Penalidad menor', 'Pénalité mineure', 'Kleine straf'],
    'class.bench_minor': ['Bench minor', 'Menor de banquillo', 'Mineure de banc', 'Bankstraf'],
    'class.double_minor': ['Double minor', 'Doble menor', 'Double mineure', 'Dubbele kleine straf'],
    'class.major': ['Major', 'Penalidad mayor', 'Pénalité majeure', 'Grote straf'],
    'class.misconduct': ['Misconduct', 'Mala conducta', 'Inconduite', 'Wangedrag'],
    'class.game_misconduct': [
      'Game misconduct',
      'Mala conducta de partido',
      'Inconduite de match',
      'Wangedrag wedstrijd',
    ],
    'class.match': ['Match penalty', 'Penalidad de partido', 'Pénalité de match', 'Matchstraf'],
    'class.any': ['Penalty', 'Penalidad', 'Pénalité', 'Straf'],
    'column.suspension': ['Penalty', 'Penalidad', 'Pénalité', 'Straf'],
    'mark.misconduct': ['Misc.', 'M. cond.', 'Incond.', 'Wangedr.'],
    'mark.game_misconduct': ['Game', 'M. c. part.', 'Inc. match', 'Wang. w.'],
    'mark.match': ['Match', 'Partido', 'Match', 'Match'],
    'goalKind.pp': ['Power play', 'Superioridad', 'Supériorité', 'Powerplay'],
    'goalKind.sh': ['Short-handed', 'Inferioridad', 'Infériorité', 'Ondertal'],
    'goalKind.ps': ['Penalty shot', 'Penalti', 'Tir de pénalité', 'Strafschot'],
    'outcome.post': ['Hit the post', 'Al poste', 'Sur le poteau', 'Op de paal'],
    'period.P1': ['1st period', '1.er periodo', '1re période', '1e periode'],
    'period.OT': ['Overtime', 'Prórroga', 'Prolongation', 'Verlenging'],
    'reason.holding_the_stick': [
      'Holding the stick',
      'Sujeción del stick',
      'Retenue du bâton',
      'Vasthouden van de stick',
    ],
    'reason.slashing': ['Slashing', 'Golpe con el stick', 'Coup de bâton', 'Slaan met de stick'],
    'reason.high_sticking': ['High-sticking', 'Stick alto', 'Bâton élevé', 'Hoge stick'],
    'reason.cross_checking': [
      'Cross-checking',
      'Golpe cruzado con el stick',
      'Double-échec',
      'Duwen met de stick',
    ],
    'reason.roughing': ['Roughing', 'Juego brusco', 'Rudesse', 'Ruw spel'],
    'reason.interference': ['Interference', 'Interferencia', 'Interférence', 'Obstructie'],
  } as const;

  it.each(Object.entries(WORDS))('%s', (word, said) => {
    const key = `scoring.iceHockey.${word}` as keyof typeof en;
    expect([en, es, fr, nl].map((dictionary) => dictionary[key])).toEqual(said);
  });

  it('every class and reason the engine lists has a word in every language', () => {
    const { cfg } = LIVE;
    const keys = [
      ...ICE_HOCKEY.rules.suspensionClasses(cfg).map((word) => `class.${word}`),
      ...ICE_HOCKEY.rules.suspensionReasons.map((word) => `reason.${word}`),
      ...ICE_HOCKEY.module
        .playPhases(cfg)
        .slice(1)
        .map((word) => `period.${word}`),
    ].map((word) => `scoring.iceHockey.${word}`);
    expect(keys).toHaveLength(7 + 19 + 5);
    for (const dictionary of [en, es, fr, nl])
      expect(keys.filter((key) => !(key in dictionary))).toEqual([]);
  });
});

describe('a player sent off (the phone round’s F4, as football leaves them out)', () => {
  const off = (key: string, n = 9) => penalty('H', key, { person: `H-p${n}`, at: at('P1', 60) });
  const offered = (id: string, choices: readonly string[], display: PeriodDisplay) =>
    idsAfter(id, choices, display).includes(P('H', 9));
  /** Every step that lists home's players, as the scorer reaches it. */
  const STEPS: readonly (readonly [string, readonly string[]])[] = [
    ['goal.first', []],
    ['goal.first', [P('H', 7)]],
    ['goal.first', [P('H', 7), P('H', 4)]],
    ['goal.second', ['ownGoal']],
    ['shot.first', ['outcome.saved']],
    ['piece.first', ['outcome.saved']],
    ['suspension.first', ['class.bench_minor']],
  ];

  it.each(['game_misconduct', 'match'])('%s: is in no list, and the rest of the team is', (key) => {
    const display = displayOf([...FACE_OFF, off(key)]);
    for (const [id, choices] of STEPS) {
      expect(offered(id, choices, LIVE), `${id} ${choices}`).toBe(true);
      expect(offered(id, choices, display), `${id} ${choices}`).toBe(false);
      expect(idsAfter(id, choices, display)).toContain(P('H', 8));
    }
    // The other team's own #9 is not theirs.
    expect(idsAfter('goal.second', [], display)).toContain(P('A', 9));
  });

  // Ruling R33: a major and a game misconduct for one hit are two penalties to one player, given in either order.
  it.each([
    ['major', 'game_misconduct'],
    ['game_misconduct', 'major'],
    ['match', 'minor'],
  ])('%s, then %s, to the same player: both are recorded', (first, second) => {
    const again = displayOf([...FACE_OFF, off(first)]);
    expect(offered('suspension.first', [`class.${second}`], again)).toBe(true);
    expect(
      sentAfter('suspension.first', [`class.${second}`, P('H', 9), 'noReason'], again),
    ).toEqual({
      type: 'icehockey.suspension.start',
      payload: { by: 'ent-home', class: second, person: 'H-p9', at: STAMP },
    });
  });

  it('the penalty’s last step still names a player sent off', () => {
    const again = displayOf([...FACE_OFF, off('game_misconduct')]);
    const chosen = ['class.minor', P('H', 9)] as const;
    expect(bodyAfter('suspension.first', chosen, LIVE)).toContain('#9');
    expect(bodyAfter('suspension.first', chosen, again)).toBe(
      bodyAfter('suspension.first', chosen, LIVE),
    );
  });

  it('they cannot serve another’s penalty: not offered, and one picked meanwhile is not sent', () => {
    const serving = ['class.minor', 'dontKnow'] as const;
    const again = displayOf([...FACE_OFF, off('match')]);
    expect(offered('suspension.first', serving, LIVE)).toBe(true);
    expect(offered('suspension.first', serving, again)).toBe(false);
    const move = walk('suspension.first', [...serving, P('H', 9), 'noReason']);
    if (move.kind !== 'tap') throw new Error(move.kind);
    expect(iceHockeySport.eventFor(move.tap, { bootstrap: MATCH, display: LIVE })).not.toBeNull();
    expect(iceHockeySport.eventFor(move.tap, { bootstrap: MATCH, display: again })).toBeNull();
  });

  it('takes no shot of the shoot-out', () => {
    const shootout = [...TO_SHOOTOUT, off('match')];
    expect(offered('scored.first', [], displayOf(TO_SHOOTOUT))).toBe(true);
    expect(offered('scored.first', [], displayOf(shootout))).toBe(false);
  });

  it.each(['minor', 'double_minor', 'major', 'misconduct'])('%s: is still offered', (key) => {
    expect(offered('goal.first', [], displayOf([...FACE_OFF, off(key)]))).toBe(true);
  });

  it('undoing the penalty brings the player back', () => {
    const specs = [...FACE_OFF, off('match')];
    const undone = { type: 'core.void', payload: { event_id: `ev-${specs.length}` } };
    const ledger = ledgerOf(specs);
    const fold = iceHockeySport.fold({
      ...inputOf(specs),
      ledger: [...ledger, { ...ledgerOf([...specs, undone]).at(-1)!, voids: ledger.at(-1)!.id }],
    });
    if (fold.kind !== 'folded') throw new Error(fold.reason);
    expect(offered('goal.first', [], fold.display)).toBe(true);
  });

  it('a match penalty whose five minutes are over still keeps its player out', () => {
    const later = [...FACE_OFF, off('match'), goal('A', { at: at('P1', 600) })];
    expect(displayOf(later).sides.first.suspensions).toEqual([]);
    expect(offered('goal.first', [], displayOf(later))).toBe(false);
  });

  it('its five minutes can still be ended early, and it still names the player', () => {
    const display = displayOf([
      ...FACE_OFF,
      penalty('H', 'match', { person: 'H-p9', at: at('P1', 400) }),
    ]);
    expect(display.sides.first.suspensions[0]?.person?.personId).toBe('H-p9');
    expect(sentAfter('end.first.match.H-p9', [], display)).toEqual({
      type: 'icehockey.suspension.end',
      payload: { by: 'ent-home', class: 'match', person: 'H-p9', at: STAMP },
    });
  });

  // Another scorer's penalty lands while the sheet is up: the row pressed is no longer anybody the pad may name.
  it('a goal whose scorer is sent off meanwhile records nothing', () => {
    const move = walk('goal.first', [P('H', 9), 'noAssist']);
    if (move.kind !== 'tap') throw new Error(move.kind);
    const display = displayOf([...FACE_OFF, off('match')]);
    expect(iceHockeySport.eventFor(move.tap, { bootstrap: MATCH, display })).toBeNull();
  });

  it('with no team sheet, or nobody named, nothing changes', () => {
    const nobody = penalty('H', 'match', { at: at('P1', 60) });
    expect(offered('goal.first', [], displayOf([...FACE_OFF, nobody]))).toBe(true);
    const bare = displayOf([...FACE_OFF, off('match')], NO_SHEET);
    expect(walk('suspension.first', ['class.minor'], bare)).toMatchObject({
      flow: { step: 'reason' },
    });
    expect(walk('goal.first', [], bare)).toEqual(
      walk('goal.first', [], displayOf(FACE_OFF, NO_SHEET)),
    );
  });
});
