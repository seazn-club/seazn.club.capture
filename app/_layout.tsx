import { Stack, usePathname, useRootNavigationState, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState, type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createNativePorts } from '@/hooks/nativePorts';
import { useAppFonts } from '@/hooks/useAppFonts';
import { useEngineFollow } from '@/hooks/useEngineFollow';
import { useIncomingLink } from '@/hooks/useIncomingLink';
import { useEngineSync } from '@/hooks/useEngineSync';
import { useLanded } from '@/hooks/useLanded';
import { LanguageProvider } from '@/hooks/useLanguage';
import { routeTarget, useOrientationGate } from '@/hooks/useOrientationGate';
import { PortsProvider, usePorts, type Ports } from '@/hooks/usePorts';
import { useProtectCode } from '@/hooks/useProtectCode';
import { useReopenGate } from '@/hooks/useReopenGate';
import { useScoringBackground } from '@/hooks/useScoringBackground';
import { BootFailure } from '@/ui/components/BootFailure';
import { OrientationGate } from '@/ui/components/OrientationGate';
import { RootBoundary } from '@/ui/components/RootBoundary';
import { ShellFrame } from '@/ui/components/ShellFrame';
import { FEATURES } from '@/ui/features';

// The splash holds until the shell knows where to land: no spinner (AGENTS §6).
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // This root's own router: the shared imperative one goes dead when Android relaunches the activity (createNativePorts).
  const router = useRouter();
  // P10: Send record's switch reaches the ports here; off, no upload credential is stored.
  const [ports] = useState(() => createNativePorts({ recordSend: FEATURES.recordSend, router }));
  // The next root must know whether it replaces this one, whatever this one is showing: a crash screen is still up.
  useEffect(() => () => ports.incomingLink.end(), [ports]);
  const fonts = useAppFonts();
  if (fonts === 'loading') return null;
  // A crash lifts the splash (R15), is recorded, and offers Try again (M4); only a developer build shows what broke.
  return (
    <RootBoundary ports={ports} details={__DEV__}>
      <ShellProviders ports={ports}>
        {fonts === 'failed' ? <BootFailureShown /> : <Shell />}
      </ShellProviders>
    </RootBoundary>
  );
}

/** Kept beside the layout: app/ may import safe-area-context, src/ui may not. */
function ShellProviders({ ports, children }: { ports: Ports; children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <PortsProvider ports={ports}>
        <LanguageProvider>{children}</LanguageProvider>
      </PortsProvider>
    </SafeAreaProvider>
  );
}

function Shell() {
  // Expo Router refuses navigation before the root navigator has mounted.
  const navigatorReady = useRootNavigationState()?.key !== undefined;
  // The gate decides where to land, then hides the splash (spec §4).
  const settled = useReopenGate(navigatorReady);
  // Native's word on the saved code, and the route rule (amendment, Process death and reopen).
  useEngineFollow();
  // Native's copy of the automatic switch and the language (amendment §2, P3).
  useEngineSync();
  useProtectCode();
  // Taps left in a match's queue go on being sent while nobody looks at the match (plan S2-1, ruling 29).
  useScoringBackground();
  // The one orientation controller (spec §5); its card covers the stack (R25).
  const path = usePathname();
  const { card } = useOrientationGate(routeTarget(path));
  const landed = useLanded(settled, path);
  return (
    <ShellFrame>
      {landed ? <IncomingLinks /> : null}
      <OrientationGate card={card}>
        <Stack screenOptions={{ headerShown: false, animation: 'none', gestureEnabled: false }} />
      </OrientationGate>
    </ShellFrame>
  );
}

/** Open in app (spec 2026-11-25): listens for tapped links once the app is where the gate sent it. */
function IncomingLinks() {
  useIncomingLink();
  return null;
}

function BootFailureShown() {
  const { splash } = usePorts();
  useEffect(() => splash.hide(), [splash]);
  return <BootFailure />;
}
