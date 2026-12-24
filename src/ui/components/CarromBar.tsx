import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/ui/components/Text';
import { colour, layout, radius, space } from '@/ui/theme/tokens';

type CarromBarProps = {
  /** "Game 2 · Board 3". */
  readonly place: string;
  /** "Best of 3 · First to 29". */
  readonly format: string;
};

/**
 * Where the match is, over the two squares (S2-9 design §6.1): the place large in the LED lime, the format under it, each
 * on one line, heard as one. It takes no press. The place shrinks before it is cut; carromFit.test.ts holds every one to
 * the line at its own size.
 */
export const CarromBar = memo(function CarromBar({ place, format }: CarromBarProps) {
  return (
    <View
      testID="carrom-bar"
      accessible
      accessibilityLabel={`${place}, ${format}`}
      style={styles.bar}
    >
      <Text
        variant="panelTitle"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={layout.nameFloor}
        style={styles.place}
      >
        {place}
      </Text>
      <Text variant="diagSection" numberOfLines={1} style={styles.format}>
        {format}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    padding: space.sm,
    borderRadius: radius.card,
    borderBottomWidth: layout.clockHairline,
    borderBottomColor: colour.lime,
    backgroundColor: colour.surface,
  },
  place: { textAlign: 'center', color: colour.lime },
  format: { textAlign: 'center', color: colour.ink3 },
});
