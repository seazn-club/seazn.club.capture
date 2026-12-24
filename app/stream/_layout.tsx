import { Stack } from 'expo-router';
import { useKeepAwake } from '@/hooks/useKeepAwake';
import { useStreamGuard } from '@/hooks/useStreamGuard';
import { TouchWake } from '@/ui/components/TouchWake';

const SCREEN_OPTIONS = { headerShown: false, animation: 'none', gestureEnabled: false } as const;

/**
 * Live Stream's own stack: S1's Settings (its Diagnostics card with it) lives here, so it stays reachable on air
 * (AGENTS §6) while leaving the mode does not. The screen stays on for as long as the engine holds a session, and
 * while paired and waiting it dims after 30 s with no touch anywhere in the route (D2 §4.5). On a phone that cannot
 * stream nothing here is drawn and the app goes Home (iPhone design §5.2).
 */
export default function StreamLayout() {
  const offered = useStreamGuard();
  useKeepAwake();
  if (!offered) return null;
  return (
    <TouchWake>
      <Stack screenOptions={SCREEN_OPTIONS} />
    </TouchWake>
  );
}
