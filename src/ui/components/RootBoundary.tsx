import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { selectBroadcastHeld } from '@/hooks/engineSelectors';
import { lastLanguage } from '@/hooks/lastLanguage';
import type { Ports } from '@/hooks/usePorts';
import { pickLanguage, type Lang } from '@/i18n/language';
import { createTranslator } from '@/i18n/translate';
import { ErrorBoundary } from '@/ui/components/ErrorBoundary';
import { ShellFrame } from '@/ui/components/ShellFrame';

type Props = {
  readonly ports: Ports;
  /** Shows what broke, for a developer: the root passes `__DEV__`. */
  readonly details?: boolean;
  readonly children: ReactNode;
};

/**
 * Whether the engine holds a broadcast as the app crashes. The crash may be anywhere, the engine's snapshot included:
 * one that cannot be read counts as held, so an operator on air is always told of Stop.
 */
function broadcastMayBeLive(ports: Ports): boolean {
  try {
    return selectBroadcastHeld(ports.engine.getSnapshot());
  } catch {
    return true;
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
  const [mayBeLive, setMayBeLive] = useState(true);
  // The splash first (R15); the message never reaches the record: it may carry anything.
  const onCatch = useCallback(() => {
    ports.splash.hide();
    ports.logger.error('ui.crash');
    // P1: the operator's language, else the phone's. Read now, not at mount: it may have changed since.
    setLang(lastLanguage() ?? phone());
    setMayBeLive(broadcastMayBeLive(ports));
  }, [ports, phone]);
  const onRetry = useCallback(() => ports.navigation.restart(), [ports]);
  return (
    <ErrorBoundary
      onRetry={onRetry}
      label={t('crash.heading')}
      note={t(mayBeLive ? 'crash.mayBeLive' : 'crash.scoresSaved')}
      retryLabel={t('panel.tryAgain')}
      onCatch={onCatch}
      frame={ShellFrame}
      details={details}
    >
      {children}
    </ErrorBoundary>
  );
}
