import {
  BOARD_BAR_HEIGHT,
  type BoardTier,
  goalHeight,
  KEYS_HEIGHT,
  TIER_FACES,
} from '@/ui/theme/columnBoard';
import { layout, space } from '@/ui/theme/tokens';
import { typeScale } from '@/ui/theme/type';

/**
 * The score pad's board for the engine's `generic` sport (S2-10 design §6.2): the bar, then the two columns, each a name,
 * the square that adds 1 and the row of keys. Its two tiers are the clock hero's (`columnBoard.ts`), whose sums count a
 * clock and marks this pad has not; these are its own. genericFit.test.ts writes them out.
 */

/** The least height the board holds in at a tier: the bar and its gap over a column of its least square and its keys. */
export function genericHeight(tier: BoardTier): number {
  const { nameLines, gap } = TIER_FACES[tier];
  const name = nameLines * typeScale.matchName.lineHeight;
  const column = 2 * space.sm + layout.padSideBar + name + goalHeight(tier) + KEYS_HEIGHT;
  return BOARD_BAR_HEIGHT + space.sm + column + 2 * gap;
}

/** The compact threshold: a board under it sets the names on one line and lets the squares shrink. */
export const GENERIC_FULL_HEIGHT = genericHeight('full');

/** The tier a board laid out `height` tall takes. */
export const genericTier = (height: number): BoardTier =>
  height < GENERIC_FULL_HEIGHT ? 'compact' : 'full';
