import { useEffect, useState } from 'react';
import { usePorts } from '@/hooks/usePorts';

/**
 * True once the router has first shown where the reopen gate sent the app; `path` is Expo Router's. The gate's move is
 * queued, so for a moment Home is still up and about to go. A link heard in that moment would be taken by that Home,
 * which would leave with what it has to say about it ("Link not valid", "Unpair & open") unsaid.
 */
export function useLanded(settled: boolean, path: string): boolean {
  const { navigation } = usePorts();
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const sentHome = navigation.current() === 'home';
    if (settled && sentHome === (path === '/')) setLanded(true);
  }, [settled, path, navigation]);
  return landed;
}
