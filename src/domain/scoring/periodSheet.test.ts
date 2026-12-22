import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import { createTranslator } from '@/i18n/translate';
import { translatePad } from '@/i18n/padText';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import type { PeriodDisplay } from '@/domain/scoring/periodPadTypes';
import { periodChoose, periodOpen, periodStep, periodStepName } from '@/domain/scoring/periodSheet';
import type { PeriodFlow, PeriodMove } from '@/domain/scoring/periodSheetParts';
import type { PeriodSport } from '@/domain/scoring/periodTypes';
import { AWAY, HOME, MATCH, NO_SHEET, at, withCfg } from '../../../test/hockeyLedger';
import { A, H, PUSH_BACK, TO_SHOOTOUT, displayOf, made } from '../../../test/hockeyPadFixtures';

/**
 * The step sheets of the sports played in periods (S2-8 design §6.3 to §6.6; plan Task 5), on field hockey's facts and, for
 * what it has none of, a test sport's. Every title, option and tap is written out from the design's table; the suspension's
 * own sheet is `periodSuspensionSheet.test.ts`'s.
 */
const STAMP = at('Q1', 500);
const LIVE = displayOf(PUSH_BACK);
const SHOOTOUT = displayOf(TO_SHOOTOUT);
const BARE = displayOf(PUSH_BACK, NO_SHEET);

/** Ice hockey's shape before it has facts: the player first, the kind optional, assists recorded. */
const PLAYER_FIRST: PeriodSport = {
  ...HOCKEY,
  goalFirst: 'player',
  rules: { ...HOCKEY.rules, goalKindRequired: false },
};
const KINDS = { goalKinds: ['fg', 'pp', 'sh', 'ps', 'og'] };
const ASSISTED = displayOf(PUSH_BACK, withCfg(MATCH, { ...KINDS, assists: true }));

const p = (personId: string) => `p.${personId}`;
const SQUAD = Array.from({ length: 16 }, (_, i) => i + 1);
const HOME_ROWS = SQUAD.map((n) => p(H(n)));
const AWAY_ROWS = SQUAD.map((n) => p(A(n)));

const flowOf = (move: PeriodMove): PeriodFlow => {
  if (move.kind !== 'flow') throw new Error(`no step: ${move.kind}`);
  return move.flow;
};
/** Opens `id`, then makes `choices` one after another. */
const walk = (
  id: string,
  choices: readonly string[] = [],
  display: PeriodDisplay = LIVE,
  sport: PeriodSport = HOCKEY,
): PeriodMove =>
  choices.reduce(
    (move, choice) => periodChoose(sport, flowOf(move), choice, display),
    periodOpen(sport, id, display, STAMP),
  );
const stepAfter = (...args: Parameters<typeof walk>) =>
  periodStep(args[3] ?? HOCKEY, flowOf(walk(...args)), args[2] ?? LIVE);
const ids = (...args: Parameters<typeof walk>) => stepAfter(...args).options.map(({ id }) => id);
const STAY = { kind: 'stay' };
const english = createTranslator('en');
const labels = (...args: Parameters<typeof walk>) =>
  stepAfter(...args).options.map(({ label }) =>
    typeof label === 'object' ? translatePad(english, label) : label,
  );

describe('Goal, the kind first (ruling 282)', () => {
  const tap = {
    kind: 'goal',
    side: 'first',
    goalKind: 'fg',
    person: 'H-p9',
    assists: [],
    emptyNet: false,
    stamp: STAMP,
  };

  it('asks the kind, own goal last, then who scored: one tap at the reading when Goal was pressed', () => {
    expect(stepAfter('goal.first').title).toEqual({
      key: 'scoring.hockey.sheet.whichGoal',
      vars: { team: 'Home HC' },
    });
    expect(ids('goal.first')).toEqual(['kind.fg', 'kind.pc', 'kind.stroke', 'kind.og']);
    expect(labels('goal.first')).toEqual([
      'Field goal',
      'Penalty corner',
      'Penalty stroke',
      'Own goal (by Away HC)',
    ]);
    const scorer = stepAfter('goal.first', ['kind.pc']);
    expect(scorer.title).toEqual({
      key: 'scoring.hockey.sheet.whoScored',
      vars: { team: 'Home HC' },
    });
    expect(scorer.body).toEqual({ key: 'scoring.hockey.goalKind.pc' });
    expect(ids('goal.first', ['kind.pc'])).toEqual(['emptyNet', ...HOME_ROWS, 'dontKnow']);
    expect(walk('goal.first', ['kind.fg', p(H(9))])).toEqual({ kind: 'tap', tap });
    expect(walk('goal.first', ['kind.pc', 'dontKnow'])).toEqual({
      kind: 'tap',
      tap: { ...tap, goalKind: 'pc', person: null },
    });
  });

  it('a player reads "#9 Home Player 9"', () => {
    expect(stepAfter('goal.first', ['kind.fg']).options[9]).toEqual({
      id: p(H(9)),
      label: '#9 Home Player 9',
      tone: 'standard',
    });
  });

  it('Empty net is a switch: turned, turned back, and carried by the tap', () => {
    const at = (choices: readonly string[]) => stepAfter('goal.first', choices).options[0];
    expect(at(['kind.fg'])).toMatchObject({ kind: 'toggle', checked: false });
    expect(at(['kind.fg', 'emptyNet'])).toMatchObject({ kind: 'toggle', checked: true });
    expect(at(['kind.fg', 'emptyNet', 'emptyNet'])).toMatchObject({ checked: false });
    expect(walk('goal.first', ['kind.fg', 'emptyNet', p(H(9))])).toEqual({
      kind: 'tap',
      tap: { ...tap, emptyNet: true },
    });
  });

  it('an own goal lists the other team’s players, and counts for the column it was tapped in', () => {
    expect(stepAfter('goal.first', ['kind.og']).title).toEqual({
      key: 'scoring.hockey.sheet.whoPutItIn',
    });
    expect(ids('goal.first', ['kind.og'])).toEqual(['emptyNet', ...AWAY_ROWS, 'dontKnow']);
    const move = walk('goal.first', ['kind.og', p(A(4))]);
    expect(move).toEqual({ kind: 'tap', tap: { ...tap, goalKind: 'og', person: 'A-p4' } });
    expect(move.kind === 'tap' && made(move.tap, LIVE)?.payload).toEqual({
      by: 'ent-away',
      kind: 'og',
      person: 'A-p4',
      at: STAMP,
    });
  });

  it('with no team sheet the kind sends at once, an own goal too', () => {
    expect(walk('goal.first', ['kind.stroke'], BARE)).toEqual({
      kind: 'tap',
      tap: { ...tap, goalKind: 'stroke', person: null },
    });
    expect(walk('goal.first', ['kind.og'], BARE)).toMatchObject({
      kind: 'tap',
      tap: { goalKind: 'og', person: null },
    });
  });

  it('one team sheet of two: an own goal asks for the team that has one', () => {
    const half = { ...MATCH, sides: { ...MATCH.sides, home: { ...HOME, lineup: [] } } };
    const display = displayOf(PUSH_BACK, half);
    expect(walk('goal.first', ['kind.fg'], display).kind).toBe('tap');
    expect(ids('goal.first', ['kind.og'], display)).toEqual(['emptyNet', ...AWAY_ROWS, 'dontKnow']);
    expect(walk('goal.second', ['kind.og'], display).kind).toBe('tap');
  });

  it('a kind the organiser added shows under its key, before Own goal, and records', () => {
    const own = displayOf(PUSH_BACK, withCfg(MATCH, { goalKinds: ['og', 'golden', 'pc'] }));
    expect(ids('goal.first', [], own)).toEqual(['kind.fg', 'kind.golden', 'kind.pc', 'kind.og']);
    expect(stepAfter('goal.first', [], own).options[1]?.label).toBe('golden');
    const move = walk('goal.first', ['kind.golden', p(H(9))], own);
    expect(move.kind === 'tap' && made(move.tap, own)?.payload).toMatchObject({ kind: 'golden' });
  });

  it('asks for no assist, even where the competition records them', () => {
    expect(walk('goal.first', ['kind.fg', p(H(9))], ASSISTED).kind).toBe('tap');
  });
});

describe('Goal, the player first (ruling 282)', () => {
  const walked = (choices: readonly string[], display = ASSISTED) =>
    walk('goal.first', choices, display, PLAYER_FIRST);
  const step = (choices: readonly string[]) =>
    stepAfter('goal.first', choices, ASSISTED, PLAYER_FIRST);
  const optionIds = (choices: readonly string[]) => step(choices).options.map(({ id }) => id);
  const without = (...out: readonly number[]) =>
    HOME_ROWS.filter((id) => !out.map((n) => p(H(n))).includes(id));

  it('asks who scored: the kinds and Empty net as switches, the players, Own goal, Don’t know', () => {
    const { title, body, options } = step([]);
    expect(title).toEqual({ key: 'scoring.hockey.sheet.whoScored', vars: { team: 'Home HC' } });
    expect(body).toBeNull();
    expect(options.map(({ id }) => id)).toEqual([
      'kind.pp',
      'kind.sh',
      'kind.ps',
      'emptyNet',
      ...HOME_ROWS,
      'ownGoal',
      'dontKnow',
    ]);
    expect(options.slice(0, 4).map(({ kind, checked }) => [kind, checked])).toEqual(
      Array.from({ length: 4 }, () => ['toggle', false]),
    );
  });

  it('one kind at most: a second takes over, the same one again is none', () => {
    const on = (choices: readonly string[]) =>
      step(choices)
        .options.filter(({ checked }) => checked)
        .map(({ id }) => id);
    expect(on(['kind.pp'])).toEqual(['kind.pp']);
    expect(on(['kind.pp', 'emptyNet', 'kind.sh'])).toEqual(['kind.sh', 'emptyNet']);
    expect(on(['kind.pp', 'kind.pp'])).toEqual([]);
    // The switch says it; the line above the players does not say it again.
    expect(step(['kind.pp']).body).toBeNull();
    expect(walked(['kind.pp', p(H(9)), 'noAssist'])).toMatchObject({ tap: { goalKind: 'pp' } });
    expect(walked([p(H(9)), 'noAssist'])).toMatchObject({ tap: { goalKind: null } });
  });

  it('then the first assist and the second: neither the scorer nor the first assist again', () => {
    expect(step([p(H(9))])).toMatchObject({
      title: { key: 'scoring.hockey.sheet.firstAssist' },
      body: '#9 Home Player 9',
    });
    expect(optionIds([p(H(9))])).toEqual([...without(9), 'noAssist']);
    expect(step([p(H(9)), p(H(8))])).toMatchObject({
      title: { key: 'scoring.hockey.sheet.secondAssist' },
      body: '#8 Home Player 8',
    });
    expect(optionIds([p(H(9)), p(H(8))])).toEqual([...without(8, 9), 'noSecondAssist']);
    const move = walked([p(H(9)), p(H(8)), p(H(12))]);
    expect(move).toEqual({
      kind: 'tap',
      tap: {
        kind: 'goal',
        side: 'first',
        goalKind: null,
        person: 'H-p9',
        assists: ['H-p8', 'H-p12'],
        emptyNet: false,
        stamp: STAMP,
      },
    });
    expect(move.kind === 'tap' && made(move.tap, ASSISTED, PLAYER_FIRST)).not.toBeNull();
    expect(walked([p(H(9)), p(H(8)), 'noSecondAssist'])).toMatchObject({
      tap: { assists: ['H-p8'] },
    });
    expect(walked([p(H(9)), 'noAssist'])).toMatchObject({ kind: 'tap', tap: { assists: [] } });
    // The two steps are the engine's own number of assists.
    expect(HOCKEY.rules.assistsMax).toBe(2);
  });

  it('a scorer nobody saw can still have an assist', () => {
    expect(optionIds(['dontKnow'])).toEqual([...HOME_ROWS, 'noAssist']);
    expect(step(['dontKnow']).body).toBeNull();
    expect(walked(['dontKnow', p(H(8)), 'noSecondAssist'])).toMatchObject({
      tap: { person: null, assists: ['H-p8'] },
    });
  });

  it('a competition that records no assists asks for none (P3)', () => {
    const none = displayOf(PUSH_BACK, withCfg(MATCH, { ...KINDS, assists: false }));
    expect(walked([p(H(9))], none)).toMatchObject({ kind: 'tap', tap: { person: 'H-p9' } });
  });

  it('Own goal lists the other team, has no assist step, and is an own goal whatever the switches say', () => {
    expect(optionIds(['ownGoal'])).toEqual(['emptyNet', ...AWAY_ROWS, 'dontKnow']);
    const move = walked(['kind.pp', 'emptyNet', 'ownGoal', p(A(4))]);
    expect(move).toMatchObject({
      kind: 'tap',
      tap: { side: 'first', goalKind: 'og', person: 'A-p4', assists: [], emptyNet: true },
    });
    const half = { ...MATCH, sides: { ...MATCH.sides, away: { ...AWAY, lineup: [] } } };
    expect(walked(['ownGoal'], displayOf(PUSH_BACK, half))).toMatchObject({
      kind: 'tap',
      tap: { goalKind: 'og', person: null },
    });
  });

  it('with no team sheet Goal sends at once', () => {
    expect(walked([], BARE)).toEqual({
      kind: 'tap',
      tap: {
        kind: 'goal',
        side: 'first',
        goalKind: null,
        person: null,
        assists: [],
        emptyNet: false,
        stamp: STAMP,
      },
    });
  });
});

describe('Corner (ruling 289)', () => {
  it('records one awarded at once, with no outcome', () => {
    expect(walk('corner.second')).toEqual({
      kind: 'tap',
      tap: {
        kind: 'setPiece',
        side: 'second',
        piece: 'pc',
        outcome: null,
        person: null,
        stamp: STAMP,
      },
    });
  });

  it('does nothing in a match without them, or a sport with no such button', () => {
    const none = displayOf(PUSH_BACK, withCfg(MATCH, { setPieceKinds: ['stroke'] }));
    expect(walk('corner.first', [], none)).toEqual(STAY);
    expect(walk('corner.first', [], LIVE, { ...HOCKEY, corner: null })).toEqual(STAY);
  });
});

describe('Stroke and Shot, from More', () => {
  const NO_GOAL = { key: 'scoring.hockey.sheet.addsNoGoal' };

  it('a stroke asks its outcome, then who took it', () => {
    expect(stepAfter('piece.first')).toEqual({
      title: {
        key: 'scoring.hockey.sheet.of',
        vars: { what: { key: 'scoring.hockey.piece.stroke' }, team: 'Home HC' },
      },
      body: null,
      options: [
        {
          id: 'outcome.scored',
          label: { key: 'scoring.hockey.outcome.scored' },
          tone: 'standard',
          note: NO_GOAL,
        },
        { id: 'outcome.saved', label: { key: 'scoring.hockey.outcome.saved' }, tone: 'standard' },
        { id: 'outcome.missed', label: { key: 'scoring.hockey.outcome.missed' }, tone: 'standard' },
        { id: 'outcome.post', label: { key: 'scoring.hockey.outcome.post' }, tone: 'standard' },
      ],
    });
    const taker = stepAfter('piece.first', ['outcome.post']);
    expect(taker).toMatchObject({
      title: { key: 'scoring.hockey.sheet.whoTookIt', vars: { team: 'Home HC' } },
      body: { key: 'scoring.hockey.outcome.post' },
    });
    expect(taker.options.map(({ id }) => id)).toEqual([...HOME_ROWS, 'dontKnow']);
    const move = walk('piece.first', ['outcome.post', p(H(9))]);
    expect(move).toEqual({
      kind: 'tap',
      tap: {
        kind: 'setPiece',
        side: 'first',
        piece: 'stroke',
        outcome: 'post',
        person: 'H-p9',
        stamp: STAMP,
      },
    });
    expect(move.kind === 'tap' && made(move.tap, LIVE)).not.toBeNull();
  });

  it('a shot has Blocked and no post; Scored says it adds no goal (ruling 290)', () => {
    const { title, options } = stepAfter('shot.second');
    expect(title).toEqual({ key: 'scoring.hockey.sheet.shot', vars: { team: 'Away HC' } });
    expect(options.map(({ id, note }) => [id, note])).toEqual([
      ['outcome.scored', NO_GOAL],
      ['outcome.saved', undefined],
      ['outcome.missed', undefined],
      ['outcome.blocked', undefined],
    ]);
    expect(en['scoring.hockey.sheet.addsNoGoal']).toBe('This adds no goal. Tap Goal too.');
    expect(walk('shot.second', ['outcome.scored', 'dontKnow'])).toEqual({
      kind: 'tap',
      tap: { kind: 'shot', side: 'second', outcome: 'scored', person: null, stamp: STAMP },
    });
  });

  it('with no team sheet the outcome records', () => {
    expect(walk('shot.first', ['outcome.saved'], BARE)).toMatchObject({
      kind: 'tap',
      tap: { kind: 'shot', outcome: 'saved', person: null },
    });
    expect(walk('piece.first', ['outcome.saved'], BARE)).toMatchObject({
      kind: 'tap',
      tap: { kind: 'setPiece', piece: 'stroke', person: null },
    });
  });

  it('no stroke in a match without them; an outcome the engine adds shows its own word', () => {
    const none = displayOf(PUSH_BACK, withCfg(MATCH, { setPieceKinds: ['pc'] }));
    expect(walk('piece.first', [], none)).toEqual(STAY);
    const shape = { outcome: { options: ['saved', 'deflected'] } };
    const schema = { shape, safeParse: () => ({ success: true }) };
    const sport = {
      ...HOCKEY,
      module: { ...HOCKEY.module, eventSchemas: { 'hockey.shot': schema } },
    };
    expect(stepAfter('shot.first', [], LIVE, sport).options).toEqual([
      { id: 'outcome.saved', label: { key: 'scoring.hockey.outcome.saved' }, tone: 'standard' },
      { id: 'outcome.deflected', label: 'deflected', tone: 'standard' },
    ]);
  });
});

describe('the shoot-out’s attempts (design §6.5)', () => {
  const attempt = { kind: 'attempt', side: 'first', person: null, retake: false };

  it('asks who took it, and records what the button said', () => {
    expect(stepAfter('scored.first', [], SHOOTOUT).title).toEqual({
      key: 'scoring.hockey.sheet.whoTookIt',
      vars: { team: 'Home HC' },
    });
    expect(ids('scored.first', [], SHOOTOUT)).toEqual([...HOME_ROWS, 'dontKnow', 'retake']);
    expect(walk('scored.first', [p(H(9))], SHOOTOUT)).toEqual({
      kind: 'tap',
      tap: { ...attempt, person: 'H-p9', scored: true },
    });
    expect(walk('missed.first', ['dontKnow'], SHOOTOUT)).toEqual({
      kind: 'tap',
      tap: { ...attempt, scored: false },
    });
  });

  it('Retake is one, from either button: no goal, and the team goes again', () => {
    for (const button of ['scored.first', 'missed.first']) {
      const move = walk(button, ['retake'], SHOOTOUT);
      expect(move).toEqual({ kind: 'tap', tap: { ...attempt, scored: false, retake: true } });
      expect(move.kind === 'tap' && made(move.tap, SHOOTOUT)?.payload).toEqual({
        by: 'ent-home',
        scored: false,
        void: true,
      });
    }
  });

  it('with no team sheet Scored records, and Missed asks only whether it was a retake (ruling R14)', () => {
    const bare = displayOf(TO_SHOOTOUT, NO_SHEET);
    expect(walk('scored.first', [], bare)).toEqual({
      kind: 'tap',
      tap: { ...attempt, scored: true },
    });
    expect(stepAfter('missed.first', [], bare)).toEqual({
      title: {
        key: 'scoring.hockey.sheet.of',
        vars: { what: { key: 'scoring.hockey.outcome.missed' }, team: 'Home HC' },
      },
      body: null,
      options: [
        { id: 'missed', label: { key: 'scoring.hockey.outcome.missed' }, tone: 'standard' },
        { id: 'retake', label: { key: 'scoring.hockey.sheet.retake' }, tone: 'standard' },
      ],
    });
    expect(periodStepName(flowOf(walk('missed.first', [], bare)))).toBe('attempt.missed');
    const payloadOf = (choice: string) => {
      const move = walk('missed.first', [choice], bare);
      return move.kind === 'tap' ? made(move.tap, bare)?.payload : move.kind;
    };
    expect(payloadOf('missed')).toEqual({ by: 'ent-home', scored: false });
    expect(payloadOf('retake')).toEqual({ by: 'ent-home', scored: false, void: true });
    expect(walk('missed.first', ['dontKnow'], bare)).toEqual(STAY);
  });
});

describe('every button and choice', () => {
  it('Correct and Match details are the pad’s own', () => {
    expect(walk('correct')).toEqual({ kind: 'other', id: 'correct' });
    expect(walk('details')).toEqual({ kind: 'other', id: 'details' });
  });

  it('an id no button has does nothing', () => {
    for (const id of [
      '',
      'goal',
      'goal.third',
      'card.first',
      'goal.first.0',
      'period',
      'end.first',
    ]) {
      expect(walk(id)).toEqual(STAY);
    }
  });

  it('a choice the step does not offer does nothing: the other team’s player, another step’s', () => {
    expect(walk('goal.first', ['kind.pp'])).toEqual(STAY);
    expect(walk('goal.first', ['kind.fg', p(A(9))])).toEqual(STAY);
    expect(walk('goal.first', ['kind.fg', 'noAssist'])).toEqual(STAY);
    expect(walk('piece.first', ['outcome.blocked'])).toEqual(STAY);
    expect(walk('shot.first', [p(H(9))])).toEqual(STAY);
  });

  it('a player who left the team sheet while the sheet was open is not recorded', () => {
    const flow = flowOf(walk('goal.first', ['kind.fg']));
    const sides = { ...MATCH.sides, home: { ...HOME, lineup: HOME.lineup.slice(0, 11) } };
    const shorter = displayOf(PUSH_BACK, { ...MATCH, sides });
    expect(periodChoose(HOCKEY, flow, p(H(14)), shorter)).toEqual(STAY);
  });

  it('each step has a name of its own, the two assists too; a switch stays on its step', () => {
    const name = (choices: readonly string[]) =>
      periodStepName(flowOf(walk('goal.first', choices, ASSISTED, PLAYER_FIRST)));
    expect(name([])).toBe('goal.scorer');
    expect(name(['kind.pp', 'emptyNet'])).toBe('goal.scorer');
    expect(name([p(H(9))])).toBe('goal.firstAssist');
    expect(name([p(H(9)), p(H(8))])).toBe('goal.secondAssist');
    expect(name(['ownGoal'])).toBe('goal.ownGoal');
    expect(periodStepName(flowOf(walk('goal.first')))).toBe('goal.kind');
    expect(periodStepName(flowOf(walk('shot.first')))).toBe('shot.outcome');
    expect(periodStepName(flowOf(walk('shot.first', ['outcome.saved'])))).toBe('shot.taker');
    expect(periodStepName(flowOf(walk('missed.first', [], SHOOTOUT)))).toBe('attempt.taker');
  });
});
