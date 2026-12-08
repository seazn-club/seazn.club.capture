import { describe, expect, it } from 'vitest';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { LANGUAGES, WIDTHS, barlow600, column } from '@/ui/theme/cricketFit.testkit';
import { linesOf } from '../../../test/textFit';

// The Undo countdown (owner, 2026-12-08) in four languages. The kit's button keeps the width its resting word gives it,
// so the sentence beside it never moves: the countdown, drawn over it with no arrow, must fit that width on one line.
// Cricket's key is a third of the row: two lines at most, no word broken.

const caps = (text: string) =>
  barlow600.width(text, typeScale.actionSecondary.fontSize) +
  typeScale.actionSecondary.letterSpacing * [...text].length;

/** As drawn: the word in caps, the seconds' "s" small. */
const countdown = (template: string) =>
  template.replace('{seconds}', '3').toUpperCase().replace('3S)', '3s)');

/** The kit's resting button: `UndoButton`'s border, padding, arrow, gap and word, at least `padUndoMinWidth`. */
const resting = (word: string) =>
  Math.max(
    layout.padUndoMinWidth,
    2 * layout.iconBorder +
      2 * space.md +
      layout.padUndoHead +
      layout.padUndoBody +
      space.sm +
      caps(word.toUpperCase()),
  );

describe.each(LANGUAGES)('the Undo countdown, %s', (_, dictionary) => {
  const word = String(dictionary['scoring.pad.undo']);
  const shown = countdown(String(dictionary['scoring.pad.undoIn']));

  it('fits one line inside the kit’s resting button', () => {
    expect(shown).toContain('(3s)');
    expect(caps(shown)).toBeLessThanOrEqual(resting(word) - 2 * layout.iconBorder - 2 * space.xs);
  });

  it.each(WIDTHS)('fits cricket’s key at %i dp on two lines at most', (width) => {
    const room = (column(width) - 2 * space.sm) / 3 - 2 * space.xs - 2 * layout.iconBorderOn;
    expect(linesOf(shown, room, caps)).toBeLessThanOrEqual(2);
    for (const word of shown.split(' ')) expect(caps(word), word).toBeLessThanOrEqual(room);
  });
});
