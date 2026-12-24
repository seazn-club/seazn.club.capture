import { memo, useCallback } from 'react';
import { useJustShown } from '@/hooks/usePadSheetParts';
import { useBackLabel } from '@/hooks/useScoringOrigin';
import { GhostButton } from '@/ui/components/GhostButton';

/**
 * The way off a sheet that stands over the whole pad with no Cancel of its own: the reconnect question, badminton's
 * ending prompt and cricket's over-end sheet. They cover the top bar's Back, and an iPhone has no system Back (iPhone
 * design §5.5a). It does what Back does, and is named as Back is ("Home", or "Back to Court 1"): the sheet is up again on
 * the return. Quiet in the bounce window of the sheet appearing: these sheets come up under a thumb that is still
 * scoring.
 */
export const SheetLeave = memo(function SheetLeave({ onLeave }: { readonly onLeave: () => void }) {
  const label = useBackLabel();
  const justShown = useJustShown('leave');
  const press = useCallback(() => {
    if (!justShown()) onLeave();
  }, [justShown, onLeave]);
  return <GhostButton label={label} onPress={press} />;
});
