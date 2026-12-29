import { describe, expect, it, vi } from 'vitest';
import {
  END_TOOL,
  MORE_TOOL,
  SCORE_KEYS,
  genericBoard,
  genericDetails,
  genericPad,
} from '@/domain/scoring/genericPad';
import { genericSport } from '@/domain/scoring/genericSport';
import type { GenericDisplay, GenericPadKey } from '@/domain/scoring/genericTypes';
import { withCard, type PadStateCard, type PadText } from '@/domain/scoring/padView';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';
import {
  SCORE_CFG,
  SCORE_NO_DRAWS_CFG,
  WIN_LOSS_CFG,
  WIN_LOSS_NO_DRAWS_CFG,
} from '@/services/fakeGenericPad';
import {
  AWAY,
  TEAMS,
  abandon,
  draw,
  final,
  forfeit,
  points,
  settle,
  start,
  timeCalled,
  voiding,
  withCfg,
  won,
  type Spec,
} from '../../../test/genericLedger';
import { displayOf } from '../../../test/genericPadFixtures';

// Generic on the pad (S2-10 plan Task 7; design §6). Every display is the real engine's fold of a ledger it took; every
// expected word is written out here from the plan and read through the English dictionary.

const english = createTranslator('en');
const say = (text: PadText<GenericPadKey> | null | undefined) =>
  text ? translatePad(english, text) : null;

const NO_DRAWS = withCfg(TEAMS, SCORE_NO_DRAWS_CFG);
const WIN_LOSS = withCfg(TEAMS, WIN_LOSS_CFG);
const WIN_LOSS_NO_DRAWS = withCfg(TEAMS, WIN_LOSS_NO_DRAWS_CFG);
const KNOCKOUT = { ...TEAMS, needsWinner: true } as const;
const WIN_LOSS_KNOCKOUT = { ...WIN_LOSS, needsWinner: true } as const;
const TIMED = withCfg(TEAMS, { ...SCORE_CFG, timed: true });
const SHARED = withCfg(TEAMS, { ...SCORE_CFG, abandonPolicy: 'share' });

/** Started, with each side at this score. */
const tally = (home: number, away: number): readonly Spec[] => [
  start(),
  ...(home === 0 ? [] : [points('H', home)]),
  ...(away === 0 ? [] : [points('A', away)]),
];
/** The organiser's word on a match left level. */
const byLot: Spec = { type: 'core.settle', payload: { winner: AWAY, method: 'lot' } };

const live = displayOf(tally(24, 21));
const decided = displayOf([...tally(31, 27), settle()]);
const ended = displayOf([...tally(9, 6), forfeit('A', 'retired')]);
const timed = displayOf([...tally(31, 27), timeCalled()], TIMED);
const OVER: readonly [string, GenericDisplay][] = [
  ['decided', decided],
  ['ended by the organiser', ended],
  ['over on a Time', timed],
];
const VIEW_ONLY: PadStateCard = { kind: 'viewOnly' };

describe('the bar', () => {
  const barOf = (display: GenericDisplay) => {
    const { bar } = genericBoard(display, null);
    return bar && [say(bar.title), say(bar.line)];
  };

  it('is the pad’s question over the match’s rules', () => {
    expect(barOf(live)).toEqual(['In play', 'Running score · Draws allowed']);
    expect(barOf(displayOf([start()], NO_DRAWS))).toEqual(['In play', 'Running score · No draws']);
    expect(barOf(displayOf([start()], WIN_LOSS))).toEqual([
      'Who won?',
      'Result only · Draws allowed',
    ]);
    expect(barOf(displayOf([start()], WIN_LOSS_NO_DRAWS))).toEqual([
      'Who won?',
      'Result only · No draws',
    ]);
  });

  it('says no draws in a knockout, whatever the config allows, and so do the rules', () => {
    expect(barOf(displayOf([start()], KNOCKOUT))).toEqual(['In play', 'Running score · No draws']);
    expect(barOf(displayOf([start()], WIN_LOSS_KNOCKOUT))).toEqual([
      'Who won?',
      'Result only · No draws',
    ]);
    const { rules } = genericDetails(displayOf([start()], KNOCKOUT));
    expect(rules.map((row) => say(row.value))).toEqual(['By score', 'Not allowed']);
  });

  it.each(OVER)('is gone once the match is %s', (_name, display) => {
    expect(barOf(display)).toBeNull();
  });
});

const columnsOf = (display: GenericDisplay, card: PadStateCard | null = null) => {
  const board = genericBoard(display, card);
  if (board.mode !== 'score') throw new Error('not the score pad');
  return board.columns;
};

describe('the columns', () => {
  it('have the name, the score, and +1 on the square with +2, +3, +5 under it', () => {
    expect(SCORE_KEYS).toEqual([2, 3, 5]);
    const drawn = columnsOf(live).map((one) => [
      one.side,
      one.label,
      one.bar,
      one.score,
      say(one.square.word),
      one.keys.map((key) => say(key.word)),
    ]);
    expect(drawn).toEqual([
      ['first', 'Northgate Raiders', 'lit', '24', '+1', ['+2', '+3', '+5']],
      ['second', 'Riverside Bulls', 'dim', '21', '+1', ['+2', '+3', '+5']],
    ]);
    expect(columnsOf(live)[0].square.points).toBe(1);
    expect(columnsOf(live)[1].keys.map((key) => key.points)).toEqual([2, 3, 5]);
  });

  it('are said with what each key adds, to whom, and their score', () => {
    const said = columnsOf(live).map((one) =>
      [one.square, ...one.keys].map((key) => say(key.said)),
    );
    expect(said).toEqual([
      [
        'Add 1, Northgate Raiders, 24',
        'Add 2, Northgate Raiders, 24',
        'Add 3, Northgate Raiders, 24',
        'Add 5, Northgate Raiders, 24',
      ],
      [
        'Add 1, Riverside Bulls, 21',
        'Add 2, Riverside Bulls, 21',
        'Add 3, Riverside Bulls, 21',
        'Add 5, Riverside Bulls, 21',
      ],
    ]);
  });

  it('take a tap in play and never under a card', () => {
    const enabled = (display: GenericDisplay, card: PadStateCard | null = null) =>
      columnsOf(display, card).map((one) => one.enabled);
    expect(enabled(live)).toEqual([true, true]);
    expect(enabled(live, VIEW_ONLY)).toEqual([false, false]);
    expect(enabled(live, { kind: 'updateNeeded', unsent: 1 })).toEqual([false, false]);
    expect(enabled(displayOf([]))).toEqual([false, false]);
    for (const [, display] of OVER) expect(enabled(display)).toEqual([false, false]);
  });
});

describe('the tools', () => {
  const toolsOf = (display: GenericDisplay) =>
    genericPad(display).tools.map((tool) => [tool.id, say(tool.label), tool.kind, tool.enabled]);
  const endOf = (display: GenericDisplay) => {
    const end = genericPad(display).tools.find((tool) => tool.id === END_TOOL);
    if (end === undefined) throw new Error('no End match');
    return [end.enabled, say(end.note)];
  };

  it('are End match, then More', () => {
    expect([END_TOOL, MORE_TOOL]).toEqual(['end', 'more']);
    expect(toolsOf(live)).toEqual([
      ['end', 'End match', 'standard', true],
      ['more', 'More', 'standard', true],
    ]);
    // The row draws one note, and it is End match's.
    expect(genericPad(live).tools.map((tool) => tool.note !== undefined)).toEqual([true, false]);
  });

  it.each([
    ['before a point', TEAMS, [start()]],
    ['before a point, no draws', NO_DRAWS, [start()]],
    ['at 0–0 after one is taken off', TEAMS, [start(), points('H', 1), points('H', -1)]],
    ['at 0–0 after one is undone', TEAMS, [start(), points('H', 1), voiding(2)]],
  ])('hold End match off %s (ruling 327)', (_name, bootstrap, specs) => {
    expect(endOf(displayOf(specs, bootstrap))).toEqual([false, 'Score a point first']);
  });

  it('hold End match off while level where no draw is allowed, and only there (ruling 329)', () => {
    expect(endOf(displayOf(tally(30, 30), NO_DRAWS))).toEqual([
      false,
      'Level · score the deciding point',
    ]);
    expect(endOf(displayOf(tally(30, 30)))).toEqual([true, 'Hold 3 s']);
    expect(endOf(displayOf(tally(31, 30), NO_DRAWS))).toEqual([true, 'Hold 3 s']);
    expect(endOf(displayOf(tally(0, 1), NO_DRAWS))).toEqual([true, 'Hold 3 s']);
  });

  it('are none before the start, once over, or in a match won or lost', () => {
    expect(toolsOf(displayOf([]))).toEqual([]);
    for (const [, display] of OVER) expect(toolsOf(display)).toEqual([]);
    expect(toolsOf(displayOf([start()], WIN_LOSS))).toEqual([]);
  });
});

describe('the choices', () => {
  const choicesOf = (display: GenericDisplay, card: PadStateCard | null = null) => {
    const board = genericBoard(display, card);
    if (board.mode !== 'winLoss') throw new Error('not the win/loss pad');
    return board.choices.map((one) => [one.id, say(one.word), one.enabled, say(one.note)]);
  };

  it('are the two sides, and Draw where one is allowed', () => {
    expect(choicesOf(displayOf([start()], WIN_LOSS))).toEqual([
      ['first', 'Northgate Raiders won', true, null],
      ['second', 'Riverside Bulls won', true, null],
      ['draw', 'Draw', true, null],
    ]);
    expect(choicesOf(displayOf([start()], WIN_LOSS_NO_DRAWS))).toEqual([
      ['first', 'Northgate Raiders won', true, null],
      ['second', 'Riverside Bulls won', true, null],
    ]);
  });

  it('are the two sides alone in a knockout, whatever the config allows', () => {
    expect(choicesOf(displayOf([start()], WIN_LOSS_KNOCKOUT))).toEqual([
      ['first', 'Northgate Raiders won', true, null],
      ['second', 'Riverside Bulls won', true, null],
    ]);
  });

  it('leave on only what a web pad’s tally does not contradict, and say the score', () => {
    expect(choicesOf(displayOf(tally(2, 0), WIN_LOSS))).toEqual([
      ['first', 'Northgate Raiders won', true, null],
      ['second', 'Riverside Bulls won', false, 'The score is 2–0'],
      ['draw', 'Draw', false, 'The score is 2–0'],
    ]);
  });

  it('say a winner is needed over a web pad’s level tally where no draw is allowed: the engine takes neither', () => {
    expect(choicesOf(displayOf(tally(2, 2), WIN_LOSS_NO_DRAWS))).toEqual([
      ['first', 'Northgate Raiders won', false, 'Level · this match needs a winner'],
      ['second', 'Riverside Bulls won', false, 'Level · this match needs a winner'],
    ]);
    // With draws allowed the draw is the way out, and the others say the score.
    expect(choicesOf(displayOf(tally(2, 2), WIN_LOSS))).toEqual([
      ['first', 'Northgate Raiders won', false, 'The score is 2–2'],
      ['second', 'Riverside Bulls won', false, 'The score is 2–2'],
      ['draw', 'Draw', true, null],
    ]);
  });

  it('are all off, with no reason, under a card, before the start and once over', () => {
    const off = [
      [false, null],
      [false, null],
      [false, null],
    ];
    const states = (display: GenericDisplay, card: PadStateCard | null = null) =>
      choicesOf(display, card).map((one) => one.slice(2));
    expect(states(displayOf(tally(2, 0), WIN_LOSS), VIEW_ONLY)).toEqual(off);
    expect(states(displayOf([], WIN_LOSS))).toEqual(off);
    expect(states(displayOf([...tally(2, 0), won('H')], WIN_LOSS))).toEqual(off);
  });
});

describe('the engine’s word', () => {
  // Each question folds the whole ledger (Task 6's review), and the pad is drawn again on every tick and every tap.
  it('is asked once a display, however often the pad is drawn', () => {
    const asked = (display: GenericDisplay) => {
      const takes = vi.fn(display.takes);
      const counted = { ...display, takes };
      for (let drawn = 0; drawn < 3; drawn += 1) {
        genericPad(counted);
        genericBoard(counted, null);
      }
      return takes.mock.calls.length;
    };
    expect(asked(live)).toBe(1);
    expect(asked(displayOf([start()], WIN_LOSS))).toBe(3);
  });

  // The runtime writes the "undone" line onto a new display each time it draws.
  it('is not asked again while an Undo’s line stands', () => {
    const takes = vi.fn(live.takes);
    const tap = { kind: 'points', side: 'first', points: 1, after: live.score } as const;
    for (let drawn = 0; drawn < 3; drawn += 1) {
      genericPad(genericSport.showUndone({ ...live, takes }, tap));
    }
    expect(takes).toHaveBeenCalledTimes(1);
  });
});

describe('the result’s card', () => {
  const scored = (home: number, away: number) => displayOf([...tally(home, away), settle()]);

  it.each<[string, GenericDisplay]>([
    ['Northgate Raiders won 31–27', decided],
    ['Riverside Bulls won 31–27', scored(27, 31)],
    ['Riverside Bulls won 42–38', displayOf([start(), final(38, 42)])],
    ['Draw 30–30', scored(30, 30)],
    // Level, then settled by the organiser: "won 30–30" would read as a mistake.
    ['Riverside Bulls won', displayOf([...tally(30, 30), settle(), byLot])],
    ['Riverside Bulls won', displayOf([start(), won('A')], WIN_LOSS)],
    ['Northgate Raiders won', displayOf([...tally(2, 0), won('H')], WIN_LOSS)],
    ['Draw', displayOf([start(), draw()], WIN_LOSS)],
    ['Draw', displayOf([...tally(2, 2), draw()], WIN_LOSS)],
    ['Abandoned', displayOf([...tally(9, 6), abandon()])],
    ['Abandoned', displayOf([...tally(9, 6), abandon()], SHARED)],
    ['Retired · Riverside Bulls', ended],
    ['Walkover · Riverside Bulls', displayOf([forfeit('A', 'walkover')])],
    ['Walkover · Riverside Bulls', displayOf([forfeit('A', 'walkover')], WIN_LOSS)],
    ['Time called · Northgate Raiders won 31–27', timed],
  ])('is headed "%s"', (title, display) => {
    const { card, result } = genericPad(display);
    expect(card).toMatchObject({ kind: 'resultRecorded', undoLeft: null });
    expect(say(card && 'title' in card ? card.title : null)).toBe(title);
    expect(say(result)).toBe(title);
  });

  it('heads a carried-forward match, and is not there while the match is on', () => {
    const carried = withCard(genericPad(decided), { kind: 'carriedForward' }).card;
    expect(carried?.kind === 'carriedForward' && say(carried.title)).toBe(
      'Northgate Raiders won 31–27',
    );
    for (const display of [displayOf([]), live]) {
      expect(genericPad(display).card).toBeNull();
      expect(genericPad(display)).not.toHaveProperty('result');
    }
  });

  it('is gone, with End match back, once the result is taken back (ruling 345)', () => {
    const back = genericPad(displayOf([...tally(31, 27), settle(), voiding(4)]));
    expect(back.card).toBeNull();
    expect(back.halves.map((half) => half.value)).toEqual(['31', '27']);
    expect(back.tools.map((tool) => tool.enabled)).toEqual([true, true]);
  });
});

describe('the start', () => {
  it('needs no toss: Start match is ready at once', () => {
    const asked = genericPad(displayOf([])).start;
    expect(say(asked?.ask)).toBe('Teams ready?');
    expect(asked?.needsToss).toBe(false);
    expect(asked?.sides).toEqual([
      { side: 'first', label: 'Northgate Raiders' },
      { side: 'second', label: 'Riverside Bulls' },
    ]);
    expect(genericPad(live).start).toBeNull();
    expect(genericPad(displayOf([forfeit('A', 'walkover')])).start).toBeNull();
  });

  // Another scorer's points before the start (plan ruling P16): the Start screen's own parts say nothing of them.
  it('keeps a score written before it out of the Start screen, and shows it once started', () => {
    const before = genericPad(displayOf([points('H', 3)]));
    expect(before.start).not.toBeNull();
    expect(before.lastTap).toBeNull();
    expect(say(before.tally.said)).toBe('Score: Northgate Raiders 0, Riverside Bulls 0');
    const after = displayOf([points('H', 3), start()]);
    expect(say(genericPad(after).tally.said)).toBe('Score: Northgate Raiders 3, Riverside Bulls 0');
    expect(columnsOf(after).map((one) => one.score)).toEqual(['3', '0']);
  });
});

describe('the rest of the pad', () => {
  it('has the names and the scores on its halves, which take a tap only on the score pad in play', () => {
    const halves = (display: GenericDisplay) =>
      genericPad(display).halves.map((one) => [one.side, one.label, one.value, one.tappable]);
    expect(halves(live)).toEqual([
      ['first', 'Northgate Raiders', '24', true],
      ['second', 'Riverside Bulls', '21', true],
    ]);
    expect(halves(decided).map((one) => one[3])).toEqual([false, false]);
    expect(halves(displayOf([])).map((one) => one[3])).toEqual([false, false]);
    expect(halves(displayOf([start()], WIN_LOSS)).map((one) => one[3])).toEqual([false, false]);
  });

  it('has an empty strip and draws no tally, which is still said', () => {
    const { strip, tally: shown } = genericPad(live);
    expect(strip).toEqual([]);
    expect(shown.shown).toBe('');
    expect(say(shown.said)).toBe('Score: Northgate Raiders 24, Riverside Bulls 21');
  });

  it.each<[string, GenericDisplay]>([
    ['No result yet', displayOf([], WIN_LOSS)],
    ['No result yet', displayOf([start()], WIN_LOSS)],
    ['No result yet', displayOf(tally(2, 0), WIN_LOSS)],
    ['Riverside Bulls won', displayOf([start(), won('A')], WIN_LOSS)],
    ['Northgate Raiders won', displayOf([...tally(2, 0), won('H')], WIN_LOSS)],
    ['Draw', displayOf([start(), draw()], WIN_LOSS)],
    ['Walkover · Riverside Bulls', displayOf([forfeit('A', 'walkover')], WIN_LOSS)],
  ])('is said "%s", never a score, in a match only won or lost', (said, display) => {
    const { shown, said: words } = genericPad(display).tally;
    expect([shown, say(words)]).toEqual(['', said]);
  });

  it('has no score on its halves in a match only won or lost, unless a web pad wrote one', () => {
    const values = (display: GenericDisplay) => genericPad(display).halves.map((one) => one.value);
    expect(values(displayOf([start()], WIN_LOSS))).toEqual(['', '']);
    expect(values(displayOf([start(), won('A')], WIN_LOSS))).toEqual(['', '']);
    expect(values(displayOf(tally(2, 0), WIN_LOSS))).toEqual(['2', '0']);
    // The score pad stands at 0–0 before a point.
    expect(values(displayOf([start()]))).toEqual(['0', '0']);
  });

  it('says the last tap in History’s words, with Undo as the match offers it', () => {
    const last = (display: GenericDisplay) => {
      const { lastTap } = genericPad(display);
      return lastTap && [say(lastTap.text), lastTap.undo];
    };
    expect(last({ ...live, undoable: true })).toEqual(['+21 · Riverside Bulls · 24–21', true]);
    expect(last({ ...live, undoable: false })?.[1]).toBe(false);
    expect(last(displayOf([]))).toBeNull();
  });

  it('carries the transport’s word, synced unless said', () => {
    expect(genericPad(live).sync).toEqual({ kind: 'synced' });
    const offline = { kind: 'offline', count: 2 } as const;
    expect(genericPad(live, offline).sync).toEqual(offline);
  });

  it('has the match’s place and its rules, on the pad and in Match details', () => {
    const details = genericDetails(live);
    expect(genericPad(live).details).toEqual(details);
    expect(details.context).toMatchObject({ competition: 'Spring League 2026', match: 'Match 2' });
    expect(details.rules.map((row) => [say(row.label), say(row.value)])).toEqual([
      ['Result', 'By score'],
      ['Draw', 'Allowed'],
    ]);
  });
});
