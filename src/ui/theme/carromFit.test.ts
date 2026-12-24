import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import {
  CARROM_BAR_HEIGHT,
  CARROM_FULL_HEIGHT,
  carromHeight,
  carromTier,
} from '@/ui/theme/carromBoard';
import { DEVICE_ADVANCE, goalNumeralSize, TAG_HEIGHT } from '@/ui/theme/columnBoard';
import {
  LANGUAGES,
  WIDTHS,
  barlow700,
  bodyWidth,
  caps,
  column,
  fill,
  lineWidth,
  nameWidth,
  noteWidth,
  reader,
  rowText,
  rowWidth,
  tabular,
  teamText,
  toolText,
  wordsFit,
  type Dictionary,
} from '@/ui/theme/periodFit.testkit';
import { layout, space } from '@/ui/theme/tokens';
import { maxFontScale, typeScale } from '@/ui/theme/type';
import { linesOf } from '../../../test/textFit';

// The carrom pad's fit (S2-9 plan Task 9; design §6), portrait, at 320 (the narrowest the pads are held to) and 360 dp in
// four languages, on hockeyFit.test.ts's pattern: the rooms and the widths are `periodFit.testkit`'s. A string that does
// not fit is shortened in the dictionary, never set smaller. Whether real text stays inside is the device check's.

const PREFIX = 'scoring.carrom.';
const { said, under, read } = reader(PREFIX);

/** Doubles, 24 characters and more; and one long single name. */
const PAIR = 'Meena Arora / Kavya Iyer';
const PAIRS = [PAIR, 'Ravi Krishnamurthy / Dev Bose'] as const;
const SINGLE = 'Meena Arora';

/** An uppercase, letter-spaced Barlow Condensed 700 role. */
const boldCaps = (role: 'panelTitle' | 'title' | 'state') => (text: string) =>
  barlow700.width(text.toUpperCase(), typeScale[role].fontSize) +
  typeScale[role].letterSpacing * [...text].length;

describe('the bar', () => {
  /** The panel is the pad's column wide, 8 of padding a side. */
  const room = (width: number) => column(width) - 2 * space.sm;

  it.each(LANGUAGES)(
    '%s: the place at its longest and the format each take one line',
    (_lang, dictionary: Dictionary) => {
      for (const [key, vars] of [
        ['bar.board', { game: '3', board: '88' }],
        ['bar.extra', { game: '3' }],
      ] as const)
        expect(boldCaps('panelTitle')(fill(said(dictionary, key), vars)), key).toBeLessThanOrEqual(
          room(320),
        );
      for (const key of ['bar.bestOf', 'bar.oneGame'])
        expect(
          caps('diagSection')(fill(said(dictionary, key), { games: '3', points: '29' })) *
            DEVICE_ADVANCE,
          key,
        ).toBeLessThanOrEqual(room(320));
    },
  );
});

describe('the board’s heights', () => {
  // Written out from the design: the bar is 8 + 24 + 16 + 8 and its 2 dp hairline.
  it('the bar is 58; the full tier holds from 302 of board, the compact one from 212', () => {
    expect(CARROM_BAR_HEIGHT).toBe(58);
    // 58 + 8, the column's 16 + 4, two name lines of 30, 8, the Break row's 18, 8, and a square of 100 + 22.
    expect(CARROM_FULL_HEIGHT).toBe(302);
    expect(carromHeight('full')).toBe(302);
    // 58 + 8, 16 + 4, one name line, 4, 18, 4, and a square of 48 + 22.
    expect(carromHeight('compact')).toBe(212);
  });

  it('a board of 302 is full, one of 301 is compact', () => {
    expect([302, 301].map(carromTier)).toEqual(['full', 'compact']);
  });

  // 560 dp is the shortest window football's fit names; the pad around the board takes 206 of it.
  it('the shortest window, 560 dp, has the full tier', () => {
    expect(carromTier(560 - 206)).toBe('full');
  });
});

describe('a side’s column', () => {
  it('a doubles name of 24 characters takes two lines, a longer one is cut there; neither breaks a word', () => {
    for (const width of WIDTHS) {
      expect(wordsFit(PAIR, teamText(width), nameWidth)).toBe(true);
      // The kit shrinks a name to its floor before a word breaks: "Krishnamurthy" is wider than a column at full size.
      for (const name of PAIRS)
        expect(
          wordsFit(name, teamText(width), (word) => nameWidth(word) * layout.teamNameFloor),
          `${name} @${width}`,
        ).toBe(true);
      expect(linesOf(PAIR, teamText(width), nameWidth)).toBe(layout.padNameLines);
    }
    expect(linesOf('Wanderers United Academy', teamText(320), nameWidth)).toBeGreaterThan(
      layout.padNameLines,
    );
  });

  it.each(LANGUAGES)(
    '%s: the dot and “Break” stand in their row',
    (_lang, dictionary: Dictionary) => {
      const word = caps('diagSection')(said(dictionary, 'break')) * DEVICE_ADVANCE;
      expect(layout.padBall + space.xs + word).toBeLessThanOrEqual(teamText(320));
      expect(typeScale.diagSection.lineHeight).toBeLessThanOrEqual(TAG_HEIGHT);
    },
  );

  /** What a square `side` dp gives a line of text. */
  const inside = (side: number) => side - 2 * space.xs;

  it('“29” and “(1)” fit the full tier’s least square, 122, and the compact tier’s, 70', () => {
    for (const [tier, side] of [
      ['full', 122],
      ['compact', 70],
    ] as const) {
      const size = goalNumeralSize(tier, side - typeScale.boardScore.lineHeight);
      const role = tier === 'full' ? 'scoreCompact' : 'tallyCompact';
      const numeral = (tabular(role)('29') * size) / typeScale[role].fontSize;
      expect(numeral * DEVICE_ADVANCE, tier).toBeLessThanOrEqual(inside(side));
      expect(tabular('boardScore')('(1)')).toBeLessThanOrEqual(inside(side));
    }
    // Line boxes in the full square: 68 + 22 + 18 of its 122.
    expect(
      typeScale.scoreCompact.lineHeight +
        typeScale.boardScore.lineHeight +
        typeScale.goalWord.lineHeight,
    ).toBeLessThanOrEqual(122);
    expect(maxFontScale.boardScore).toBe(1);
  });

  it.each(LANGUAGES)(
    '%s: the square’s word is whole in the full tier’s least square, and in the compact tier’s from 260 of board, as a phone draws it',
    (_lang, dictionary: Dictionary) => {
      const word = caps('goalWord')(said(dictionary, 'column.won')) * DEVICE_ADVANCE;
      expect(word).toBeLessThanOrEqual(inside(122));
      // A compact board of 260 gives its square 48 more than the least 70. Only a card over the score makes a board that
      // short, and the squares are then off; the spoken name is whole at any size.
      expect(word).toBeLessThanOrEqual(inside(70 + 260 - 212));
      // Label in name: what is drawn is part of what is heard, where es and fr say it after their word for the board.
      expect(said(dictionary, 'column.said').toLowerCase()).toContain(
        said(dictionary, 'column.won').toLowerCase(),
      );
    },
  );
});

describe('the match over', () => {
  it('the card then both squares whole are taller than a short phone’s room, so they scroll', () => {
    // The card's least (its padding, a title line and a body line), the gap, then the columns with no bar: at 320 a
    // square is the column's text wide, 124.
    const card = 2 * space.md + typeScale.panelTitle.lineHeight + typeScale.body.lineHeight;
    const columns = 2 * space.sm + 4 + 60 + 8 + 18 + 8 + teamText(320);
    expect(teamText(320)).toBeGreaterThanOrEqual(122);
    expect(card + space.sm + columns).toBe(324);
    expect(card + space.sm + columns).toBeGreaterThan(568 - 206 - 48);
  });

  it.each(LANGUAGES)(
    '%s: the card’s title breaks at no letter, whatever it says',
    (_lang, dictionary: Dictionary) => {
      const room = column(320) - 2 * space.md - layout.padSideBar;
      const measure = boldCaps('panelTitle');
      for (const name of PAIRS) {
        for (const key of ['result.won', 'result.drawn'])
          expect(
            wordsFit(fill(said(dictionary, key), { team: name, score: '2–1' }), room, measure),
            key,
          ).toBe(true);
        for (const word of ['walkover', 'retired', 'disqualified', 'withdrew', 'abandoned']) {
          const ending = said(dictionary, `ending.${word}`);
          const line = fill(said(dictionary, 'ending.by'), { ending, team: name });
          expect(wordsFit(line, room, measure), line).toBe(true);
        }
      }
    },
  );
});

describe('the start', () => {
  it.each(LANGUAGES)(
    '%s: the question breaks at no letter in the screen’s column',
    (_lang, dictionary: Dictionary) => {
      expect(wordsFit(said(dictionary, 'start.ask'), column(320), boldCaps('title'))).toBe(true);
    },
  );
});

describe('the tool', () => {
  it.each(LANGUAGES)('%s: More is one line', (_lang, dictionary: Dictionary) => {
    for (const width of WIDTHS)
      expect(caps('actionSecondary')(said(dictionary, 'tool.more'))).toBeLessThanOrEqual(
        toolText(width),
      );
  });
});

describe('the number keys', () => {
  it('ten keys stand in two rows, each at least 48 dp both ways, and 29 leave part of a row in sight', () => {
    const key = (column(320) - 4 * space.sm) / 5;
    expect(key).toBeCloseTo(51.2);
    expect(key).toBeGreaterThanOrEqual(layout.touch);
    // The mockup's height, taller than a touch target: the control used at every board.
    expect(layout.padNumberKey).toBe(60);
    expect(2 * layout.padNumberKey + space.sm).toBeLessThanOrEqual(layout.sheetListMax);
    const digits = tabular('tallyCompact')('29') * maxFontScale.tallyCompact! * DEVICE_ADVANCE;
    expect(digits).toBeLessThanOrEqual(key - 2 * space.xs - 2 * layout.iconBorderOn);
    // Past the fourth row the next one shows about half, so the grid is seen to scroll.
    expect(layout.sheetListMax - 4 * (layout.padNumberKey + space.sm)).toBe(32);
  });
});

describe('the sheets', () => {
  const sheet = (width: number) => width - 2 * space.md;
  const vars = { team: PAIR, count: '29' };

  it.each(LANGUAGES)(
    '%s: every title and the line under it break at no letter',
    (_lang, dictionary: Dictionary) => {
      for (const word of [
        'sheet.more',
        'sheet.boardTo',
        'sheet.whoQueen',
        'sheet.adding.one',
        'sheet.adding.other',
        'sheet.deducting.one',
        'sheet.deducting.other',
        'sheet.add',
        'sheet.deduct',
      ]) {
        const title = fill(said(dictionary, word), vars);
        expect(wordsFit(title, sheet(320), boldCaps('title')), title).toBe(true);
      }
      for (const word of [
        'sheet.coinsLeft',
        'sheet.boardCoins.one',
        'sheet.boardCoins.other',
        'sheet.howMany',
        'sheet.why',
      ]) {
        const line = fill(said(dictionary, word), vars);
        expect(wordsFit(line, sheet(320), bodyWidth), line).toBe(true);
        expect(linesOf(line, sheet(320), bodyWidth), line).toBeLessThanOrEqual(2);
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: More’s rows take two lines at most, a reason and the greyed row’s note one',
    (_lang, dictionary: Dictionary) => {
      for (const width of WIDTHS) {
        for (const word of ['sheet.add', 'sheet.deduct']) {
          const row = fill(said(dictionary, word), vars);
          expect(wordsFit(row, rowText(width), rowWidth), row).toBe(true);
          expect(linesOf(row, rowText(width), rowWidth), row).toBeLessThanOrEqual(2);
        }
        for (const word of ['reason.due_coins', 'reason.foul', 'reason.other'])
          expect(rowWidth(said(dictionary, word)), word).toBeLessThanOrEqual(rowText(width));
        expect(noteWidth(said(dictionary, 'sheet.nothingOff'))).toBeLessThanOrEqual(rowText(width));
      }
    },
  );

  /** The side note's most, a share of the row (`StepSheet`; CarromPadScreen.test.tsx reads it off the drawn row). */
  const SIDE_NOTE_SHARE = 0.6;

  it.each(LANGUAGES)(
    '%s: a queen row’s note is one line under its 60% cap, as a phone draws it too, and no name beside it is cut at a letter',
    (_lang, dictionary: Dictionary) => {
      const notes = [
        fill(said(dictionary, 'sheet.scores'), { points: '14' }),
        fill(said(dictionary, 'sheet.queenScores'), { queen: '5', points: '14' }),
      ];
      const nobody = said(dictionary, 'sheet.nobody');
      for (const width of WIDTHS)
        for (const note of notes) {
          // `DEVICE_ADVANCE`: a phone draws up to a tenth wider than the font file's advances.
          const taken = noteWidth(note) * DEVICE_ADVANCE;
          expect(taken, note).toBeLessThanOrEqual(rowText(width) * SIDE_NOTE_SHARE);
          const room = rowText(width) - space.sm - taken;
          for (const label of [...PAIRS, nobody])
            for (const word of label.split(' '))
              expect(rowWidth(word) * DEVICE_ADVANCE, `${word} @${width}`).toBeLessThanOrEqual(
                room,
              );
          expect(linesOf(PAIR, room, rowWidth)).toBeLessThanOrEqual(2);
        }
    },
  );
});

describe('the last-tap line and History', () => {
  /** A sentence as a phone draws it: up to a tenth wider than the font file's advances. */
  const drawnWidth = (text: string) => lineWidth(text) * DEVICE_ADVANCE;
  /** The kit's Undo at rest (`UndoButton`), as drawn: at least 96, wider where the word is ("Ongedaan maken" 178). */
  const undo = (dictionary: Dictionary) =>
    Math.max(
      layout.padUndoMinWidth,
      2 * layout.iconBorder +
        2 * space.md +
        layout.padUndoHead +
        layout.padUndoBody +
        space.sm +
        caps('actionSecondary')(dictionary['scoring.pad.undo']!) * DEVICE_ADVANCE,
    );
  const beside = (dictionary: Dictionary, width: number) =>
    column(width) - undo(dictionary) - space.sm;

  const CLOSINGS = ['', 'game', 'gameDrawn', 'match', 'matchOver'] as const;
  /** Every sentence, by its key and what it closed, its fills at their longest. */
  const sentences = (dictionary: Dictionary, team: string) => {
    const vars = {
      team,
      coins: fill(said(dictionary, 'count.coins.other'), { count: '9' }),
      points: fill(said(dictionary, 'count.points.other'), { count: '14' }),
      delta: '−12',
      reason: said(dictionary, 'last.reason.due_coins'),
    };
    const say = (word: string) => fill(said(dictionary, word), vars);
    const scored = ['last.board', 'last.boardQueen', 'last.boardQueenNone', 'last.adjust'];
    return [
      ...scored.flatMap((word) =>
        CLOSINGS.map((closed): [string, string] =>
          closed === ''
            ? [word.slice(5), say(word)]
            : [
                `${word.slice(5)}+${closed}`,
                fill(said(dictionary, `last.closed.${closed}`), { what: say(word) }),
              ],
        ),
      ),
      ...['last.undone.board', 'last.undone.adjust', 'last.toss', 'last.start'].map(
        (word): [string, string] => [word.slice(5), say(word)],
      ),
    ];
  };
  const over = (dictionary: Dictionary, width: number, team: string, lines: number) =>
    sentences(dictionary, team)
      .filter(([, text]) => linesOf(text, beside(dictionary, width), drawnWidth) > lines)
      .map(([name]) => name);

  it.each(LANGUAGES)(
    '%s: no sentence breaks at a letter, beside Undo or in a History row, but one long surname beside the Dutch Undo',
    (lang, dictionary: Dictionary) => {
      const history = column(320) - space.sm - layout.padHistorySide;
      // The one-coin, one-point words and the other reasons are shorter than what stands in the sentences.
      for (const word of ['count.coins', 'count.points'])
        expect(lineWidth(said(dictionary, `${word}.one`))).toBeLessThanOrEqual(
          lineWidth(said(dictionary, `${word}.other`)),
        );
      for (const word of ['foul', 'other'])
        expect(lineWidth(said(dictionary, `last.reason.${word}`))).toBeLessThanOrEqual(
          lineWidth(said(dictionary, 'last.reason.due_coins')),
        );
      expect(sentences(dictionary, SINGLE)).toHaveLength(24);
      const broken = (room: number) =>
        [SINGLE, ...PAIRS]
          .flatMap((team) => sentences(dictionary, team))
          .flatMap(([, text]) => text.split(' '))
          .filter((word) => drawnWidth(word) > room);
      expect(broken(history)).toEqual([]);
      expect([...new Set(broken(beside(dictionary, 320)))]).toEqual(
        lang === 'nl' ? ['Krishnamurthy'] : [],
      );
    },
  );

  // The line keeps three lines (design §6.4) and cuts what is past them, from the end: the closing words, then the points,
  // which the square shows too. A screen reader hears it whole and History never cuts it. Dutch has the least room beside
  // its Undo, so its board sentences leave out "Bord", and for singles the commonest one, a plain board, fits; Dutch
  // doubles cut even that at 320 and 360 dp. This list is what is cut today with the longest fills, at a phone's widest
  // text, not a requirement: it is here so a change to the words or the line shows what it costs, and a shorter list is
  // always welcome.
  const CUT: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    en: {
      'Meena Arora @320': ['boardQueenNone+match'],
      'Meena Arora @360': [],
      'Meena Arora / Kavya Iyer @320': [
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
      'Meena Arora / Kavya Iyer @360': [],
    },
    es: {
      'Meena Arora @320': [
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
      'Meena Arora @360': ['boardQueenNone+gameDrawn', 'boardQueenNone+match'],
      'Meena Arora / Kavya Iyer @320': [
        'board+game',
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
        'adjust+gameDrawn',
        'adjust+match',
        'adjust+matchOver',
      ],
      'Meena Arora / Kavya Iyer @360': [
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
    },
    fr: {
      'Meena Arora @320': [
        'boardQueen+match',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
      'Meena Arora @360': [],
      'Meena Arora / Kavya Iyer @320': [
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
      'Meena Arora / Kavya Iyer @360': [
        'boardQueen+match',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
      ],
    },
    nl: {
      'Meena Arora @320': [
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
        'adjust',
        'adjust+game',
        'adjust+gameDrawn',
        'adjust+match',
        'adjust+matchOver',
      ],
      'Meena Arora @360': [
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
        'adjust+game',
        'adjust+gameDrawn',
        'adjust+match',
        'adjust+matchOver',
      ],
      'Meena Arora / Kavya Iyer @320': [
        'board',
        'board+game',
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
        'adjust',
        'adjust+game',
        'adjust+gameDrawn',
        'adjust+match',
        'adjust+matchOver',
        'undone.board',
        'undone.adjust',
      ],
      'Meena Arora / Kavya Iyer @360': [
        'board',
        'board+game',
        'board+gameDrawn',
        'board+match',
        'board+matchOver',
        'boardQueen',
        'boardQueen+game',
        'boardQueen+gameDrawn',
        'boardQueen+match',
        'boardQueen+matchOver',
        'boardQueenNone',
        'boardQueenNone+game',
        'boardQueenNone+gameDrawn',
        'boardQueenNone+match',
        'boardQueenNone+matchOver',
        'adjust',
        'adjust+game',
        'adjust+gameDrawn',
        'adjust+match',
        'adjust+matchOver',
      ],
    },
  };

  it.each(LANGUAGES)(
    '%s: the sentences the last-tap line’s three lines cut are these and no others',
    (lang, dictionary: Dictionary) => {
      const cut = Object.fromEntries(
        [SINGLE, PAIR].flatMap((team) =>
          WIDTHS.map((width) => [
            `${team} @${width}`,
            over(dictionary, width, team, layout.padLineLines),
          ]),
        ),
      );
      expect(cut).toEqual(CUT[lang]);
    },
  );

  it.each(LANGUAGES)(
    '%s: a History group’s heading is one line',
    (_lang, dictionary: Dictionary) => {
      const heading = fill(said(dictionary, 'gameHeading'), { game: '3' });
      expect(boldCaps('state')(heading)).toBeLessThanOrEqual(column(320));
    },
  );
});

describe('Match details', () => {
  it.each(LANGUAGES)(
    '%s: every rule’s label is whole in its 112 dp column, its value beside it in two lines',
    (_lang, dictionary: Dictionary) => {
      expect(layout.padRuleLabelMax).toBe(112);
      for (const word of ['match', 'game', 'queen', 'boards', 'coins', 'house', 'level'])
        expect(wordsFit(said(dictionary, `rules.${word}`), 112, bodyWidth), word).toBe(true);
      const room = column(320) - 112 - space.md;
      const vars = { count: '29', points: '29', cap: '24' };
      for (const word of [
        'bestOf',
        'oneGame',
        'firstTo',
        'queenUntil.one',
        'queenUntil.other',
        'noPoints',
        'atMost',
        'each',
        'follows',
        'levelDrawn',
      ]) {
        const value = fill(said(dictionary, `rules.${word}`), vars);
        expect(wordsFit(value, room, bodyWidth), value).toBe(true);
        // The house rule is a sentence: one line more.
        expect(linesOf(value, room, bodyWidth), value).toBeLessThanOrEqual(
          word === 'follows' ? 3 : 2,
        );
      }
    },
  );
});

describe('every scoring.carrom key', () => {
  // Heard, never drawn: a width says nothing of them. The counts of games are heard in the square's name alone.
  const HEARD = ['tallySaid', 'count.games.one', 'count.games.other'];

  it('was measured above, or is only heard', () => {
    const keys = under(en, '');
    expect(keys.length).toBe(78);
    expect(keys.filter((key) => !read.has(key)).sort()).toEqual([...HEARD].sort());
  });
});
