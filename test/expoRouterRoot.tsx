import { createContext, use, useCallback, useState, type ReactNode } from 'react';
import {
  ImperativeRoutingQueueBridge,
  RoutingQueueApiContext,
  RoutingQueueProvider,
} from 'expo-router/build/global-state/routingQueueContext';
import type { QueuedRoutingIntent } from 'expo-router/build/global-state/routingQueue';
import { RoutingQueueDrainer } from 'expo-router/build/global-state/RoutingQueueDrainer';
import { useRouterActions } from 'expo-router/build/global-state/useRouterActions';
import { HomeScreen } from '@/ui/screens/HomeScreen';
import { Text } from '@/ui/components/Text';

/**
 * Expo Router's root as `app/_layout.tsx` meets it, for a test that mounts the layout itself: `vi.mock('expo-router')`
 * with this file. The navigation queue, the bridge that binds the imperative `router` and the drain are the installed
 * package's own (58.0.32), in the order `BaseNavigationContainer.js:324-357` mounts them; only the navigator is by hand,
 * a stack of paths, since the real one draws native screens. So what a second root does to the first's router here is
 * what it does on the phone.
 */
export { router } from 'expo-router/build/imperative-api';
export const useRouter = useRouterActions;

const Paths = createContext<readonly string[]>(['/']);

export function usePathname(): string {
  return use(Paths).at(-1) ?? '/';
}

/** SDK 58 seeds the whole navigation state before the first render, so the root's always has a key. */
export const useRootNavigationState = () => ({ key: 'root' });

/** Set, every screen of every root throws as it is next drawn: a crash inside the shell. A test resets it. */
export const screens = { broken: false };

export function Stack() {
  const path = usePathname();
  if (screens.broken) throw new Error('the screen broke');
  return path === '/' ? <HomeScreen /> : <Text variant="body">{`at ${path}`}</Text>;
}

/** One activity's React root: what `ExpoRoot` puts round the layout. */
export function ExpoRootDouble({ children }: { children: ReactNode }) {
  return (
    <RoutingQueueProvider>
      <Container>{children}</Container>
    </RoutingQueueProvider>
  );
}

function Container({ children }: { children: ReactNode }) {
  const queue = use(RoutingQueueApiContext);
  if (queue === undefined) throw new Error('no routing queue');
  const [paths, setPaths] = useState<readonly string[]>(['/']);
  const processIntent = useCallback((intent: QueuedRoutingIntent) => {
    if (intent.type !== 'NAVIGATE_TO_HREF') return setPaths((stack) => stack.slice(0, -1));
    const { href, options } = intent.payload;
    setPaths((stack) => [...(options.event === 'PUSH' ? stack : stack.slice(0, -1)), href]);
  }, []);
  return (
    <Paths value={paths}>
      {children}
      <ImperativeRoutingQueueBridge
        enqueue={queue.enqueue}
        setTransitionMode={queue.setTransitionMode}
      />
      <RoutingQueueDrainer processIntent={processIntent} />
    </Paths>
  );
}
