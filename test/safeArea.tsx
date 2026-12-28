import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import type { Edge } from 'react-native-safe-area-context';

/**
 * `react-native-safe-area-context` for a test that draws `ShellFrame`: its web build wants a provider the phone's native
 * view does without. The frame says which edges it keeps clear; how much room that is only a phone can show.
 */
export function SafeAreaProvider({ children }: { children: ReactNode }) {
  return children;
}

type SafeAreaViewProps = {
  readonly edges: readonly Edge[];
  readonly style?: StyleProp<ViewStyle>;
  readonly pointerEvents?: ViewProps['pointerEvents'];
  readonly children?: ReactNode;
};

export function SafeAreaView({ edges, style, pointerEvents, children }: SafeAreaViewProps) {
  const frame = {
    testID: 'safe-area',
    style,
    pointerEvents,
    dataSet: { edges: edges.join(' ') },
  } as ViewProps;
  return <View {...frame}>{children}</View>;
}
