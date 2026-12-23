import { type BoardTier, goalHeight, TAG_HEIGHT, TIER_FACES } from '@/ui/theme/columnBoard';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';

/**
 * Carrom's board (S2-9 design §6.1): the bar, then the two columns, each a name, the Break row and the square. Its two
 * tiers are the clock hero's (`columnBoard.ts`), whose sums count a clock and marks carrom has not; these are its own.
 * carromFit.test.ts writes them out.
 */

/** The bar: the place over the format, its padding, and the lime hairline under it. */
export const CARROM_BAR_HEIGHT =
  2 * space.sm +
  typeScale.panelTitle.lineHeight +
  typeScale.diagSection.lineHeight +
  layout.clockHairline;

/** The square's least: the shared tier's, and the line the games won take in it. */
const squareHeight = (tier: BoardTier): number =>
  goalHeight(tier) + typeScale.boardScore.lineHeight;

/** The least height the board holds in at a tier: the bar and its gap over a column of its least square. */
export function carromHeight(tier: BoardTier): number {
  const { nameLines, gap } = TIER_FACES[tier];
  const name = nameLines * typeScale.matchName.lineHeight;
  const column = 2 * space.sm + layout.padSideBar + name + TAG_HEIGHT + squareHeight(tier);
  return CARROM_BAR_HEIGHT + space.sm + column + 2 * gap;
}

/** The compact threshold: a board under it sets the names on one line and lets the squares shrink. */
export const CARROM_FULL_HEIGHT = carromHeight('full');

/** The tier a board laid out `height` tall takes. */
export const carromTier = (height: number): BoardTier =>
  height < CARROM_FULL_HEIGHT ? 'compact' : 'full';
