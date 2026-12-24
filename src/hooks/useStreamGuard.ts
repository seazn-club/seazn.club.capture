import { useEffect } from 'react';
import { usePorts } from '@/hooks/usePorts';

/**
 * Whether the Live Stream routes may be drawn (iPhone design §5.2): false on a phone with no capture engine, which then
 * goes Home. Through the navigation port, never a `<Redirect>`, which would move the router behind the port's back.
 */
export function useStreamGuard(): boolean {
  const { capabilities, navigation } = usePorts();
  const offered = capabilities.liveStream;
  useEffect(() => {
    if (!offered) navigation.go('home');
  }, [offered, navigation]);
  return offered;
}
