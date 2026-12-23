import { describe, expect, it } from 'vitest';
import { HOCKEY } from '@/domain/scoring/hockeyFacts';
import { orderedClasses } from '@/domain/scoring/periodEngine';
import en from '@/i18n/en.json';
import {
  BOARD_FULL_HEIGHT,
  clockBarHeight,
  columnHeight,
  DEVICE_ADVANCE,
  goalHeight,
  headHeight,
  MARKS_HEIGHT,
  TAG_HEIGHT,
  smallLabelFit,
  SMALL_WORD_WIDTH,
  TIER_FACES,
} from '@/ui/theme/columnBoard';
import {
  LANGUAGES,
  PLAYER,
  WIDTHS,
  barlow600,
  barlow700,
  cell,
  clockWordsFit,
  column,
  columnWordsFit,
  markWidth,
  reader,
  rowText,
  rowWidth,
  rulesFit,
  sentencesFit,
  sheetWordsFit,
  tabular,
  teamText,
  toolText,
  toolWordsFit,
  type Dictionary,
} from '@/ui/theme/periodFit.testkit';
import { layout, space } from '@/ui/theme/tokens';
import { maxFontScale, typeScale } from '@/ui/theme/type';
import { HOME } from '../../../test/hockeyLedger';
import { linesOf } from '../../../test/textFit';

// The field hockey pad's fit (S2-8 plan Task 8; design §6.7), portrait, at 320 (the narrowest the pads are held to) and
// 360 dp in four languages, on footballFit.test.ts's pattern: the rooms, the widths and the cases both hockeys have are
// `periodFit.testkit`'s. A string that does not fit is shortened in the dictionary, never set smaller. Whether real text
// stays inside is the device check's.

const words = reader('scoring.hockey.');
const { said } = words;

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

  clockWordsFit(words, '11 v 10');
});

describe('a team’s column', () => {
  columnWordsFit(words);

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

  it('a two-figure number, ten minutes and “+9” take one line, 18 dp, at 320', () => {
    expect(TAG_HEIGHT).toBe(18);
    expect(layout.padCardHeight).toBeLessThanOrEqual(TAG_HEIGHT);
    expect(beside('10:00', '+9') + markWidth('#99')).toBeLessThanOrEqual(teamText(320));
  });

  // The phone round's F1: Android cuts a descender on a line shorter than the face asks for. The room is fixed, so the text
  // in it does not grow with the phone's setting either.
  it('its line is as tall as the face asks, a g’s tail too, at any text size the phone is set to', () => {
    expect(barlow700.lineEm * typeScale.mark.fontSize).toBeLessThanOrEqual(TAG_HEIGHT);
    expect(barlow700.lineEm * typeScale.periodScore.fontSize).toBeGreaterThan(MARKS_HEIGHT);
    expect(maxFontScale.mark).toBe(1);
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
      const head = headHeight(tier) - MARKS_HEIGHT + 2 * TAG_HEIGHT;
      const frame = 2 * space.sm + layout.padSideBar + head + goalHeight(tier);
      const play = frame + 2 * gap + layout.touch;
      expect(columnHeight(tier) - play).toBe({ full: 4, compact: 0 }[tier]);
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
  toolWordsFit(words);
});

describe('the sheets', () => {
  sheetWordsFit(words, { classes: ['class.yellow'], what: 'piece.stroke' });

  it('the full sheet: each of the sixteen players takes one line, a name of 24 characters too', () => {
    expect(HOME.members).toHaveLength(16);
    const players = HOME.members.map(({ fullName }, at) => `#${at + 1} ${fullName}`);
    for (const row of [...players, PLAYER])
      expect(linesOf(row, rowText(320), rowWidth), row).toBe(1);
  });
});

describe('the last-tap line, History and Match details', () => {
  sentencesFit(words, { kind: 'goalKind.pc', piece: 'piece.pc', class: 'class.yellow' });
  rulesFit(words, ['green', 'yellow', 'red']);

  it('the rules list the classes the engine’s own config has', () => {
    expect(orderedClasses(HOCKEY, HOCKEY.module.configSchema.parse({}))).toEqual([
      'green',
      'yellow',
      'red',
    ]);
  });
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
    const keys = words.under(en, '');
    expect(keys.length).toBeGreaterThan(160);
    const owned = [...HEARD, ...NOT_DRAWN];
    for (const word of owned) expect(keys, word).toContain(word);
    expect(keys.filter((word) => !words.read.has(word) && !owned.includes(word))).toEqual([]);
  });
});
