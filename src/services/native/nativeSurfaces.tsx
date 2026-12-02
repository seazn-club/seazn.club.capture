import { useEffect, useState, type ComponentType } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { Logger } from '@/services/logger';
import type { Surfaces } from '@/services/surfaces';

/** The engine module's native preview view (Task 39); it fills its parent, the camera box. */
export type PreviewView = ComponentType<{ style?: StyleProp<ViewStyle> }>;

/**
 * Where the native packages come from. Each is loaded on first draw, not at
 * launch (m3): a native half that throws on import when the binary lacks it
 * would, with a static import here, take the whole app down at boot instead of
 * one surface.
 */
export type SurfacePackages = {
  /** The engine module's view, or null where the module is not in the binary (no failure). */
  readonly preview: () => Promise<PreviewView | null>;
};

/**
 * Task 39: the engine module's default view, behind the optional-module check the engine itself is
 * chosen by (`requireOptionalNativeModule`, CD23): null on iOS in S1, in Expo Go and on web. `expo`
 * comes in on first draw (m3).
 */
async function installedPreview(): Promise<PreviewView | null> {
  const { requireNativeView, requireOptionalNativeModule } = await import('expo');
  if (requireOptionalNativeModule('CaptureEngine') === null) return null;
  return requireNativeView<{ style?: StyleProp<ViewStyle> }>('CaptureEngine');
}

const INSTALLED: SurfacePackages = {
  preview: installedPreview,
};

/** A package loaded at most once: `undefined` while loading, `null` if it is missing. */
type Lazy<T> = {
  readonly current: () => T | null | undefined;
  readonly load: () => Promise<T | null>;
};

function lazyPackage<T>(load: () => Promise<T>, onMissing: () => void): Lazy<T> {
  let settled: T | null | undefined;
  let loading: Promise<T | null> | null = null;
  const missing = (): null => {
    onMissing();
    return (settled = null);
  };
  return {
    current: () => settled,
    // `Promise.resolve().then(load)`: a loader that throws synchronously is missing too.
    load: () =>
      (loading ??= Promise.resolve()
        .then(load)
        .then((value) => (settled = value), missing)),
  };
}

function usePackage<T>(lazy: Lazy<T>): T | null | undefined {
  const [value, setValue] = useState(lazy.current);
  useEffect(() => {
    // After an unmount this set is a no-op (React 18+), so it needs no guard.
    void lazy.load().then((loaded) => setValue(() => loaded));
  }, [lazy]);
  return value;
}

/** The surfaces port on a phone. `surface.unavailable` is logged once per missing package. */
export function createNativeSurfaces(deps: {
  readonly logger: Logger;
  readonly packages?: SurfacePackages;
}): Surfaces {
  const { logger } = deps;
  const packages = deps.packages ?? INSTALLED;
  const preview = lazyPackage(packages.preview, () =>
    logger.warn('surface.unavailable', { kind: 'preview' }),
  );

  /** The engine's native preview (spec §3 Bridge, carry 9); an empty stage while loading or absent. */
  function NativePreview() {
    const Preview = usePackage(preview);
    if (!Preview) return <View style={styles.fill} />;
    return <Preview style={styles.fill} />;
  }

  return { Preview: NativePreview };
}

const styles = StyleSheet.create({
  // RN 0.86 types only `absoluteFill`; `absoluteFillObject` is gone (carry 6).
  fill: { ...StyleSheet.absoluteFill },
});
