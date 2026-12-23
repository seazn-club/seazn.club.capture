import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import en from '@/i18n/en.json';
import es from '@/i18n/es.json';
import fr from '@/i18n/fr.json';
import nl from '@/i18n/nl.json';
import {
  BOARD_FULL_HEIGHT,
  clockBarHeight,
  columnHeight,
  DEVICE_ADVANCE,
  goalHeight,
  headHeight,
  MARKS_HEIGHT,
  NOTE_HEIGHT,
  smallLabelFit,
  SMALL_WORD_WIDTH,
  TIER_FACES,
} from '@/ui/theme/columnBoard';
import { layout, space } from '@/ui/theme/tokens';
import { maxFontScale, typeScale, type TypeRole } from '@/ui/theme/type';
import { loadFont } from '../../../test/fontMetrics';
import { HOME } from '../../../test/hockeyLedger';
import { linesOf } from '../../../test/textFit';

// The field hockey pad's fit (S2-8 plan Task 8; design §6.7), portrait, at 320 (the narrowest the pads are held to) and
// 360 dp in four languages, on footballFit.test.ts's pattern: the rooms are written out from the tokens and the
// components' styles, the widths measured from the fonts the app ships, the copy read from the dictionaries. A string that
// does not fit is shortened in the dictionary, never set smaller. Whether real text stays inside is the device check's.

const LANGUAGES = [
  ['en', en],
  ['es', es],
  ['fr', fr],
  ['nl', nl],
] as const;
type Dictionary = Readonly<Record<string, string>>;
const WIDTHS = [320, 360] as const;
const HOCKEY_PREFIX = 'scoring.hockey.';

const barlow600 = loadFont('barlow-condensed-600');
const barlow700 = loadFont('barlow-condensed-700');
const geist400 = loadFont('geist-400');
const geist500 = loadFont('geist-500');

/** An uppercase, letter-spaced Barlow Condensed 600 role. */
const caps =
  (role: 'actionSecondary' | 'diagSection' | 'pausedTag' | 'goalWord') => (text: string) =>
    barlow600.width(text.toUpperCase(), typeScale[role].fontSize) +
    typeScale[role].letterSpacing * [...text].length;
/** Barlow Condensed 700 with tabular digits: the clock, the scores, a mark. */
const tabular = (role: TypeRole) => (text: string) =>
  [...text].reduce(
    (sum, char) =>
      sum +
      (/\d/.test(char)
        ? barlow700.advanceOfName('zero.tf')
        : barlow700.advance(char.codePointAt(0) ?? 0)) *
        typeScale[role].fontSize,
    0,
  );
const markWidth = tabular('periodScore');
const nameWidth = (text: string) => barlow600.width(text, typeScale.matchName.fontSize);
const rowWidth = (text: string) => geist500.width(text, typeScale.controlInk.fontSize);
const noteWidth = (text: string) => geist500.width(text, typeScale.metricUnit.fontSize);
const lineWidth = (text: string) => geist500.width(text, typeScale.control.fontSize);
const bodyWidth = (text: string) => geist400.width(text, typeScale.body.fontSize);
const statusWidth = (text: string) => geist400.width(text, typeScale.status.fontSize);

/** The pad's column, and the clock's face: the screen less its padding. */
const column = (width: number) => width - 2 * space.md;
/** A team column's text: half the pad's column less the gap, less its padding. */
const teamText = (width: number) => (column(width) - space.sm) / 2 - 2 * space.sm;
/** Card's and Corner's cells: half the column's text less the gap between them. */
const cell = (width: number) => (teamText(width) - space.xs) / 2;
const toolText = (width: number) =>
  (column(width) - space.sm) / 2 - 2 * space.sm - 2 * layout.iconBorder;
const rowText = (width: number) => width - 4 * space.md - 2 * layout.iconBorder;

/** The keys a fit case below read, so that none is left unmeasured (the last test). */
const read = new Set<string>();
const said = (dictionary: Dictionary, word: string) => {
  const key = `${HOCKEY_PREFIX}${word}`;
  const text = dictionary[key] ?? '';
  expect(text, key).not.toBe('');
  read.add(key);
  return text;
};
const wordsUnder = (dictionary: Dictionary, prefix: string) =>
  Object.keys(dictionary)
    .filter((key) => key.startsWith(HOCKEY_PREFIX + prefix))
    .map((key) => key.slice(HOCKEY_PREFIX.length));
const fill = (text: string, vars: Readonly<Record<string, string>>) =>
  Object.entries(vars).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);
/** What wraps is never broken at a letter. */
const wordsFit = (text: string, room: number, measure: (text: string) => number) =>
  text.split(' ').every((word) => measure(word) <= room);

const LONG_NAMES = ['Wanderers United Academy', 'Sheffield Wednesday Town'] as const;
const TEAM = LONG_NAMES[0];
const PLAYER = `#99 ${LONG_NAMES[1]}`;

describe('the rooms', () => {
  it('a team’s text is 124 and 144, a cell 60 and 70, a tool’s 122 and 142, a sheet row’s 254 and 294', () => {
    expect([teamText, cell, toolText, rowText].map((room) => WIDTHS.map(room))).toEqual([
      [124, 144],
      [60, 70],
      [122, 142],
      [254, 294],
    ]);
  });
});

describe('the clock bar', () => {
  it('“20:00” and a period past its time, “120:00”, stand in the face at the full size', () => {
    expect(maxFontScale.clockHero).toBe(1);
    for (const time of ['20:00', '59:59', '120:00'])
      expect(tabular('clockHero')(time), time).toBeLessThanOrEqual(column(320));
  });

  it.each(LANGUAGES)(
    '%s: every period’s word, the PAUSED tag and “11 v 10” share one line, and each plate word fits',
    (_lang, dictionary: Dictionary) => {
      const tag =
        caps('pausedTag')(said(dictionary, 'clock.paused')) +
        2 * layout.pausedTagPadX +
        2 * layout.iconBorder;
      const beside = tag + markWidth('11 v 10') + 2 * space.sm;
      const periods = wordsUnder(dictionary, 'period.');
      expect(periods.length).toBe(14);
      for (const word of periods) {
        // A period the phone has no word for is the engine's own name for it.
        const text = fill(said(dictionary, word), { period: 'OT12' });
        expect(caps('diagSection')(text) + beside, text).toBeLessThanOrEqual(column(320));
      }
      for (const word of ['start', 'pause', 'resume'])
        expect(
          caps('actionSecondary')(said(dictionary, `clock.${word}`)) + 14 + 2 * space.sm,
          word,
        ).toBeLessThanOrEqual(column(320));
    },
  );
});

describe('a team’s column', () => {
  it('names of 24 characters break at no letter, and are cut at two lines', () => {
    for (const width of WIDTHS)
      for (const name of LONG_NAMES) {
        expect(wordsFit(name, teamText(width), nameWidth), name).toBe(true);
        expect(linesOf(name, teamText(width), nameWidth)).toBeGreaterThan(layout.padNameLines);
      }
  });

  it.each(LANGUAGES)(
    '%s: Goal and Scored under the numeral, Missed in its row',
    (_lang, dictionary: Dictionary) => {
      for (const width of WIDTHS) {
        for (const word of ['goal', 'scored']) {
          const label = said(dictionary, `column.${word}`);
          expect(caps('goalWord')(label), label).toBeLessThanOrEqual(
            teamText(width) - 2 * space.xs,
          );
        }
        const missed = said(dictionary, 'column.missed');
        expect(caps('actionSecondary')(missed)).toBeLessThanOrEqual(teamText(width) - 2 * space.sm);
      }
    },
  );

  // As drawn on a phone: `DEVICE_ADVANCE` wider than the font file's advances. Not the floor size: the token's own.
  it.each(LANGUAGES)(
    '%s: Card and Corner stand at 14 dp in their cells at both widths, inset kept, and the table is the font file’s measure',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['suspension', 'corner']) {
        const label = said(dictionary, `column.${word}`);
        const known = SMALL_WORD_WIDTH[label.toUpperCase()];
        expect(known, label).toBeCloseTo(barlow600.width(label.toUpperCase(), 14), 1);
        for (const width of WIDTHS) {
          expect(smallLabelFit(cell(width), label), `${label} @${width}`).toEqual({
            fontSize: 14,
            inset: 3,
          });
          expect(known! * DEVICE_ADVANCE + 2 * 3 + 2 * layout.iconBorder).toBeLessThanOrEqual(
            cell(width),
          );
        }
      }
    },
  );
});

describe('the suspension marks', () => {
  /** A mark's fixed parts: the card and the gaps, the time, and “+N” after it. */
  const beside = (time: string, more: string) =>
    layout.padCardWidth + 2 * space.xs + markWidth(time) + space.sm + markWidth(more);

  it('a two-figure number, ten minutes and “+9” take one line, 16 dp, at 320', () => {
    expect(MARKS_HEIGHT).toBe(16);
    expect(layout.padCardHeight).toBeLessThanOrEqual(MARKS_HEIGHT);
    expect(beside('10:00', '+9') + markWidth('#99')).toBeLessThanOrEqual(teamText(320));
  });

  it('a name with no number keeps room for its first letters: the name is cut, never the time', () => {
    expect(teamText(320) - beside('10:00', '+9')).toBeGreaterThanOrEqual(markWidth('Okaf…'));
  });

  // An organiser's class is its key, whatever its length: the key is cut, and the number, the time and the count are not.
  it('a class’s long key leaves the number, ten minutes and “+9” whole at 320, and keeps its own first letters', () => {
    const fixed = markWidth('#99') + markWidth('10:00') + markWidth('+9');
    const left = teamText(320) - fixed - 2 * space.xs - space.sm;
    expect(markWidth('obstruction_repeated')).toBeGreaterThan(left);
    expect(left).toBeGreaterThanOrEqual(markWidth('obs…'));
  });

  // Two lines are kept for the marks, and football's note line and its gap are not there: the column is no taller.
  it.each(['full', 'compact'] as const)(
    '%s: with two marks and “+1” the column is never taller than football’s, both buttons 48 dp, in play and in the shoot-out',
    (tier) => {
      const { gap } = TIER_FACES[tier];
      const head = headHeight(tier) - MARKS_HEIGHT + 2 * MARKS_HEIGHT;
      const frame = 2 * space.sm + layout.padSideBar + head + goalHeight(tier);
      const play = frame + 2 * gap + layout.touch;
      expect(columnHeight(tier) - play).toBe(gap);
      expect(NOTE_HEIGHT).toBe(MARKS_HEIGHT);
      // The shoot-out's Missed is one touch target in the cells' place, and a row of attempts stands under the column: that
      // much more board is kept in a match that can go to one (`PeriodPadScreen`), 16 dp.
      const attempts = space.xs + layout.kickMark;
      expect(attempts).toBe(16);
      // The shortest window football's fit names, 560 dp, has 354 of board.
      if (tier === 'compact')
        expect(clockBarHeight(tier) + play + attempts).toBeLessThanOrEqual(560 - 206);
      // Where no class has a colour Card is still a cell beside Corner (`PeriodPadScreen`): as a row of its own under it the
      // column would not hold on that window.
      if (tier === 'compact')
        expect(clockBarHeight(tier) + play + gap + layout.touch).toBeGreaterThan(560 - 206);
      // The full tier starts where football's does.
      if (tier === 'full') expect(clockBarHeight(tier) + play).toBeLessThan(BOARD_FULL_HEIGHT);
    },
  );
});

describe('the tools', () => {
  it.each(LANGUAGES)(
    '%s: every End of period word beside More takes at most two lines, no word broken',
    (_lang, dictionary: Dictionary) => {
      const ends = wordsUnder(dictionary, 'end.');
      expect(ends.length).toBe(11);
      for (const word of [...ends, 'tool.more']) {
        const label = fill(said(dictionary, word), { period: 'OT12' });
        for (const width of WIDTHS) {
          expect(wordsFit(label, toolText(width), caps('actionSecondary')), label).toBe(true);
          expect(
            linesOf(label, toolText(width), caps('actionSecondary')),
            `${label} @${width}`,
          ).toBeLessThanOrEqual(layout.padToolLines);
        }
      }
    },
  );
});

describe('the sheets', () => {
  /** Every row's words with its fills at their longest, in the language. */
  const rowsOf = (dictionary: Dictionary) => {
    const vars = {
      team: TEAM,
      who: PLAYER,
      class: said(dictionary, 'class.yellow'),
      what: said(dictionary, 'piece.stroke'),
      minutes: '10',
    };
    return [
      ...['sheet.', 'reason.', 'class.', 'goalKind.', 'piece.', 'outcome.', 'more.'].flatMap(
        (prefix) => wordsUnder(dictionary, prefix),
      ),
    ].map((word) => fill(said(dictionary, word), vars));
  };

  it.each(LANGUAGES)(
    '%s: every row, class, reason and outcome in two lines, no word broken',
    (_lang, dictionary: Dictionary) => {
      const rows = rowsOf(dictionary);
      expect(rows.length).toBeGreaterThan(70);
      for (const row of rows)
        for (const width of WIDTHS) {
          expect(wordsFit(row, rowText(width), rowWidth), `${row} @${width}`).toBe(true);
          expect(linesOf(row, rowText(width), rowWidth), `${row} @${width}`).toBeLessThanOrEqual(2);
        }
    },
  );

  it('the full sheet: each of the sixteen players takes one line, a name of 24 characters too', () => {
    expect(HOME.members).toHaveLength(16);
    const players = HOME.members.map(({ fullName }, at) => `#${at + 1} ${fullName}`);
    for (const row of [...players, PLAYER])
      expect(linesOf(row, rowText(320), rowWidth), row).toBe(1);
  });

  it.each(LANGUAGES)(
    '%s: a row’s note takes at most two lines under it',
    (_lang, dictionary: Dictionary) => {
      for (const word of ['sheet.escalated', 'sheet.endAgain', 'sheet.addsNoGoal'])
        expect(linesOf(said(dictionary, word), rowText(320), noteWidth), word).toBeLessThanOrEqual(
          2,
        );
      expect(
        linesOf(fill(said(dictionary, 'sheet.endFirst'), { who: '#99' }), rowText(320), noteWidth),
      ).toBe(1);
    },
  );

  it.each(LANGUAGES)(
    '%s: Adjust clock: its title, Done, the four steppers in a row and the floor line in two',
    (_lang, dictionary: Dictionary) => {
      const sheet = (width: number) => width - 2 * space.md;
      expect(
        linesOf(said(dictionary, 'correct.title'), sheet(320), (text) =>
          barlow700.width(text.toUpperCase(), typeScale.title.fontSize),
        ),
      ).toBe(1);
      said(dictionary, 'correct.set');
      // A quarter of the row less the gaps, the row's own padding and border.
      const stepper = (sheet(320) - 3 * space.sm) / 4 - 2 * layout.iconBorder;
      for (const step of ['back60', 'back10', 'fwd10', 'fwd60'])
        expect(rowWidth(said(dictionary, `correct.${step}`)), step).toBeLessThanOrEqual(stepper);
      const floor = said(dictionary, 'correct.floor');
      expect(floor).toContain('{time}');
      expect(
        linesOf(floor.replace('{time}', '14:59'), sheet(320), statusWidth),
      ).toBeLessThanOrEqual(2);
    },
  );
});

describe('the last-tap line, History and Match details', () => {
  it.each(LANGUAGES)(
    '%s: every sentence breaks at no letter in the line beside Undo, however long its fills',
    (_lang, dictionary: Dictionary) => {
      const vars = {
        team: TEAM,
        who: ` · ${PLAYER}`,
        at: ' 14:59',
        side: TEAM,
        kind: said(dictionary, 'goalKind.pc'),
        piece: said(dictionary, 'piece.pc'),
        class: said(dictionary, 'class.yellow'),
        outcome: said(dictionary, 'outcome.post'),
        end: said(dictionary, 'end.fullTime'),
        ending: said(dictionary, 'ending.disqualified'),
        how: said(dictionary, 'settled.organiser'),
        what: said(dictionary, 'last.start'),
      };
      const words = [
        ...wordsUnder(dictionary, 'last.'),
        ...wordsUnder(dictionary, 'ending.'),
        ...wordsUnder(dictionary, 'settled.'),
        'start.ask',
        'hint',
      ];
      const room = column(320) - 96;
      for (const word of words) {
        const text = fill(said(dictionary, word), vars);
        expect(wordsFit(text, room, lineWidth), text).toBe(true);
      }
    },
  );

  it.each(LANGUAGES)(
    '%s: every rule’s label is whole in the 112 dp column and its value whole beside it',
    (_lang, dictionary: Dictionary) => {
      const classes = orderedClasses(HOCKEY, HOCKEY.module.configSchema.parse({}));
      expect(classes).toEqual(['green', 'yellow', 'red']);
      const labels = [
        ...['format', 'overtime', 'shootout', 'suspensions'].map((word) =>
          said(dictionary, `rules.${word}`),
        ),
        ...classes.map((each) =>
          fill(said(dictionary, 'rules.class'), { class: said(dictionary, `class.${each}`) }),
        ),
      ];
      expect(layout.padRuleLabelMax).toBe(112);
      for (const label of labels) expect(wordsFit(label, 112, bodyWidth), label).toBe(true);
      const values = [
        'periods',
        'minutes',
        'suddenDeath',
        'shootoutAttempts.one',
        'shootoutAttempts.other',
        'restOfMatch',
        'none',
      ].map((word) => fill(said(dictionary, `rules.${word}`), { count: '4', minutes: '15' }));
      const room = column(320) - 112 - space.md;
      for (const value of values) {
        expect(wordsFit(value, room, bodyWidth), value).toBe(true);
        expect(linesOf(value, room, bodyWidth), value).toBeLessThanOrEqual(2);
      }
    },
  );
});

describe('every scoring.hockey key', () => {
  // Heard, never drawn: a width says nothing of them.
  const HEARD = [
    'tallySaid',
    'clock.said',
    'hold.name',
    'mark.said',
    'mark.saidLeft',
    'mark.more',
    ...['goal', 'suspension', 'corner', 'scored', 'missed'].map((word) => `column.${word}Said`),
  ];
  // Ice hockey's short marks: field hockey's classes all have a colour, and an organiser's is drawn by its key.
  const NOT_DRAWN = ['minutes', 'misconduct', 'game_misconduct', 'match'].map(
    (word) => `mark.${word}`,
  );

  it('is measured above, or is heard and not drawn', () => {
    const keys = wordsUnder(en, '');
    expect(keys.length).toBeGreaterThan(160);
    const owned = [...HEARD, ...NOT_DRAWN];
    for (const word of owned) expect(keys, word).toContain(word);
    expect(keys.filter((word) => !read.has(HOCKEY_PREFIX + word) && !owned.includes(word))).toEqual(
      [],
    );
  });
});
