import { useCallback, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { boardTier, clockHeroSize } from '@/ui/theme/columnBoard';
import { typeScale } from '@/ui/theme/type';

/** How a board of a clock hero over team columns is drawn: its tier, and the full tier's clock digits in dp. */
export type BoardFaces = { readonly compact: boolean; readonly heroSize: number };
const FIRST_FACES: BoardFaces = { compact: false, heroSize: typeScale.clockHero.fontSize };

/**
 * Whether the board is compact and how big the full tier's clock digits are, from the board's own size as laid out (full,
 * at the least size, until the phone lays it out). Set on layout only; the state keeps its object while neither moves.
 * `kept` is the height a sport's columns need beyond the shared sums (`columnBoard.ts`), the same for a whole match.
 */
export function useBoardFaces(kept = 0): [BoardFaces, (event: LayoutChangeEvent) => void] {
  const [faces, setFaces] = useState<BoardFaces>(FIRST_FACES);
  const measured = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height: laidOut } = event.nativeEvent.layout;
      const height = laidOut - kept;
      const compact = boardTier(height) === 'compact';
      const heroSize = compact ? FIRST_FACES.heroSize : clockHeroSize({ width, height });
      setFaces((was) =>
        was.compact === compact && was.heroSize === heroSize ? was : { compact, heroSize },
      );
    },
    [kept],
  );
  return [faces, measured];
}
