import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { iceHockeySport } from '@/domain/scoring/iceHockeySport';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import { useIceHockeyMatch } from '@/hooks/useIceHockeyMatch';
import {
  P,
  Scorer,
  T0,
  flush,
  openCorrect,
  openedMatch,
  press,
  sentPast,
  wait,
} from '@/hooks/usePeriodMatch.testkit';
import { iceHockeySeed } from '@/services/fakeIceHockeyPad';
import { AWAY_ENTRANT, HOME_ENTRANT } from '@/services/fakePeriodPad';
import type { FakeMatchSeed, FakeSeedEvent } from '@/services/fakeScoringPort';

// Whole ice hockey matches through the phone's scoring path (S2-8 plan Task 9, design §8.2): the real hook, runner, hub,
// queue store, sync, stamps and fold, tapped through the sheets a scorer sees, every append judged by the fake server's
// engine. The ledgers are written out by hand from the design (§5, §6.3); none is computed by the code under test.

const REPLAY_TIMEOUT = 120_000;

const at = (period: string, elapsed: number) => ({ at: { period, elapsed } });
const HOME = { by: HOME_ENTRANT };
const AWAY = { by: AWAY_ENTRANT };
const home = (n: number) => `${HOME_ENTRANT}-p${n}`;
const away = (n: number) => `${AWAY_ENTRANT}-p${n}`;
const e = (type: string, payload: Readonly<Record<string, unknown>>): FakeSeedEvent => ({
  type: type.startsWith('core.') ? type : `icehockey.${type}`,
  payload,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
});

async function scorer(seed: FakeMatchSeed): Promise<Scorer> {
  const { fakes, view } = await openedMatch({ seed, useMatch: useIceHockeyMatch });
  return new Scorer(fakes, view);
}

const face = (s: Scorer) => s.pad.now.clockBar().time;
const lastTap = (s: Scorer) => translatePad(createTranslator('en'), s.pad.view.lastTap!.text!);

describe('a match won in the shoot-out', () => {
  const SEED = iceHockeySeed();

  const LEDGER: readonly FakeSeedEvent[] = [
    e('core.start', {}),
    e('clock', { running: true, ...at('P1', 0) }),
    // No kind chosen: none is sent.
    e('goal', { ...HOME, person: home(9), assists: [home(7), home(4)], ...at('P1', 125) }),
    e('suspension.start', {
      ...AWAY,
      class: 'minor',
      person: away(5),
      reason: 'tripping',
      ...at('P1', 300),
    }),
    e('goal', { ...HOME, kind: 'pp', person: home(10), assists: [home(9)], ...at('P1', 340) }),
    e('suspension.start', {
      ...HOME,
      class: 'double_minor',
      person: home(6),
      reason: 'high_sticking',
      ...at('P1', 600),
    }),
    e('goal', { ...AWAY, kind: 'pp', person: away(12), ...at('P1', 700) }),
    // Against the team: who serves it, and nobody penalised.
    e('suspension.start', {
      ...AWAY,
      class: 'bench_minor',
      servedBy: away(8),
      reason: 'too_many_men',
      ...at('P1', 900),
    }),
    e('suspension.start', {
      ...HOME,
      class: 'misconduct',
      person: home(11),
      reason: 'unsportsmanlike_conduct',
      ...at('P1', 1100),
    }),
    e('period.advance', { to: 'P2', ...at('P1', 1200) }),
    e('clock', { running: true, ...at('P2', 0) }),
    e('clock', { running: false, ...at('P2', 600) }),
    e('clock', { running: true, ...at('P2', 600) }),
    e('period.advance', { to: 'P3', ...at('P2', 1200) }),
    e('clock', { running: true, ...at('P3', 0) }),
    e('goal', { ...AWAY, person: away(9), assists: [away(10)], ...at('P3', 500) }),
    e('suspension.start', { ...AWAY, class: 'minor', person: away(4), ...at('P3', 1150) }),
    e('period.advance', { to: 'FT', ...at('P3', 1200) }),
    e('clock', { running: true, ...at('OT', 0) }),
    e('suspension.start', {
      ...HOME,
      class: 'minor',
      person: home(3),
      reason: 'interference',
      ...at('OT', 100),
    }),
    e('period.advance', { to: 'FT', ...at('OT', 300) }),
    e('shootout.attempt', { ...HOME, person: home(9), scored: true }),
    e('shootout.attempt', { ...AWAY, person: away(9), scored: false }),
    e('shootout.attempt', { ...HOME, person: home(10), scored: false }),
    e('shootout.attempt', { ...AWAY, person: away(10), scored: true }),
    e('shootout.attempt', { ...HOME, person: home(11), scored: true }),
    e('shootout.attempt', { ...AWAY, person: away(11), scored: false }),
    e('shootout.attempt', { ...HOME, person: home(12), scored: true }),
    e('shootout.attempt', { ...AWAY, person: away(12), scored: false }),
  ];

  it(
    'records the ledger event for event, its penalties counting down into overtime',
    async () => {
      const s = await scorer(SEED);
      const scores: string[] = [];
      const goal = async (...tap: readonly [string, ...string[]]) => {
        await s.tap(...tap);
        scores.push(s.score);
      };
      expect(face(s)).toBe('20:00');
      await s.start();
      await s.clock();
      await s.to(125);
      await goal('goal.first', P(home(9)), P(home(7)), P(home(4)));
      // 2:05 played: the face, and so the line, says what is left.
      expect(lastTap(s)).toBe('Goal · Riverside IHC · #9 R. Ito (#7, #4) 17:55');
      await s.to(300);
      await s.tap('suspension.second', 'class.minor', P(away(5)), 'reason.tripping');
      await s.to(330);
      expect([face(s), s.left('second'), s.pad.now.strength()]).toEqual([
        '14:30',
        [['#5', 90]],
        '5 v 4',
      ]);
      await s.to(340);
      await goal('goal.first', 'kind.pp', P(home(10)), P(home(9)), 'noSecondAssist');
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[], null]);
      await s.to(600);
      await s.tap('suspension.first', 'class.double_minor', P(home(6)), 'reason.high_sticking');
      await s.to(700);
      await goal('goal.second', 'kind.pp', P(away(12)), 'noAssist');
      await s.to(720);
      // The goal at 11:40 ended the first minor, and the second started there: 1:40 left at 12:00 (ruling 335).
      expect([s.left('first'), s.pad.now.strength()]).toEqual([[['#6', 100]], '4 v 5']);
      await s.to(840);
      expect([s.left('first'), s.pad.now.strength()]).toEqual([[], null]);
      await s.to(900);
      await s.tap('suspension.second', 'class.bench_minor', P(away(8)), 'reason.too_many_men');
      await s.to(960);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[['', 60]], '5 v 4']);
      await s.to(1100);
      await s.tap(
        'suspension.first',
        'class.misconduct',
        P(home(11)),
        'reason.unsportsmanlike_conduct',
      );
      await s.to(1110);
      // Its time runs out in the next period, so there is no time to show yet; the team is not short.
      expect([s.left('first'), s.pad.now.strength()]).toEqual([[['#11', null]], null]);
      await s.to(1200);
      await s.endPeriod();
      await wait(900_000);
      await s.clock();
      await s.to(100);
      expect(s.left('first')).toEqual([['#11', 400]]);
      await s.to(600);
      expect(s.left('first')).toEqual([]);
      await s.clock();
      await wait(45_000);
      await s.clock();
      await s.to(1200);
      await s.endPeriod();
      await s.clock();
      await s.to(500);
      await goal('goal.second', P(away(9)), P(away(10)), 'noSecondAssist');
      await s.to(1150);
      await s.tap('suspension.second', 'class.minor', P(away(4)), 'noReason');
      await s.to(1200);
      await s.endPeriod();
      expect(scores).toEqual(['1–0', '2–0', '2–1', '2–2']);
      expect([face(s), s.pad.now.strength()]).toEqual(['5:00', '4 v 3']);
      await s.clock();
      await s.to(30);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[['#4', 40]], '4 v 3']);
      await s.to(70);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[], null]);
      await s.to(100);
      await s.tap('suspension.first', 'class.minor', P(home(3)), 'reason.interference');
      await s.to(130);
      expect(s.pad.now.strength()).toBe('3 v 4');
      await s.to(300);
      await s.endPeriod();
      expect(s.pad.display.phase).toBe('shootout');
      const attempts: readonly (readonly [string, ...string[]])[] = [
        ['scored.first', P(home(9))],
        ['missed.second', P(away(9))],
        ['missed.first', P(home(10))],
        ['scored.second', P(away(10))],
        ['scored.first', P(home(11))],
        ['missed.second', P(away(11))],
        ['scored.first', P(home(12))],
        ['missed.second', P(away(12))],
      ];
      for (const attempt of attempts) await s.tap(...attempt);
      expect(s.pad.view.card).toMatchObject({ kind: 'resultRecorded' });
      // Won 3–1 on shots: one goal, not three, on the winner's score.
      expect(iceHockeySport.resultLine(s.pad.display)).toBe('3–2 (3–1)');
      expect(await sentPast(s.fakes, SEED)).toEqual(LEDGER);
    },
    REPLAY_TIMEOUT,
  );
});

describe('a match with no team sheet, won in sudden death', () => {
  const SEED = iceHockeySeed({ sheet: 'none' });

  const LEDGER: readonly FakeSeedEvent[] = [
    e('core.start', {}),
    e('clock', { running: true, ...at('P1', 0) }),
    e('set_piece', { ...AWAY, kind: 'ps', outcome: 'saved', ...at('P1', 300) }),
    e('suspension.start', {
      ...HOME,
      class: 'bench_minor',
      reason: 'too_many_men',
      ...at('P1', 400),
    }),
    e('clock', { running: false, ...at('P1', 500) }),
    // A minute off the face is a minute more played.
    e('clock', { running: false, ...at('P1', 560) }),
    e('clock', { running: true, ...at('P1', 560) }),
    e('period.advance', { to: 'P2', ...at('P1', 1200) }),
    e('period.advance', { to: 'P3', ...at('P2', 0) }),
    e('period.advance', { to: 'FT', ...at('P3', 0) }),
    e('clock', { running: true, ...at('OT', 0) }),
    e('suspension.start', { ...HOME, class: 'minor', ...at('OT', 100) }),
    e('goal', { ...AWAY, ...at('OT', 130) }),
  ];

  it(
    'asks for no player, corrects the clock as its face reads, and the first goal of overtime ends it',
    async () => {
      const s = await scorer(SEED);
      await s.start();
      await s.clock();
      await s.to(300);
      await s.fromMore('piece.second', 'outcome.saved');
      await s.to(400);
      await s.tap('suspension.first', 'class.bench_minor', 'reason.too_many_men');
      await s.to(500);
      await s.clock();
      expect(face(s)).toBe('11:40');
      await openCorrect(s.view);
      press(s.view, (actions) => actions.step(-60));
      press(s.view, (actions) => actions.set());
      await flush();
      await wait(300);
      expect(face(s)).toBe('10:40');
      await s.clock();
      await s.to(1200);
      await s.endPeriod();
      await s.endPeriod();
      await s.endPeriod();
      await s.clock();
      await s.to(100);
      await s.tap('suspension.first', 'class.minor', 'noReason');
      await s.to(130);
      expect(s.pad.now.strength()).toBe('3 v 4');
      await s.tap('goal.second');
      expect(s.pad.view.card).toMatchObject({ kind: 'resultRecorded' });
      expect(iceHockeySport.resultLine(s.pad.display)).toBe('0–1');
      expect(await sentPast(s.fakes, SEED)).toEqual(LEDGER);
    },
    REPLAY_TIMEOUT,
  );
});
