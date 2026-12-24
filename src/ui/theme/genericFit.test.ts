import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import { DEVICE_ADVANCE, goalNumeralSize, goalHeight } from '@/ui/theme/columnBoard';
import { GENERIC_FULL_HEIGHT, genericHeight, genericTier } from '@/ui/theme/genericBoard';
import {
  LANGUAGES,
  LONG_NAMES,
  TEAM,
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
import { typeScale } from '@/ui/theme/type';
import { linesOf } from '../../../test/textFit';

// The generic pads' fit (S2-10 plan Task 9; design §6 and §8), portrait, at 320 (the narrowest the pads are held to) and
// 360 dp in four languages, on carromFit.test.ts's pattern: the rooms and the widths are `periodFit.testkit`'s. A string
// that does not fit is shortened in the dictionary, never set smaller. Whether real text stays inside is the device
// check's.

const { said, under, read } = reader('scoring.generic.');

/** A text as a phone draws it: up to a tenth wider than the font file's advances. */
const drawn = (measure: (text: string) => number) => (text: string) =>
  measure(text) * DEVICE_ADVANCE;

/** An uppercase, letter-spaced Barlow Condensed 700 role. */
const boldCaps = (role: 'panelTitle' | 'title' | 'state' | 'action') => (text: string) =>
  barlow700.width(text.toUpperCase(), typeScale[role].fontSize) +
  typeScale[role].letterSpacing * [...text].length;

/** A side past anything a pad has seen, home first. */
const SCORE = '499–498';

describe('the bar', () => {
  // The panel is the pad's column wide, 8 of padding a side: 272 at 320.
  const room = column(320) - 2 * space.sm;

  it.each(LANGUAGES)(
    '%s: each title, and the longest rules line, is one line',
    (_lang, dictionary: Dictionary) => {
      expect(room).toBe(272);
      for (const key of ['bar.inPlay', 'bar.whoWon'])
        expect(drawn(boldCaps('panelTitle'))(said(dictionary, key)), key).toBeLessThanOrEqual(room);
      for (const mode of ['mode.score', 'mode.winLoss'])
        for (const draws of ['draws.allowed', 'draws.none']) {
          const line = fill(said(dictionary, 'bar.rules'), {
            mode: said(dictionary, mode),
            draws: said(dictionary, draws),
          });
          expect(drawn(caps('diagSection'))(line), line).toBeLessThanOrEqual(room);
        }
    },
  );
});

describe('the board’s heights', () => {
  it('the full tier holds from 310 of board, the compact one from 220', () => {
    // The bar's 58 and its gap of 8; the column's 16 of padding and its bar of 4, two name lines of 30, 8, a square of
    // 100, 8, and the keys' 48.
    expect(58 + 8 + 16 + 4 + 60 + 8 + 100 + 8 + 48).toBe(310);
    expect(GENERIC_FULL_HEIGHT).toBe(310);
    expect(genericHeight('full')).toBe(310);
    // The same with one name line, a square of 48 and gaps of 4.
    expect(58 + 8 + 16 + 4 + 30 + 4 + 48 + 4 + 48).toBe(220);
    expect(genericHeight('compact')).toBe(220);
  });

  it('a board of 310 is full, one of 309 is compact', () => {
    expect([310, 309].map(genericTier)).toEqual(['full', 'compact']);
  });

  // 560 dp is the shortest window football's fit names; the pad around the board takes 206 of it, and the note's line under
  // the tools, with its gap, 20.
  it('the shortest window, 560 dp, has the full tier', () => {
    expect(typeScale.metricUnit.lineHeight + space.xs).toBe(20);
    expect(560 - 206 - 20).toBe(334);
    expect(genericTier(334)).toBe('full');
  });
});

describe('a side’s column', () => {
  it('names of 24 characters are cut at two lines and break at no letter', () => {
    for (const width of WIDTHS)
      for (const name of LONG_NAMES) {
        expect(name).toHaveLength(24);
        expect(wordsFit(name, teamText(width), drawn(nameWidth)), name).toBe(true);
        expect(linesOf(name, teamText(width), nameWidth), name).toBeGreaterThan(
          layout.padNameLines,
        );
      }
  });

  it.each(LANGUAGES)(
    '%s: the three keys are 38.7 by 48 at 320, “+5” inside one with its border',
    (_lang, dictionary: Dictionary) => {
      const key = (teamText(320) - 2 * space.xs) / 3;
      expect(teamText(320)).toBe(124);
      expect(key).toBeCloseTo(38.7, 1);
      expect(layout.touch).toBe(48);
      for (const points of ['2', '3', '5']) {
        const word = fill(said(dictionary, 'column.key'), { points });
        expect(drawn(caps('goalWord'))(word), word).toBeLessThanOrEqual(
          key - 2 * layout.iconBorder,
        );
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: “499” and “+1” under it stand in the least square of both tiers',
    (_lang, dictionary: Dictionary) => {
      const word = drawn(caps('goalWord'))(said(dictionary, 'column.plusOne'));
      for (const [tier, side] of [
        ['full', 100],
        ['compact', 48],
      ] as const) {
        expect(goalHeight(tier)).toBe(side);
        const inside = side - 2 * space.xs;
        const size = goalNumeralSize(tier, side);
        const role = tier === 'full' ? 'scoreCompact' : 'tallyCompact';
        const numeral = (tabular(role)('499') * size) / typeScale[role].fontSize;
        // The kit's numeral shrinks to its line, never under its floor and never cut (`layout.scoreFloor`).
        expect(inside / (numeral * DEVICE_ADVANCE), tier).toBeGreaterThanOrEqual(layout.scoreFloor);
        expect(word, tier).toBeLessThanOrEqual(inside);
      }
    },
  );
});

describe('the tools', () => {
  it.each(LANGUAGES)(
    '%s: End match and More take two lines at most, no word broken',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['tool.end', 'tool.more'])
        for (const width of WIDTHS) {
          const label = said(dictionary, word);
          const measure = drawn(caps('actionSecondary'));
          expect(wordsFit(label, toolText(width), measure), label).toBe(true);
          expect(linesOf(label, toolText(width), measure), label).toBeLessThanOrEqual(
            layout.padToolLines,
          );
        }
    },
  );

  it.each(LANGUAGES)(
    '%s: each of the note’s three texts is one line under them',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['hold.note', 'end.noPoints', 'end.level'])
        expect(drawn(noteWidth)(said(dictionary, word)), word).toBeLessThanOrEqual(column(320));
    },
  );
});

describe('the choices', () => {
  /** A plate is the pad's column wide, 8 of padding a side, inside its border. */
  const plate = (width: number) => column(width) - 2 * space.sm - 2 * layout.iconBorder;
  const NOTE_LINES = 2;
  const noteLines = (note: string) => linesOf(note, plate(320), drawn(lineWidth));

  it.each(LANGUAGES)(
    '%s: a side of 24 characters is whole in two lines of its plate, Draw in one',
    (_lang, dictionary: Dictionary) => {
      for (const width of WIDTHS) {
        for (const team of LONG_NAMES) {
          const label = fill(said(dictionary, 'choice.won'), { team });
          expect(wordsFit(label, plate(width), drawn(nameWidth)), label).toBe(true);
          expect(linesOf(label, plate(width), drawn(nameWidth)), label).toBeLessThanOrEqual(
            layout.padNameLines,
          );
        }
        expect(drawn(nameWidth)(said(dictionary, 'choice.draw'))).toBeLessThanOrEqual(plate(width));
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: why a choice is off is whole: the score in one line, the level match in two, no word broken',
    (_lang, dictionary: Dictionary) => {
      expect(noteLines(fill(said(dictionary, 'choice.tally'), { score: SCORE }))).toBe(1);
      const level = said(dictionary, 'final.level');
      expect(wordsFit(level, plate(320), drawn(lineWidth))).toBe(true);
      expect(noteLines(level)).toBeLessThanOrEqual(NOTE_LINES);
    },
  );

  it('in the shortest window two plates hold a name and the level note, three a name and the score, Draw its own', () => {
    // 560 less the pad around the board: 206, of which the 48 of a tool is not there. Then the bar and its gap.
    const room = 560 - (206 - 48) - 58 - 8;
    const name = layout.padNameLines * typeScale.matchName.lineHeight;
    const note = typeScale.control.lineHeight;
    const borders = 2 * layout.iconBorder;
    expect((room - 8) / 2).toBeGreaterThanOrEqual(name + NOTE_LINES * note + borders);
    const share = (room - 2 * 8) / 2.6;
    expect(share).toBeGreaterThanOrEqual(name + note + borders);
    expect(0.6 * share).toBeGreaterThanOrEqual(typeScale.matchName.lineHeight + note + borders);
  });
});

describe('the sheets', () => {
  const sheet = (width: number) => width - 2 * space.md;

  it.each(LANGUAGES)(
    '%s: every title takes three lines at most and breaks at no letter',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['sheet.more', 'final.title', 'confirm.won', 'confirm.draw'])
        for (const team of LONG_NAMES) {
          const title = fill(said(dictionary, word), { team });
          const measure = drawn(boldCaps('title'));
          expect(wordsFit(title, sheet(320), measure), title).toBe(true);
          expect(linesOf(title, sheet(320), measure), title).toBeLessThanOrEqual(3);
        }
    },
  );

  it.each(LANGUAGES)(
    '%s: More’s rows and the confirm’s take two lines at most, the greyed row’s note one',
    (_lang, dictionary: Dictionary) => {
      for (const width of WIDTHS) {
        for (const word of ['sheet.takeOff', 'sheet.final', 'confirm.record']) {
          const row = fill(said(dictionary, word), { team: TEAM });
          expect(wordsFit(row, rowText(width), drawn(rowWidth)), row).toBe(true);
          expect(linesOf(row, rowText(width), drawn(rowWidth)), row).toBeLessThanOrEqual(2);
        }
        expect(drawn(noteWidth)(said(dictionary, 'sheet.nothingOff'))).toBeLessThanOrEqual(
          rowText(width),
        );
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: the final score’s level line is one line at its own size; Save’s words take two at most, none broken',
    (_lang, dictionary: Dictionary) => {
      expect(drawn(lineWidth)(said(dictionary, 'final.level'))).toBeLessThanOrEqual(sheet(320));
      const save = said(dictionary, 'final.save');
      const button = sheet(320) - 2 * space.xl;
      expect(wordsFit(save, button, drawn(boldCaps('action')))).toBe(true);
      expect(linesOf(save, button, drawn(boldCaps('action')))).toBeLessThanOrEqual(2);
    },
  );
});

describe('the last-tap line, History and the card', () => {
  /** The kit's Undo at rest (`UndoButton`), as drawn: at least 96, wider where the word is ("Ongedaan maken" 178). */
  const undo = (dictionary: Dictionary) =>
    Math.max(
      layout.padUndoMinWidth,
      2 * layout.iconBorder +
        2 * space.md +
        layout.padUndoHead +
        layout.padUndoBody +
        space.sm +
        drawn(caps('actionSecondary'))(dictionary['scoring.pad.undo']!),
    );
  const beside = (dictionary: Dictionary, width: number) =>
    column(width) - undo(dictionary) - space.sm;

  const SHORT_TEAM = 'Riverside Bulls';
  const ENDINGS = ['walkover', 'retired', 'disqualified', 'withdrew', 'abandoned'] as const;

  const SAID = ['start', 'points', 'ended', 'won', 'draw', 'undone.points', 'undone.result'];

  /**
   * Every sentence the line and History say, by its key, its fills at their longest. The organiser's endings are among
   * them: under View only and Carried forward the line keeps its sentence and its greyed Undo (`hasUndoCell`).
   */
  const sentences = (dictionary: Dictionary, team: string): [string, string][] => [
    ...SAID.map((word): [string, string] => [
      word,
      fill(said(dictionary, `last.${word}`), { team, delta: '+5', score: SCORE }),
    ]),
    ...endings(dictionary, team),
  ];
  const endings = (dictionary: Dictionary, team: string) =>
    ENDINGS.map((word): [string, string] => [
      word,
      fill(said(dictionary, 'ending.by'), { ending: said(dictionary, `ending.${word}`), team }),
    ]);

  it.each(LANGUAGES)(
    '%s: no sentence breaks at a letter, beside Undo or in a History row',
    (_lang, dictionary: Dictionary) => {
      expect(sentences(dictionary, TEAM)).toHaveLength(12);
      const history = column(320) - space.sm - layout.padHistorySide;
      for (const team of [SHORT_TEAM, ...LONG_NAMES])
        for (const [, text] of sentences(dictionary, team))
          for (const room of [beside(dictionary, 320), history])
            expect(wordsFit(text, room, drawn(lineWidth)), text).toBe(true);
    },
  );

  // The line keeps three lines (`layout.padLineLines`) and cuts what is past them, from the end. This list is what is cut
  // today at a phone's widest text (PF4), not a requirement: it is here so a change to the words or the line shows what it
  // costs. A screen reader hears a sentence whole, the squares show the score, and History never cuts it.
  const NONE = {
    'Riverside Bulls @320': [],
    'Riverside Bulls @360': [],
    'Wanderers United Academy @320': [],
    'Wanderers United Academy @360': [],
    'Sheffield Wednesday Town @320': [],
    'Sheffield Wednesday Town @360': [],
  };
  const CUT: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
    en: NONE,
    es: NONE,
    fr: NONE,
    // Beside the Dutch Undo a sentence has 101 dp: a long name takes three lines of its own, and an ending's word a fourth.
    nl: {
      ...NONE,
      'Wanderers United Academy @320': ['points', 'won', 'undone.points', ...ENDINGS],
      'Sheffield Wednesday Town @320': ['points', 'undone.points', ...ENDINGS],
    },
  };

  it.each(LANGUAGES)(
    '%s: the sentences the line’s three lines cut are these and no others',
    (lang, dictionary: Dictionary) => {
      const cut = Object.fromEntries(
        [SHORT_TEAM, ...LONG_NAMES].flatMap((team) =>
          WIDTHS.map((width) => [
            `${team} @${width}`,
            sentences(dictionary, team)
              .filter(
                ([, text]) =>
                  linesOf(text, beside(dictionary, width), drawn(lineWidth)) > layout.padLineLines,
              )
              .map(([name]) => name),
          ]),
        ),
      );
      expect(cut).toEqual(CUT[lang]);
    },
  );

  it.each(LANGUAGES)(
    '%s: the two refusals are whole in three lines beside Undo, no word broken',
    (_lang, dictionary: Dictionary) => {
      // The refusal's own edge and its gap come off the line's room (`RefusalBanner`).
      const room = beside(dictionary, 320) - layout.padSideBar - space.sm;
      for (const text of [
        said(dictionary, 'refusal.scoreChanged'),
        dictionary['scoring.refusal.needsWinner']!,
      ]) {
        expect(wordsFit(text, room, drawn(lineWidth)), text).toBe(true);
        expect(linesOf(text, room, drawn(lineWidth)), text).toBeLessThanOrEqual(
          layout.padLineLines,
        );
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: the card’s title takes three lines at most and breaks at no letter; History’s heading one',
    (_lang, dictionary: Dictionary) => {
      const room = column(320) - 2 * space.md - layout.padSideBar;
      const measure = drawn(boldCaps('panelTitle'));
      const titles = LONG_NAMES.flatMap((team) => [
        ...['result.won', 'result.draw', 'choice.won', 'choice.draw'].map((word) =>
          fill(said(dictionary, word), { team, score: SCORE }),
        ),
        ...endings(dictionary, team).map(([, text]) => text),
      ]);
      for (const title of titles) {
        expect(wordsFit(title, room, measure), title).toBe(true);
        expect(linesOf(title, room, measure), title).toBeLessThanOrEqual(3);
      }
      expect(drawn(boldCaps('state'))(said(dictionary, 'history.heading'))).toBeLessThanOrEqual(
        column(320),
      );
    },
  );
});

describe('Match details', () => {
  it.each(LANGUAGES)(
    '%s: each rule’s label is whole in its 112 dp column, its value beside it in two lines',
    (_lang, dictionary: Dictionary) => {
      expect(layout.padRuleLabelMax).toBe(112);
      for (const word of ['result', 'draw'])
        expect(wordsFit(said(dictionary, `rules.${word}`), 112, drawn(bodyWidth)), word).toBe(true);
      const room = column(320) - 112 - space.md;
      for (const word of ['byScore', 'winLoss', 'allowed', 'notAllowed']) {
        const value = said(dictionary, `rules.${word}`);
        expect(wordsFit(value, room, drawn(bodyWidth)), value).toBe(true);
        expect(linesOf(value, room, drawn(bodyWidth)), value).toBeLessThanOrEqual(2);
      }
    },
  );
});

describe('every scoring.generic key', () => {
  // Never drawn, so a width says nothing of them: what a screen reader hears, and the Start screen's question, which is not
  // asked in a sport with no serve to pick (ruling 326).
  const HEARD = ['column.said', 'hold.name', 'start.ask', 'tallyNone', 'tallySaid'];

  it('was measured above, or is on the list, each owned once', () => {
    const keys = under(en, '');
    // The pads' 54, and the refusal the shared line says (`refusal.scoreChanged`).
    expect(keys.length).toBe(54 + 1);
    expect(keys.filter((key) => !read.has(key)).sort()).toEqual(HEARD);
  });
});
