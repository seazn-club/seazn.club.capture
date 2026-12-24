import { useEffect } from 'react';
import { usePorts } from '@/hooks/usePorts';

/**
 * Whether the Live Stream routes may be drawn (iPhone design §5.2): false on a phone with no capture engine, which then
 * goes Home. Through the navigation port, never a `<Redirect>`, which would move the router behind the port's back.
 * Forced, because a route reached outside the port leaves it saying `home`, and a plain `go` would then do nothing and
 * leave the screen blank.
 */
export function useStreamGuard(): boolean {
  const { capabilities, navigation } = usePorts();
  const offered = capabilities.liveStream;
  useEffect(() => {
    if (!offered) navigation.go('home', 'force');
  }, [offered, navigation]);
  return offered;
}
