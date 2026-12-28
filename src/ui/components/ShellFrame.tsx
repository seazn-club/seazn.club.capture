import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { SheetFloorProvider, useSheetFloor } from '@/ui/components/SheetFloor';
import { colour } from '@/ui/theme/tokens';

/**
 * The one UI file allowed to touch safe-area insets; screens stay inset-free
 * so they render on react-native-web in tests. All four edges: Android 16 is
 * edge-to-edge and the nav bar can sit on any side in landscape (found on a
 * OnePlus 10 Pro: text ran 28dp under it).
 */
const ALL_EDGES: readonly Edge[] = ['top', 'right', 'bottom', 'left'];
const SIDES: readonly Edge[] = ['right', 'left'];
const BOTTOM: readonly Edge[] = ['bottom'];

export function ShellFrame({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView style={styles.root} edges={ALL_EDGES}>
      <StatusBar style="light" />
      <SheetFloorProvider>
        {children}
        <FloorStrip />
      </SheetFloorProvider>
    </SafeAreaView>
  );
}

/**
 * The room under a sheet, in the sheet's colour, as wide as the sheet (`SheetFloor`). An empty `SafeAreaView` is as tall
 * as the bottom inset it keeps clear, so no number is read here; with no inset it has no height.
 */
function FloorStrip() {
  const floor = useSheetFloor();
  if (floor === null) return null;
  return (
    <SafeAreaView edges={SIDES} pointerEvents="none" style={styles.strip}>
      <View testID="sheet-floor" style={{ backgroundColor: floor }}>
        <SafeAreaView edges={BOTTOM} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colour.ground },
  strip: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
