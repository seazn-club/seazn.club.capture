import { describe, expect, it } from 'vitest';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';
import { linesOf } from '../../../test/textFit';
import {
  bodyOf,
  controlWidth,
  fill,
  LANGUAGES,
  THIRTY,
  WIDTHS,
  type Dictionary,
} from './cricketFit.testkit';

// The over-end sheet's height (`CricketStandingSheet`; iPhone design §5.5a): it is 90% of the window at most, its list of
// bowlers is what gives, and Leave took 48 dp and a gap of it. Measured at the smallest window the cricket fit tests
// cover, 320 × 568, with every button the sheet can have. Its words are the keys' file's to sweep; here only their lines
// count. Built from the tokens and the fonts, not read from the component: what a phone draws is the device check's.

const SMALLEST = 568;
const SHEET = Math.floor(0.9 * SMALLEST);
/** A bowler's row with figures or a reason under the name: one line each, and the border. */
const ROW = Math.max(
  layout.touch,
  typeScale.controlInk.lineHeight + typeScale.metricUnit.lineHeight + 2 * layout.iconBorder,
);
/** As long as a court's name may be (capture-descriptor.v1 `court.name`, 80 characters). */
const LONGEST_COURT =
  'Sports Centre Hall B Court 3 Sports Centre Hall B Court 3 Sports Centre Hall B C';

const inner = (width: number) => width - 2 * space.md;
const ghostText = (width: number) => inner(width) - 2 * space.md - 2 * layout.iconBorder;
const ghostHeight = (lines: number) =>
  Math.max(layout.touch, lines * typeScale.control.lineHeight + 2 * layout.iconBorder);

/** Padding, the title (one line, the keys' file holds it to that), the body, Leave, Players and More, Undo, five gaps. */
function fixedParts(dictionary: Dictionary, width: number, leave: string): number {
  const body = Math.max(
    linesOf(
      fill(dictionary['scoring.cricket.bowling.body'] ?? '', { team: THIRTY }),
      inner(width),
      bodyOf,
    ),
    linesOf(dictionary['scoring.cricket.bowling.none'] ?? '', inner(width), bodyOf),
  );
  return (
    2 * space.md +
    typeScale.title.lineHeight +
    body * typeScale.body.lineHeight +
    ghostHeight(linesOf(leave, ghostText(width), controlWidth)) +
    layout.touch +
    layout.touch +
    5 * space.sm
  );
}
/** What is left for the list, the least over the languages and widths. */
const listRoom = (leaveOf: (dictionary: Dictionary) => string): number =>
  Math.min(
    ...LANGUAGES.flatMap(([, dictionary]) =>
      WIDTHS.map((width) => SHEET - fixedParts(dictionary, width, leaveOf(dictionary))),
    ),
  );
const rowsIn = (room: number) => Math.floor((room + space.sm) / (ROW + space.sm));

describe('the over-end sheet at 568 tall, in four languages', () => {
  it('is 511 at most, and a bowler’s row 48', () => {
    expect([SHEET, ROW]).toEqual([511, 48]);
  });

  it('leaves the bowlers 222 dp, four whole rows, over Leave named Home', () => {
    const room = listRoom((dictionary) => dictionary['stream.home'] ?? '');
    expect(room).toBe(222);
    expect(rowsIn(room)).toBe(4);
  });

  it('leaves them 214 dp, three whole rows, with Leave naming the longest court, three lines', () => {
    const room = listRoom((dictionary) =>
      fill(dictionary['matchday.backTo'] ?? '', { court: LONGEST_COURT }),
    );
    expect(room).toBe(214);
    expect(rowsIn(room)).toBeGreaterThanOrEqual(1);
    expect(rowsIn(room)).toBe(3);
  });
});
