import { describe, expect, it } from 'vitest';
import { clockFloorLines } from '@/ui/theme/clockFloorRoom';
import {
  LANGUAGES,
  WIDTHS,
  column,
  statusWidth,
  type Dictionary,
} from '@/ui/theme/periodFit.testkit';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { linesOf } from '../../../test/textFit';

// Adjust clock's sheet (`ClockCorrectSheet`), shared by every sport with a match clock: the room it keeps for its floor
// line, and its height with that room always there. Text at the phone's own font size, as every fit test's.

/** Each sport's floor line with the longest time it can name. */
const FLOORS = [
  ['scoring.football.correct.floor', '{minute}', "90+12'"],
  ['scoring.hockey.correct.floor', '{time}', '120:00'],
  ['scoring.iceHockey.correct.floor', '{time}', '20:00'],
] as const;

describe('Adjust clock’s sheet', () => {
  it('keeps two lines at the phone’s own font size, and more on one with larger text', () => {
    expect([0.85, 1, 1.1, 1.15, 1.3, 1.5, 1.8, 2].map(clockFloorLines)).toEqual([
      2, 2, 3, 3, 3, 4, 4, 5,
    ]);
  });

  it.each(LANGUAGES)(
    '%s: the floor line is never taller than the room kept for it, in each sport and at each font size',
    (_lang, dictionary: Dictionary) => {
      for (const [key, slot, time] of FLOORS) {
        const template = dictionary[key] ?? '';
        expect(template, key).toContain(slot);
        const text = template.replace(slot, time);
        // The sheet's text is as wide as the pad's column: the screen less its padding.
        for (const width of WIDTHS)
          for (const scale of [1, 1.1, 1.15, 1.3, 1.5, 1.8, 2])
            expect(
              linesOf(text, column(width) / scale, statusWidth),
              `${key} @${width} x${scale}`,
            ).toBeLessThanOrEqual(clockFloorLines(scale));
      }
    },
  );

  it('stands whole in the shortest window, 560 dp, with the floor line’s room always in it', () => {
    const parts = [
      typeScale.title.lineHeight,
      typeScale.tally.lineHeight,
      layout.touch, // the steppers
      clockFloorLines(1) * typeScale.status.lineHeight,
      56, // Done
      layout.touch, // Cancel
    ];
    const height = 2 * space.md + parts.reduce((sum, part) => sum + part, 0) + 5 * space.sm;
    expect(height).toBe(339);
    expect(height).toBeLessThanOrEqual(560);
  });
});
