import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/ui/components/Text';
import { colour, layout, radius, space } from '@/ui/theme/tokens';

type BoardBarProps = {
  /** Where the match is: "Game 2 · Board 3", "In play". */
  readonly title: string;
  /** What it is played under: "Best of 3 · First to 29". */
  readonly line: string;
  /** The sport's own name for its bar. */
  readonly testID: string;
};

/**
 * Where the match is, over a board with no clock (S2-9 design §6.1; the kit's since S2-10 plan P9): the title large in the
 * LED lime, the line under it, each on one line, heard as one. It takes no press. The title shrinks before it is cut; each
 * sport's fit test holds its own to the line at its own size. `BOARD_BAR_HEIGHT` is its height.
 */
export const BoardBar = memo(function BoardBar({ title, line, testID }: BoardBarProps) {
  return (
    <View testID={testID} accessible accessibilityLabel={`${title}, ${line}`} style={styles.bar}>
      <Text
        variant="panelTitle"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={layout.nameFloor}
        style={styles.title}
      >
        {title}
      </Text>
      <Text variant="diagSection" numberOfLines={1} style={styles.line}>
        {line}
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
  title: { textAlign: 'center', color: colour.lime },
  line: { textAlign: 'center', color: colour.ink3 },
});
