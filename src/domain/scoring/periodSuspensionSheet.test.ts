import { hockeyPadRules, icehockeyPadRules } from '@seazn/engine/pad';
import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { REASON_WORDS, type PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { periodChoose, periodOpen, periodStep, periodStepName } from '@/domain/scoring/periodSheet';
import type { PeriodFlow, PeriodMove } from '@/domain/scoring/periodSheetParts';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { MATCH, NO_SHEET, at, suspension, withCfg, type Spec } from '../../../test/hockeyLedger';
import { A, H, PUSH_BACK, TO_SHOOTOUT, displayOf, made } from '../../../test/hockeyPadFixtures';

/**
 * Card or Penalty (S2-8 design §6.3, rulings 291 to 293; plan Task 5). Every option and tap is written out from the
 * design's table. Ending one early is `periodEndEarly.test.ts`'s.
 */
const STAMP = at('Q1', 500);

/** An organiser's ladder as the database keeps it, red first, with a class of their own and a bench one. */
const CLASSES = {
  red: { minutes: null, teamShort: true, permanent: true },
  sit_out: { minutes: 4, teamShort: false },
  bench: { minutes: 2, teamShort: true },
  green: { minutes: 2, teamShort: true },
  yellow: { minutes: 5, teamShort: true },
};
const LADDER = withCfg(MATCH, { suspensions: { classes: CLASSES } });
const LIVE = displayOf(PUSH_BACK, LADDER);

/** A sport that asks who serves, as ice hockey will: a bench class, a player not known, a goalkeeper (ruling 292). */
const ASKS: PeriodSport = {
  ...HOCKEY,
  asksServer: (suspensionClass, person, known) =>
    suspensionClass === 'bench' || !known || person?.keeper === true,
  keeperServes: false,
};

const p = (personId: string) => `p.${personId}`;
const SQUAD = Array.from({ length: 16 }, (_, i) => i + 1);
const HOME_ROWS = SQUAD.map((n) => p(H(n)));

const flowOf = (move: PeriodMove): PeriodFlow => {
  if (move.kind !== 'flow') throw new Error(`no step: ${move.kind}`);
  return move.flow;
};
const walk = (
  choices: readonly string[] = [],
  display: PeriodDisplay = LIVE,
  sport: PeriodSport = HOCKEY,
): PeriodMove =>
  choices.reduce(
    (move, choice) => periodChoose(sport, flowOf(move), choice, display),
    periodOpen(sport, 'suspension.first', display, STAMP),
  );
const stepAfter = (...args: Parameters<typeof walk>) =>
  periodStep(args[2] ?? HOCKEY, flowOf(walk(...args)), args[1] ?? LIVE);
const ids = (...args: Parameters<typeof walk>) => stepAfter(...args).options.map(({ id }) => id);
const STAY = { kind: 'stay' };
const english = createTranslator('en');
const body = (...args: Parameters<typeof walk>) => {
  const said = stepAfter(...args).body;
  return said !== null && typeof said === 'object' ? translatePad(english, said) : said;
};

const TAP = {
  kind: 'suspension',
  side: 'first',
  class: 'yellow',
  person: 'H-p7',
  servedBy: null,
  reason: null,
  minutes: null,
  stamp: STAMP,
};

describe('Card (design §6.3)', () => {
  it('lists the classes by the ladder, never as the config has them, the organiser’s own last under its key', () => {
    const { title, options } = stepAfter();
    expect(title).toEqual({
      key: 'scoring.hockey.sheet.whichClass',
      vars: { team: 'Home HC' },
    });
    expect(options).toEqual([
      { id: 'class.green', label: { key: 'scoring.hockey.class.green' }, tone: 'standard' },
      { id: 'class.yellow', label: { key: 'scoring.hockey.class.yellow' }, tone: 'standard' },
      { id: 'class.red', label: { key: 'scoring.hockey.class.red' }, tone: 'standard' },
      { id: 'class.sit_out', label: 'sit_out', tone: 'standard' },
      { id: 'class.bench', label: 'bench', tone: 'standard' },
    ]);
  });

  it('then the player, then the reason, No reason first: one tap at the reading when Card was pressed', () => {
    const player = stepAfter(['class.yellow']);
    expect(player.title).toEqual({
      key: 'scoring.hockey.sheet.of',
      vars: { what: { key: 'scoring.hockey.class.yellow' }, team: 'Home HC' },
    });
    expect(player.options.map(({ id }) => id)).toEqual([...HOME_ROWS, 'dontKnow']);
    const reason = stepAfter(['class.yellow', p(H(7))]);
    expect(reason.title).toEqual({ key: 'scoring.hockey.sheet.reason' });
    expect(reason.options.map(({ id }) => id)).toEqual([
      'noReason',
      'minuteLess',
      'minuteMore',
      'reason.tripping',
      'reason.hooking',
      'reason.obstruction',
      'reason.dangerous_play',
      'reason.dissent',
      'reason.time_wasting',
      'reason.other',
    ]);
    expect(reason.options[3]?.label).toEqual({ key: 'scoring.hockey.reason.tripping' });
    expect(walk(['class.yellow', p(H(7)), 'noReason'])).toEqual({ kind: 'tap', tap: TAP });
    const move = walk(['class.yellow', 'dontKnow', 'reason.dissent']);
    expect(move).toEqual({ kind: 'tap', tap: { ...TAP, person: null, reason: 'dissent' } });
    expect(move.kind === 'tap' && made(move.tap, LIVE)).not.toBeNull();
  });

  it('an organiser’s own class records', () => {
    const move = walk(['class.sit_out', p(H(7)), 'noReason']);
    expect(move.kind === 'tap' && made(move.tap, LIVE)?.payload).toEqual({
      by: 'ent-home',
      class: 'sit_out',
      person: 'H-p7',
      at: STAMP,
    });
  });

  it('a player with a green card has the note on their row, and can be picked again (ruling 293)', () => {
    const greened = displayOf(
      [...PUSH_BACK, suspension({ by: 'H', class: 'green', person: H(7), at: at('Q1', 100) })],
      LADDER,
    );
    const noted = stepAfter(['class.green'], greened).options.filter(({ note }) => note != null);
    expect(noted).toEqual([
      {
        id: p(H(7)),
        label: '#7 Home Player 7',
        tone: 'standard',
        note: { key: 'scoring.hockey.sheet.escalated' },
      },
    ]);
    expect(walk(['class.green', p(H(7)), 'noReason'], greened)).toMatchObject({
      kind: 'tap',
      tap: { class: 'green', person: 'H-p7' },
    });
  });

  it('with no team sheet it asks the class and the reason, and names nobody', () => {
    const bare = displayOf(PUSH_BACK, NO_SHEET);
    expect(periodStepName(flowOf(walk(['class.green'], bare)))).toBe('suspension.reason');
    expect(walk(['class.green', 'noReason'], bare)).toEqual({
      kind: 'tap',
      tap: { ...TAP, class: 'green', person: null },
    });
    expect(
      periodStepName(
        flowOf(
          walk(
            ['class.bench'],
            displayOf(PUSH_BACK, {
              ...NO_SHEET,
              cfg: LADDER.cfg,
            }),
            ASKS,
          ),
        ),
      ),
    ).toBe('suspension.reason');
  });

  it('opens nothing where the competition tracks none, or lists no class', () => {
    for (const suspensions of [null, { classes: {} }]) {
      expect(walk([], displayOf(PUSH_BACK, withCfg(MATCH, { suspensions })))).toEqual(STAY);
    }
  });

  it('opens before the start and in the shoot-out as in play', () => {
    for (const specs of [[], TO_SHOOTOUT]) {
      expect(ids([], displayOf(specs))).toEqual(['class.green', 'class.yellow', 'class.red']);
    }
  });

  it('a choice the step does not offer does nothing', () => {
    expect(walk(['class.minor'])).toEqual(STAY);
    expect(walk(['class.yellow', p(A(7))])).toEqual(STAY);
    expect(walk(['class.yellow', p(H(7)), 'reason.fighting'])).toEqual(STAY);
  });

  it('each step has a name of its own; the minutes stay on theirs', () => {
    const name = (choices: readonly string[]) => periodStepName(flowOf(walk(choices, LIVE, ASKS)));
    expect(name([])).toBe('suspension.class');
    expect(name(['class.green'])).toBe('suspension.player');
    expect(name(['class.green', 'dontKnow'])).toBe('suspension.server');
    expect(name(['class.green', p(H(7))])).toBe('suspension.reason');
    expect(name(['class.green', p(H(7)), 'minuteMore'])).toBe('suspension.reason');
  });
});

describe('the minutes (ruling 291)', () => {
  const YELLOW = ['class.yellow', p(H(7))];
  const times = (n: number, id: string) => Array.from({ length: n }, () => id);
  const off = (choices: readonly string[]) =>
    stepAfter(choices)
      .options.filter(({ disabled }) => disabled)
      .map(({ id }) => id);

  it('are said with the class and the player, and move by one', () => {
    expect(body(YELLOW)).toBe('Yellow card · #7 Home Player 7 · 5 min');
    expect(body([...YELLOW, 'minuteMore'])).toBe('Yellow card · #7 Home Player 7 · 6 min');
    expect(body([...YELLOW, 'minuteLess'])).toBe('Yellow card · #7 Home Player 7 · 4 min');
    expect(body(['class.yellow', 'dontKnow'])).toBe('Yellow card · 5 min');
    expect(walk([...YELLOW, 'minuteMore', 'reason.dissent'])).toEqual({
      kind: 'tap',
      tap: { ...TAP, reason: 'dissent', minutes: 6 },
    });
  });

  it('back at the class’s own they are not sent', () => {
    expect(walk([...YELLOW, 'minuteMore', 'minuteLess', 'noReason'])).toEqual({
      kind: 'tap',
      tap: TAP,
    });
  });

  it('stay inside the engine’s bounds, 1 to twice the longest class', () => {
    const top = [...YELLOW, ...times(5, 'minuteMore')];
    expect(body(top)).toBe('Yellow card · #7 Home Player 7 · 10 min');
    expect(off(top)).toEqual(['minuteMore']);
    expect(walk([...top, 'minuteMore'])).toEqual(STAY);
    const least = [...YELLOW, ...times(4, 'minuteLess')];
    expect(body(least)).toBe('Yellow card · #7 Home Player 7 · 1 min');
    expect(off(least)).toEqual(['minuteLess']);
    expect(walk([...least, 'minuteLess'])).toEqual(STAY);
    expect(off(YELLOW)).toEqual([]);
    for (const [choices, minutes] of [
      [top, 10],
      [least, 1],
    ] as const) {
      const move = walk([...choices, 'noReason']);
      expect(move.kind === 'tap' && made(move.tap, LIVE)?.payload).toMatchObject({ minutes });
    }
  });

  it('a permanent class shows none and offers none', () => {
    const red = ['class.red', p(H(7))];
    expect(body(red)).toBe('Red card · #7 Home Player 7');
    expect(ids(red).slice(0, 2)).toEqual(['noReason', 'reason.tripping']);
    expect(walk([...red, 'minuteMore'])).toEqual(STAY);
  });
});

describe('who serves it (ruling 292)', () => {
  it('is asked for a player not known and for a goalkeeper, who is not offered; not for another player', () => {
    const unknown = stepAfter(['class.green', 'dontKnow'], LIVE, ASKS);
    expect(unknown.title).toEqual({
      key: 'scoring.hockey.sheet.whoServes',
      vars: { team: 'Home HC' },
    });
    expect(unknown.options.map(({ id }) => id)).toEqual([...HOME_ROWS.slice(1), 'dontKnow']);
    // A sport whose goalkeeper may serve lists them.
    const serves = { ...ASKS, keeperServes: true };
    expect(ids(['class.green', 'dontKnow'], LIVE, serves)).toEqual([...HOME_ROWS, 'dontKnow']);
    expect(body(['class.green', p(H(1))], LIVE, ASKS)).toBe('Green card · #1 Home Player 1');
    expect(ids(['class.green', p(H(1))], LIVE, ASKS)).toEqual([...HOME_ROWS.slice(1), 'dontKnow']);
    const move = walk(['class.green', p(H(1)), p(H(9)), 'noReason'], LIVE, ASKS);
    expect(move).toEqual({
      kind: 'tap',
      tap: { ...TAP, class: 'green', person: 'H-p1', servedBy: 'H-p9' },
    });
    expect(body(['class.green', p(H(1)), p(H(9))], LIVE, ASKS)).toBe(
      'Green card · #1 Home Player 1 · #9 Home Player 9 · 2 min',
    );
    expect(walk(['class.green', 'dontKnow', 'dontKnow', 'noReason'], LIVE, ASKS)).toMatchObject({
      tap: { person: null, servedBy: null },
    });
    expect(walk(['class.green', p(H(7)), 'noReason'], LIVE, ASKS).kind).toBe('tap');
  });

  it('a bench class asks only that: nobody is penalised, and who serves is recorded', () => {
    const step = stepAfter(['class.bench'], LIVE, ASKS);
    expect(step.title).toEqual({
      key: 'scoring.hockey.sheet.whoServes',
      vars: { team: 'Home HC' },
    });
    expect(step.body).toEqual({
      key: 'scoring.hockey.sheet.chosen',
      vars: { class: 'bench', who: '' },
    });
    expect(walk(['class.bench', p(H(9)), 'noReason'], LIVE, ASKS)).toEqual({
      kind: 'tap',
      tap: { ...TAP, class: 'bench', person: null, servedBy: 'H-p9' },
    });
  });

  it('field hockey never asks: a goalkeeper’s and a nameless card go to the reason', () => {
    for (const choice of [p(H(1)), 'dontKnow']) {
      expect(periodStepName(flowOf(walk(['class.green', choice])))).toBe('suspension.reason');
    }
  });
});

describe('the reasons', () => {
  it('both sports’ lists have words, and nothing else does', () => {
    const listed = [...hockeyPadRules.suspensionReasons, ...icehockeyPadRules.suspensionReasons];
    expect(new Set<string>(REASON_WORDS)).toEqual(new Set(listed));
  });

  it('one with no words shows its own key, and records', () => {
    const sport = { ...HOCKEY, rules: { ...HOCKEY.rules, suspensionReasons: ['lateness'] } };
    const choices = ['class.red', p(H(7))];
    expect(stepAfter(choices, LIVE, sport).options[1]).toEqual({
      id: 'reason.lateness',
      label: 'lateness',
      tone: 'standard',
    });
    expect(walk([...choices, 'reason.lateness'], LIVE, sport)).toMatchObject({
      tap: { reason: 'lateness' },
    });
  });
});
