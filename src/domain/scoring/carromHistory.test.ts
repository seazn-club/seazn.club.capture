import { describe, expect, it } from 'vitest';
import {
  carromHistory,
  carromSaid,
  endingSaid,
  type CarromHistoryEntry,
} from '@/domain/scoring/carromHistory';
import type {
  CarromClosed,
  CarromDisplay,
  CarromDone,
  CarromLastTap,
  CarromPadKey,
} from '@/domain/scoring/carromTypes';
import type { PadText } from '@/domain/scoring/padView';
import type { MessageKey } from '@/i18n/messages';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';

// Carrom's words (S2-9 design §6.4 to §6.6), read as the scorer reads them: through the English dictionary. Every
// sentence is written out from the design's tables, never built from the code under test.

const SIDES: CarromDisplay['sides'] = {
  first: { players: ['Meena Arora'] },
  second: { players: ['Ravi Anand'] },
};
const DOUBLES: CarromDisplay['sides'] = {
  first: { players: ['Meena Arora', 'Sita Rao'] },
  second: { players: ['Ravi Anand', 'Dev Shah'] },
};

const english = createTranslator('en');
const inEnglish = (text: PadText<CarromPadKey>) => translatePad(english, text);
const said = (did: CarromLastTap, sides = SIDES) => inEnglish(carromSaid(did, sides));

const board = (more: Partial<Extract<CarromDone, { kind: 'board' }>> = {}) =>
  ({
    kind: 'board',
    side: 'second',
    coins: 4,
    queen: 'none',
    points: 4,
    closed: 'none',
    ...more,
  }) as const;
const adjust = (more: Partial<Extract<CarromDone, { kind: 'adjust' }>> = {}) =>
  ({
    kind: 'adjust',
    side: 'first',
    delta: 2,
    reason: 'due_coins',
    closed: 'none',
    ...more,
  }) as const;
const FOUL = adjust({ side: 'second', delta: -1, reason: 'foul' });

describe('carromSaid: what a tap did', () => {
  const cases: readonly (readonly [CarromLastTap, string])[] = [
    [{ kind: 'start' }, 'Match started'],
    [{ kind: 'toss', side: 'first' }, 'Meena Arora breaks first'],
    [board(), 'Board · Ravi Anand · 4 coins · 4 points'],
    [
      board({ side: 'first', coins: 3, queen: 'scored', points: 8 }),
      'Board · Meena Arora · 3 coins + queen · 8 points',
    ],
    [
      board({ side: 'first', coins: 3, queen: 'noPoints', points: 3 }),
      'Board · Meena Arora · 3 coins, queen no points · 3 points',
    ],
    [board({ coins: 1, points: 1 }), 'Board · Ravi Anand · 1 coin · 1 point'],
    [board({ coins: 0, points: 0 }), 'Board · Ravi Anand · 0 coins · 0 points'],
    [adjust(), '+2 · Meena Arora · due coins'],
    // The sign is U+2212, as wide as the plus: never a hyphen.
    [FOUL, '\u22121 · Ravi Anand · foul'],
    [adjust({ reason: 'other' }), '+2 · Meena Arora · other'],
    [{ kind: 'undone', tap: board() }, 'Board undone · Ravi Anand'],
    [{ kind: 'undone', tap: FOUL }, 'Adjustment undone · Ravi Anand'],
    [{ kind: 'ending', ending: { kind: 'walkover', side: 'second' } }, 'Walkover · Ravi Anand'],
    [{ kind: 'timeCalled', winner: 'first', first: 41, second: 33 }, 'Time called at 41–33'],
  ];
  it.each(cases)('%j', (did, sentence) => {
    expect(said(did)).toBe(sentence);
  });

  // P2: "game and match" only when the game's winner is the match's; any other end of the match is "match over".
  const closings: readonly (readonly [CarromClosed, string])[] = [
    ['game', 'game'],
    ['gameDrawn', 'game drawn'],
    ['match', 'game and match'],
    ['matchOver', 'match over'],
  ];
  it.each(closings)('says what an adjustment or a board closed: %s', (closed, words) => {
    expect(said(adjust({ closed }))).toBe(`+2 · Meena Arora · due coins · ${words}`);
    expect(said(board({ closed }))).toBe(`Board · Ravi Anand · 4 coins · 4 points · ${words}`);
  });

  it('an Undo names the tap alone, never what it had closed', () => {
    expect(said({ kind: 'undone', tap: board({ closed: 'match' }) })).toBe(
      'Board undone · Ravi Anand',
    );
  });

  // Design §6.3: the web may add a reason we have no words for. A name every object has is no word of ours either.
  it.each(['house_fine', 'toString', ''])('a reason with no words reads "other": %j', (reason) => {
    expect(said(adjust({ reason }))).toBe('+2 · Meena Arora · other');
  });

  it('a doubles side reads as its two partners', () => {
    expect(said({ kind: 'toss', side: 'first' }, DOUBLES)).toBe(
      'Meena Arora / Sita Rao breaks first',
    );
  });
});

describe('endingSaid: how the organiser ended it', () => {
  it.each([
    ['walkover', 'Walkover'],
    ['retired', 'Retired'],
    ['disqualified', 'Disqualified'],
    ['withdrew', 'Withdrew'],
    ['abandoned', 'Abandoned'],
  ] as const)('%s, with the side at fault and with none', (kind, word) => {
    expect(inEnglish(endingSaid({ kind, side: 'second' }, SIDES))).toBe(`${word} · Ravi Anand`);
    expect(inEnglish(endingSaid({ kind, side: null }, SIDES))).toBe(word);
  });
});

describe('carromHistory', () => {
  const entry = (
    did: CarromDone,
    game: number,
    after: readonly [number, number],
    undone = false,
  ): CarromHistoryEntry => ({
    did,
    game,
    after: { first: after[0], second: after[1] },
    own: true,
    undone,
    sending: false,
  });
  const read = (entries: readonly CarromHistoryEntry[]) =>
    carromHistory(entries, SIDES).map(({ heading, rows }) => ({
      heading: inEnglish(heading),
      rows: rows.map((row) => [inEnglish(row.said), row.score, row.undone]),
    }));

  it('lists nothing when nothing is recorded', () => {
    expect(read([])).toEqual([]);
  });

  it('groups by game, the latest first, each game’s newest entry first, an undone one in its place', () => {
    expect(
      read([
        entry({ kind: 'toss', side: 'first' }, 1, [0, 0]),
        entry({ kind: 'start' }, 1, [0, 0]),
        entry(FOUL, 1, [21, 17], true),
        entry(
          board({ side: 'first', coins: 3, queen: 'scored', points: 8, closed: 'game' }),
          1,
          [29, 17],
        ),
        entry(adjust(), 2, [2, 0]),
      ]),
    ).toEqual([
      { heading: 'Game 2', rows: [['+2 · Meena Arora · due coins', '2–0', false]] },
      {
        heading: 'Game 1',
        rows: [
          ['Board · Meena Arora · 3 coins + queen · 8 points · game', '29–17', false],
          ['\u22121 · Ravi Anand · foul', '21–17', true],
          ['Match started', null, false],
          ['Meena Arora breaks first', null, false],
        ],
      },
    ]);
  });

  it('gives the organiser’s ending and a called time no score: their words say it', () => {
    expect(
      read([
        entry({ kind: 'ending', ending: { kind: 'abandoned', side: null } }, 1, [4, 2]),
        entry({ kind: 'timeCalled', winner: null, first: 4, second: 4 }, 1, [4, 4]),
      ]),
    ).toEqual([
      {
        heading: 'Game 1',
        rows: [
          ['Time called at 4–4', null, false],
          ['Abandoned', null, false],
        ],
      },
    ]);
  });
});

/**
 * The dictionaries' carrom keys and the pad's union are the same list, both ways: a key on one side only fails to compile
 * here. A plural's `.one` is the translator's to find (`tp`), so the union names only its `.other`.
 */
type InDictionary = Exclude<
  Extract<MessageKey, `scoring.carrom.${string}`>,
  `scoring.carrom.${string}.one`
>;
type Named = Extract<CarromPadKey, `scoring.carrom.${string}`>;
const unnamed: [Exclude<InDictionary, Named>] extends [never] ? true : false = true;
const untranslated: [Exclude<Named, InDictionary>] extends [never] ? true : false = true;

// Vitest does not check types, so this passes there whatever the keys are: `tsc` is what fails, on the two lines above.
it('type check (tsc): the pad names every carrom key the dictionary has, and no other', () => {
  expect([unnamed, untranslated]).toEqual([true, true]);
});
