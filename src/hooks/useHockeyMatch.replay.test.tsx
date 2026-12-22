import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hockeySport } from '@/domain/scoring/hockeySport';
import {
  P,
  T0,
  away,
  column,
  flush,
  home,
  more,
  moreRows,
  opened,
  pad,
  pick,
  press,
  sent,
  wait,
  type Match,
} from '@/hooks/useHockeyMatch.testkit';
import { AWAY_ENTRANT, HOME_ENTRANT, hockeySeed } from '@/services/fakeHockeyPad';
import type { FakeSeedEvent } from '@/services/fakeScoringPort';
import type { FakePorts } from '../../test/fakePorts';
import { HOCKEY_SO } from '../../test/hockeyLedger';

// Whole field hockey matches through the phone's scoring path (S2-8 plan Task 7, design §8.2): the real hook, runner, hub,
// queue store, sync, stamps and fold, tapped through the sheets a scorer sees, every append judged by the fake server's
// engine. The ledgers are written out by hand from the design (§5, §6.3); none is computed by the code under test.

const REPLAY_TIMEOUT = 120_000;

const at = (period: string, elapsed: number) => ({ at: { period, elapsed } });
const HOME = { by: HOME_ENTRANT };
const AWAY = { by: AWAY_ENTRANT };
const e = (type: string, payload: Readonly<Record<string, unknown>>): FakeSeedEvent => ({
  type: type.startsWith('core.') ? type : `hockey.${type}`,
  payload,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(T0));
});

afterEach(() => {
  vi.useRealTimers();
});

/** One scorer at the ground. */
class Scorer {
  constructor(
    readonly fakes: FakePorts,
    readonly view: Match,
  ) {}

  get pad() {
    return pad(this.view);
  }

  get score() {
    return this.pad.view.halves.map((half) => half.value).join('–');
  }

  async start(): Promise<void> {
    press(this.view, (actions) => actions.start());
    await flush();
    await wait(2_100);
  }

  /** The clock bar's one button. */
  async clock(): Promise<void> {
    press(this.view, (actions) => actions.clock());
    await flush();
    await wait(300);
  }

  /** The match runs on until the clock reads `elapsed`. */
  async to(elapsed: number): Promise<void> {
    const left = elapsed - this.pad.readingNow();
    if (left < 0) throw new Error(`the replay went back in time (${left} s)`);
    await wait(left * 1000);
    expect(this.pad.readingNow()).toBe(elapsed);
  }

  /** A column's button, then a choice on each step. */
  async tap(button: string, ...choices: readonly string[]): Promise<void> {
    await column(this.view, button);
    await this.through(choices);
  }

  async fromMore(...choices: readonly string[]): Promise<void> {
    await more(this.view);
    await this.through(choices);
  }

  private async through(choices: readonly string[]): Promise<void> {
    for (const id of choices) {
      const { sheet } = this.pad;
      const offered =
        sheet?.kind === 'step'
          ? sheet.sheet.options
          : sheet?.kind === 'more'
            ? moreRows(this.view)
            : [];
      expect(offered.map((option) => option.id)).toContain(id);
      await pick(this.view, id);
    }
    await flush();
    expect(this.pad.sheet).toBeNull();
    await wait(300);
  }

  async endPeriod(): Promise<void> {
    press(this.view, (actions) => actions.tool('period'));
    await flush();
    // Armed again 2 s after the period moved.
    await wait(2_100);
  }

  /** The time left on a team's marks, as its column draws them now. */
  left(side: 'first' | 'second') {
    return this.pad.now.marks(side).shown.map(({ mark, left }) => [mark.label, left]);
  }
}

async function scorer(seed: ReturnType<typeof hockeySeed>): Promise<Scorer> {
  const { fakes, view } = await opened({ seed });
  return new Scorer(fakes, view);
}

describe('a knockout tie on the clock', () => {
  const SEED = hockeySeed({ cfg: HOCKEY_SO });

  const LEDGER: readonly FakeSeedEvent[] = [
    e('core.start', {}),
    e('clock', { running: true, ...at('Q1', 0) }),
    e('goal', { ...HOME, kind: 'fg', person: home(10), ...at('Q1', 125) }),
    e('set_piece', { ...AWAY, kind: 'pc', ...at('Q1', 200) }),
    e('goal', { ...AWAY, kind: 'pc', person: away(9), ...at('Q1', 215) }),
    e('goal', { ...HOME, kind: 'stroke', person: home(8), ...at('Q1', 400) }),
    e('set_piece', {
      ...AWAY,
      kind: 'stroke',
      outcome: 'saved',
      person: away(9),
      ...at('Q1', 500),
    }),
    // An own goal is by the team that struck it; the home column's score goes up.
    e('goal', { ...AWAY, kind: 'og', person: away(5), ...at('Q1', 600) }),
    e('suspension.start', {
      ...AWAY,
      class: 'yellow',
      person: away(4),
      reason: 'dissent',
      ...at('Q1', 840),
    }),
    e('period.advance', { to: 'Q2', ...at('Q1', 900) }),
    e('suspension.start', { ...HOME, class: 'green', person: home(6), ...at('Q2', 0) }),
    e('clock', { running: true, ...at('Q2', 0) }),
    e('suspension.end', { ...AWAY, class: 'yellow', person: away(4), ...at('Q2', 129) }),
    e('goal', { ...AWAY, kind: 'fg', emptyNet: true, ...at('Q2', 300) }),
    e('period.advance', { to: 'Q3', ...at('Q2', 900) }),
    e('clock', { running: true, ...at('Q3', 0) }),
    e('goal', { ...AWAY, kind: 'fg', person: away(11), ...at('Q3', 450) }),
    // The clock does not stop at the length: the whistle was 3 s late.
    e('period.advance', { to: 'Q4', ...at('Q3', 903) }),
    e('clock', { running: true, ...at('Q4', 0) }),
    e('clock', { running: false, ...at('Q4', 450) }),
    e('clock', { running: true, ...at('Q4', 450) }),
    e('period.advance', { to: 'FT', ...at('Q4', 900) }),
    e('shootout.attempt', { ...HOME, person: home(10), scored: true }),
    e('shootout.attempt', { ...AWAY, person: away(9), scored: false }),
    e('shootout.attempt', { ...HOME, person: home(9), scored: false }),
    // A retake names nobody (design §6.5).
    e('shootout.attempt', { ...AWAY, scored: false, void: true }),
    e('shootout.attempt', { ...AWAY, person: away(10), scored: true }),
    e('shootout.attempt', { ...HOME, person: home(8), scored: true }),
    e('shootout.attempt', { ...AWAY, person: away(11), scored: false }),
    e('shootout.attempt', { ...HOME, person: home(7), scored: true }),
    e('shootout.attempt', { ...AWAY, scored: false }),
  ];

  it(
    'records the ledger event for event, its cards counting down across the quarters',
    async () => {
      const s = await scorer(SEED);
      const scores: string[] = [];
      const goal = async (...tap: readonly [string, ...string[]]) => {
        await s.tap(...tap);
        scores.push(s.score);
      };
      await s.start();
      await s.clock();
      await s.to(125);
      await goal('goal.first', 'kind.fg', P(home(10)));
      await s.to(200);
      await s.tap('corner.second');
      await s.to(215);
      await goal('goal.second', 'kind.pc', P(away(9)));
      await s.to(400);
      await goal('goal.first', 'kind.stroke', P(home(8)));
      await s.to(499);
      // More opens for 0.6 s before the stroke is picked: it is stamped then.
      await s.fromMore('piece.second', 'outcome.saved', P(away(9)));
      await s.to(600);
      await goal('goal.first', 'kind.og', P(away(5)));
      await s.to(840);
      await s.tap('suspension.second', 'class.yellow', P(away(4)), 'reason.dissent');
      await s.to(870);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[['#4', null]], '11 v 10']);
      await s.to(900);
      await s.endPeriod();
      await wait(60_000);
      await s.tap('suspension.first', 'class.green', P(home(6)), 'noReason');
      // No time passes in the break: both show their class alone, however long it lasts.
      await wait(600_000);
      expect([s.left('first'), s.left('second')]).toEqual([[['#6', null]], [['#4', null]]]);
      await s.clock();
      await s.to(60);
      // 60 s of the yellow's five minutes were served in Q1.
      expect([s.left('first'), s.left('second')]).toEqual([[['#6', 60]], [['#4', 180]]]);
      // Both a player short: the engine's own line, said rather than hidden.
      expect(s.pad.now.strength()).toBe('10 v 10');
      await s.to(125);
      expect([s.left('first'), s.left('second')]).toEqual([[], [['#4', 115]]]);
      expect(s.pad.now.strength()).toBe('11 v 10');
      await s.to(129);
      await s.fromMore(`end.second.yellow.${away(4)}`);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[], null]);
      await s.to(300);
      await goal('goal.second', 'kind.fg', 'emptyNet', 'dontKnow');
      await s.to(900);
      await s.endPeriod();
      await s.clock();
      await s.to(450);
      await goal('goal.second', 'kind.fg', P(away(11)));
      await s.to(903);
      await s.endPeriod();
      await s.clock();
      await s.to(450);
      await s.clock();
      await wait(90_000);
      await s.clock();
      await s.to(900);
      await s.endPeriod();
      expect(scores).toEqual(['1–0', '1–1', '2–1', '3–1', '3–2', '3–3']);
      expect(s.pad.display.phase).toBe('shootout');
      const attempts: readonly (readonly [string, ...string[]])[] = [
        ['scored.first', P(home(10))],
        ['missed.second', P(away(9))],
        ['missed.first', P(home(9))],
        // A foul by the defender: it is taken again.
        ['missed.second', 'retake'],
        ['scored.second', P(away(10))],
        ['scored.first', P(home(8))],
        ['missed.second', P(away(11))],
        ['scored.first', P(home(7))],
        ['missed.second', 'dontKnow'],
      ];
      for (const attempt of attempts) await s.tap(...attempt);
      expect(s.pad.board.kicks).toEqual([
        [true, false, true, true],
        [false, true, false, false],
      ]);
      expect(s.pad.view.card).toMatchObject({ kind: 'resultRecorded' });
      expect(hockeySport.resultLine(s.pad.display)).toBe('3–3 (3–1)');
      expect(await sent(s.fakes, SEED)).toEqual(LEDGER);
    },
    REPLAY_TIMEOUT,
  );
});

describe('a match whose scorer never starts the clock', () => {
  const SEED = hockeySeed({ cfg: HOCKEY_SO });

  const LEDGER: readonly FakeSeedEvent[] = [
    e('core.start', {}),
    e('goal', { ...HOME, kind: 'fg', person: home(10) }),
    // A goal stands in the period, so nobody knows when: no time, and it stays until ended.
    e('suspension.start', { ...AWAY, class: 'yellow', person: away(4) }),
    e('set_piece', { ...HOME, kind: 'pc' }),
    e('period.advance', { to: 'Q2', ...at('Q1', 0) }),
    e('suspension.start', { ...HOME, class: 'green', person: home(6), ...at('Q2', 0) }),
    e('goal', { ...AWAY, kind: 'stroke', person: away(9) }),
    e('period.advance', { to: 'Q3', ...at('Q2', 0) }),
    e('period.advance', { to: 'Q4', ...at('Q3', 0) }),
    e('period.advance', { to: 'FT', ...at('Q4', 0) }),
    e('shootout.attempt', { ...AWAY, person: away(9), scored: true }),
    e('shootout.attempt', { ...HOME, person: home(10), scored: false }),
    e('shootout.attempt', { ...AWAY, person: away(10), scored: true }),
    e('shootout.attempt', { ...HOME, person: home(9), scored: false }),
    e('shootout.attempt', { ...AWAY, person: away(11), scored: true }),
    e('shootout.attempt', { ...HOME, person: home(8), scored: false }),
  ];

  it(
    'lands every tap, with no countdown and no time but the period ends’ 0 and the break card’s 0',
    async () => {
      const s = await scorer(SEED);
      await s.start();
      await wait(120_000);
      await s.tap('goal.first', 'kind.fg', P(home(10)));
      await wait(120_000);
      await s.tap('suspension.second', 'class.yellow', P(away(4)), 'noReason');
      await s.tap('corner.first');
      await wait(400_000);
      expect([s.left('second'), s.pad.now.strength()]).toEqual([[['#4', null]], '11 v 10']);
      expect(s.pad.now.clockBar().time).toBe('0:00');
      await s.endPeriod();
      await s.tap('suspension.first', 'class.green', P(home(6)), 'noReason');
      await wait(400_000);
      expect(s.left('first')).toEqual([['#6', null]]);
      await s.tap('goal.second', 'kind.stroke', P(away(9)));
      for (let quarter = 2; quarter <= 4; quarter += 1) {
        await wait(900_000);
        await s.endPeriod();
      }
      for (const n of [9, 10, 11]) {
        await s.tap('scored.second', P(away(n)));
        await s.tap('missed.first', P(home(19 - n)));
      }
      expect(s.pad.view.card).toMatchObject({ kind: 'resultRecorded' });
      expect(hockeySport.resultLine(s.pad.display)).toBe('1–1 (0–3)');
      expect(await sent(s.fakes, SEED)).toEqual(LEDGER);
    },
    REPLAY_TIMEOUT,
  );
});

describe('a match with no team sheet', () => {
  const SEED = hockeySeed({ cfg: HOCKEY_SO, sheet: 'none' });

  const LEDGER: readonly FakeSeedEvent[] = [
    e('core.start', {}),
    e('clock', { running: true, ...at('Q1', 0) }),
    e('goal', { ...HOME, kind: 'pc', ...at('Q1', 60) }),
    e('goal', { ...HOME, kind: 'og', ...at('Q1', 90) }),
    e('suspension.start', {
      ...AWAY,
      class: 'yellow',
      reason: 'dissent',
      minutes: 6,
      ...at('Q1', 120),
    }),
    e('shot', { ...AWAY, outcome: 'missed', ...at('Q1', 200) }),
    e('suspension.end', { ...AWAY, class: 'yellow', ...at('Q1', 300) }),
    e('period.advance', { to: 'Q2', ...at('Q1', 900) }),
    e('period.advance', { to: 'Q3', ...at('Q2', 0) }),
    e('period.advance', { to: 'Q4', ...at('Q3', 0) }),
    e('period.advance', { to: 'FT', ...at('Q4', 0) }),
    e('shootout.attempt', { ...HOME, scored: true }),
    e('shootout.attempt', { ...AWAY, scored: false, void: true }),
    e('shootout.attempt', { ...AWAY, scored: false }),
  ];

  it(
    'asks for no player, and names nobody',
    async () => {
      const s = await scorer(SEED);
      await s.start();
      await s.clock();
      await s.to(60);
      await s.tap('goal.first', 'kind.pc');
      await s.to(90);
      await s.tap('goal.second', 'kind.og');
      expect(s.score).toBe('1–1');
      await s.to(120);
      await s.tap('suspension.second', 'class.yellow', 'minuteMore', 'reason.dissent');
      await s.to(199);
      await s.fromMore('shot.second', 'outcome.missed');
      await s.to(299);
      await s.fromMore('end.second.yellow.');
      await s.to(900);
      for (let quarter = 1; quarter <= 4; quarter += 1) await s.endPeriod();
      await s.tap('scored.first');
      await s.tap('missed.second', 'retake');
      await s.tap('missed.second', 'missed');
      expect(await sent(s.fakes, SEED)).toEqual(LEDGER);
    },
    REPLAY_TIMEOUT,
  );
});
