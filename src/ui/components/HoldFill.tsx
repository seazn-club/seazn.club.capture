import { memo, useEffect } from 'react';
import { StyleSheet } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { HOLD_MS } from '@/hooks/useHold';
import { colour } from '@/ui/theme/tokens';

/**
 * The hold's progress, on the UI thread (AGENTS §8). Lime for Go live, cream
 * for Stop (D15): a fill is never red, which means only ON AIR.
 *
 * `ReduceMotion.Never`: this motion is the progress itself. Under the system
 * setting Reanimated 4.5.1 jumps a timing straight to its end
 * (src/animation/util.ts, `animation.current = animation.toValue`), so a full
 * fill would say "done" three seconds before the hold acts.
 * Once full it stays full until the finger lifts, which is when the hold acts
 * (owner, 2026-11-25, option A).
 */
const FILL = { duration: HOLD_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never };

export const HoldFill = memo(function HoldFill({
  holding,
  tone,
}: {
  holding: boolean;
  tone: 'go' | 'stop';
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    cancelAnimation(progress);
    progress.value = holding ? withTiming(1, FILL) : 0;
  }, [holding, progress]);
  const grown = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));
  return <Animated.View pointerEvents="none" style={[TONE[tone], grown]} />;
});

const styles = StyleSheet.create({
  // Edge to edge and scaled from the left, never a percent width: native takes a percent of the button's room inside its
  // padding, so a finished hold stopped about 90% across (React Native 0.88.1's Yoga, `AbsolutePercentAgainstInnerSize`).
  fill: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    opacity: 0.35,
    transformOrigin: 'left',
  },
  go: { backgroundColor: colour.lime },
  stop: { backgroundColor: colour.ink },
});

const TONE = { go: [styles.fill, styles.go], stop: [styles.fill, styles.stop] } as const;
