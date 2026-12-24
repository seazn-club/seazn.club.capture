import { describe, expect, it } from 'vitest';
import {
  endingSaid,
  genericHistory,
  genericSaid,
  type GenericHistoryEntry,
} from '@/domain/scoring/genericHistory';
import type {
  GenericDisplay,
  GenericDone,
  GenericLastTap,
  GenericPadKey,
} from '@/domain/scoring/genericTypes';
import type { PadText } from '@/domain/scoring/padView';
import type { MessageKey } from '@/i18n/messages';
import { translatePad } from '@/i18n/padText';
import { createTranslator } from '@/i18n/translate';

// Generic's words (S2-10 design §6.2 to §6.6, ruling 338), read as the scorer reads them: through the English dictionary.
// Every sentence is written out from the plan's table, never built from the code under test.

const SIDES: GenericDisplay['sides'] = {
  first: { players: ['Northgate Raiders'] },
  second: { players: ['Riverside Bulls'] },
};

const english = createTranslator('en');
const inEnglish = (text: PadText<GenericPadKey>) => translatePad(english, text);
const said = (did: GenericLastTap) => inEnglish(genericSaid(did, SIDES));

const PLUS_THREE = {
  kind: 'points',
  side: 'first',
  points: 3,
  after: { first: 24, second: 21 },
} as const;
const MINUS_ONE = {
  kind: 'points',
  side: 'second',
  points: -1,
  after: { first: 24, second: 20 },
} as const;
const ENDED = { kind: 'ended', score: { first: 31, second: 27 } } as const;
const BULLS_WON = { kind: 'result', winner: 'second' } as const;

describe('genericSaid: what a tap did', () => {
  const cases: readonly (readonly [GenericLastTap, string])[] = [
    [{ kind: 'start' }, 'Match started'],
    [PLUS_THREE, '+3 · Northgate Raiders · 24–21'],
    // The sign is U+2212, as wide as the plus: never a hyphen.
    [MINUS_ONE, '\u22121 · Riverside Bulls · 24–20'],
    // A key of the web pad's own (ruling 324 is this phone's): any number of points reads as itself.
    [
      { ...PLUS_THREE, points: 7, after: { first: 31, second: 21 } },
      '+7 · Northgate Raiders · 31–21',
    ],
    [ENDED, 'Match ended · 31–27'],
    [BULLS_WON, 'Riverside Bulls won'],
    [{ kind: 'result', winner: 'first' }, 'Northgate Raiders won'],
    [{ kind: 'result', winner: 'draw' }, 'Draw'],
    [{ kind: 'undone', tap: PLUS_THREE }, 'Undone · +3 · Northgate Raiders'],
    [{ kind: 'undone', tap: MINUS_ONE }, 'Undone · \u22121 · Riverside Bulls'],
    [{ kind: 'undone', tap: ENDED }, 'Result undone'],
    [{ kind: 'undone', tap: BULLS_WON }, 'Result undone'],
    [
      { kind: 'ending', ending: { kind: 'walkover', side: 'second' } },
      'Walkover · Riverside Bulls',
    ],
    [{ kind: 'ending', ending: { kind: 'abandoned', side: null } }, 'Abandoned'],
    [{ kind: 'timeCalled', winner: 'first', first: 31, second: 27 }, 'Time called at 31–27'],
  ];
  it.each(cases)('%j', (did, sentence) => {
    expect(said(did)).toBe(sentence);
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
    expect(inEnglish(endingSaid({ kind, side: 'first' }, SIDES))).toBe(
      `${word} · Northgate Raiders`,
    );
    expect(inEnglish(endingSaid({ kind, side: null }, SIDES))).toBe(word);
  });
});

describe('genericHistory', () => {
  const entry = (did: GenericDone, more: Partial<GenericHistoryEntry> = {}) => ({
    did,
    game: 1,
    after: { first: 24, second: 21 },
    own: true,
    undone: false,
    sending: false,
    ...more,
  });
  const read = (entries: readonly GenericHistoryEntry[]) =>
    genericHistory(entries, SIDES).map(({ heading, rows }) => ({
      heading: inEnglish(heading),
      rows: rows.map((row) => ({ ...row, said: inEnglish(row.said) })),
    }));

  it('lists nothing when nothing is recorded', () => {
    expect(read([])).toEqual([]);
  });

  // P13: the score is in the sentence, so no row, a point's least of all, gives one of its own.
  it('is one group, the newest first, an undone row in its place with its words, and no score of its own', () => {
    const row = { score: null, by: 'thisPhone', undone: false, sending: false };
    expect(
      read([
        entry({ kind: 'start' }),
        entry(PLUS_THREE),
        entry(MINUS_ONE, { undone: true }),
        entry({ ...PLUS_THREE, points: 7, after: { first: 31, second: 27 } }, { own: false }),
        entry(ENDED, { sending: true }),
      ]),
    ).toEqual([
      {
        heading: 'Match',
        rows: [
          { ...row, said: 'Match ended · 31–27', sending: true },
          { ...row, said: '+7 · Northgate Raiders · 31–27', by: 'otherScorer' },
          { ...row, said: '\u22121 · Riverside Bulls · 24–20', undone: true },
          { ...row, said: '+3 · Northgate Raiders · 24–21' },
          { ...row, said: 'Match started' },
        ],
      },
    ]);
  });
});

/**
 * The dictionaries' generic keys and the pad's union are the same list, both ways: a key on one side only fails to compile
 * here. `refusal.*` is the shared line's to say (`PadLineKey`), so the pad's words leave it out.
 */
type InDictionary = Exclude<
  Extract<MessageKey, `scoring.generic.${string}`>,
  `scoring.generic.refusal.${string}`
>;
type Named = Extract<GenericPadKey, `scoring.generic.${string}`>;
const unnamed: [Exclude<InDictionary, Named>] extends [never] ? true : false = true;
const untranslated: [Exclude<Named, InDictionary>] extends [never] ? true : false = true;

it('the pad names every generic key the dictionary has, and no other', () => {
  expect([unnamed, untranslated]).toEqual([true, true]);
});
