import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { selectBroadcastMayBeHeld } from '@/hooks/engineSelectors';
import { lastLanguage } from '@/hooks/lastLanguage';
import type { Ports } from '@/hooks/usePorts';
import { pickLanguage, type Lang } from '@/i18n/language';
import { createTranslator, type Translator } from '@/i18n/translate';
import { ErrorBoundary } from '@/ui/components/ErrorBoundary';
import { ShellFrame } from '@/ui/components/ShellFrame';

type Props = {
  readonly ports: Ports;
  /** Shows what broke, for a developer: the root passes `__DEV__`. */
  readonly details?: boolean;
  readonly children: ReactNode;
};

/**
 * What still stands, as the engine reports it now, not as it was at the crash: native goes on under the crash screen,
 * so a paired phone may go on air there (A2), or a broadcast end. It is mounted only while the screen is up, and draws
 * again only when the answer turns.
 */
function CrashNote({ engine, t }: { engine: Ports['engine']; t: Translator['t'] }): string {
  const mayBeLive = useSyncExternalStore(engine.subscribe, () =>
    selectBroadcastMayBeHeld(engine.getSnapshot()),
  );
  return t(mayBeLive ? 'crash.mayBeLive' : 'crash.scoresSaved');
}

/**
 * One part of what a crash sets off. A throw here would leave the boundary for the one above it, so the operator would
 * have no crash screen, and the parts after it would not run. The logger may be what threw, so nobody is told.
 */
function attempt(part: () => void): void {
  try {
    part();
  } catch {
    // The crash screen, and the other parts, matter more than this one.
  }
}

/**
 * The root's error boundary (final review M4). A render crash outside the
 * preview's own boundary takes the whole shell down, LIVE plate and Stop with
 * it, while native goes on publishing (AGENTS §2). So the crash is recorded,
 * the copy says what still stands, and Try again remounts the shell, whose
 * reopen gate lands on the viewfinder again while on air.
 *
 * What still stands is the broadcast while the engine holds one, and the scores
 * otherwise: a pad shows a tap only once it is in its match's file
 * (`scoringRunner.ts`, `dispatch`), so the crash loses no tap it had shown.
 *
 * The ports live outside this boundary and outlive the remount, but Expo
 * Router's root Stack does not: it starts again at Home. So Try again tells the
 * navigation port first (final fix round 2, I-A); otherwise the gate's
 * `go('stream')` would see a cached `stream` and do nothing.
 *
 * It sits outside the language provider, which may be what crashed, so it
 * reads the language the provider last resolved (P1), falling back to the
 * phone's, with no storage read on the crash path.
 *
 * It sits outside the app's safe-area provider too, so the message has a
 * `ShellFrame` of its own to clear the status bar and the cut-out: its native
 * view measures from Expo Router's provider, above the root layout, or from
 * itself with none (react-native-safe-area-context 5.11.1, `SafeAreaView.kt`,
 * `findProvider`).
 */
export function RootBoundary({ ports, details = false, children }: Props) {
  const phone = useCallback(
    () => pickLanguage(null, ports.deviceLanguages),
    [ports.deviceLanguages],
  );
  const [lang, setLang] = useState<Lang>(phone);
  const { t } = useMemo(() => createTranslator(lang), [lang]);
  // The splash first (R15); the message never reaches the record: it may carry anything.
  const onCatch = useCallback(() => {
    attempt(() => ports.splash.hide());
    attempt(() => ports.logger.error('ui.crash'));
    // P1: the operator's language, else the phone's. Read now, not at mount: it may have changed since.
    setLang(lastLanguage() ?? phone());
  }, [ports, phone]);
  const onRetry = useCallback(() => ports.navigation.restart(), [ports]);
  return (
    <ErrorBoundary
      onRetry={onRetry}
      label={t('crash.heading')}
      note={<CrashNote engine={ports.engine} t={t} />}
      retryLabel={t('panel.tryAgain')}
      onCatch={onCatch}
      frame={ShellFrame}
      details={details}
    >
      {children}
    </ErrorBoundary>
  );
}
