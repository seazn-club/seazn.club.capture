import {
  createContext,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { colour } from '@/ui/theme/tokens';

type Raise = (floor: string) => () => void;

/** With no frame around it (a component's own test, the crash screen) a sheet has nothing to tell. */
const RaiseContext = createContext<Raise>(() => () => undefined);
const FloorContext = createContext<string | null>(null);

/**
 * Which colour the system bar's room below the app is painted while a sheet stands on the bottom edge. The room is
 * outside every screen (`ShellFrame` keeps the app clear of it), so a sheet cannot paint it itself: on an iPhone each
 * one stopped 34 dp short of the edge, a strip of the board showing under it (2026-12-27).
 */
export function SheetFloorProvider({ children }: { children: ReactNode }) {
  const [floors, setFloors] = useState<readonly { readonly floor: string }[]>([]);
  const raise = useCallback<Raise>((floor) => {
    const entry = { floor };
    setFloors((up) => [...up, entry]);
    return () => setFloors((up) => up.filter((other) => other !== entry));
  }, []);
  const top = useMemo(() => floors.at(-1)?.floor ?? null, [floors]);
  return (
    <RaiseContext.Provider value={raise}>
      <FloorContext.Provider value={top}>{children}</FloorContext.Provider>
    </RaiseContext.Provider>
  );
}

/** The colour of the sheet that is up, the newest when there are two, or null with none. */
export const useSheetFloor = (): string | null => useContext(FloorContext);

/** Drawn inside a sheet, it draws nothing: while it is mounted, the room below the sheet has the sheet's colour. */
export const SheetFloor = memo(function SheetFloor({
  floor = colour.surface2,
}: {
  readonly floor?: string;
}) {
  const raise = useContext(RaiseContext);
  useLayoutEffect(() => raise(floor), [raise, floor]);
  return null;
});
